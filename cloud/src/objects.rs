//! Shapes, texts and pictures on a page, and what somebody does with the things they selected.

use super::write::{Change, invalid};
use super::*;
use freeink_core::{
    Item, hit_item, ink_distance, item_bounds, point_in_polygon, split_ink, stretch_item,
};
use freeink_sync::content::take_pictures;
use freeink_sync::wire::Hash;
use serde::Deserialize;

/// Bytes of pictures that are kept, so that a page is not fetched again for every line on it.
const KEPT: usize = 64 * 1024 * 1024;

/// See `Command` in web/objects.ts.
#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
pub(super) enum Do {
    Remove {
        ids: Vec<String>,
    },
    Move {
        ids: Vec<String>,
        dx: f64,
        dy: f64,
    },
    Text {
        id: String,
        to: String,
    },
    Fit {
        id: String,
        to: [f64; 4],
    },
    /// `to` are the new names, in the same order.
    Copy {
        ids: Vec<String>,
        to: Vec<String>,
        dx: f64,
        dy: f64,
    },
    /// The way of the eraser that takes whole things.
    Strike {
        way: Vec<(f64, f64)>,
    },
}

/// `Item::deserialize` is another function, which leaves out the points of a line.
fn read_item(value: &Value) -> Result<Item, serde_json::Error> {
    <Item as Deserialize>::deserialize(value)
}

/// Nobody can measure text here, so this is about right for most of it.
fn height(text: &str, width: f64, size: f64) -> f64 {
    let lines = text.split('\n').map(|l| l.chars().count() as f64);
    let lines = lines.map(|n| (n * size * 0.55 / width).ceil().max(1.));
    lines.sum::<f64>() * size * 1.44
}
fn bounds(item: &Item) -> freeink_core::BoxRect {
    item_bounds(item, &|text, width, size, _| height(text, width, size))
}

/// Works on the JSON, so that what a newer program wrote beside it stays.
fn shift(item: &mut Value, dx: f64, dy: f64) {
    let add = |v: &mut Value, names: [&str; 2], d: f64| {
        for name in names {
            if let Some(n) = v[name].as_f64() {
                v[name] = json!(((n + d) * 1000.).round() / 1000.);
            }
        }
    };
    let both = |v: &mut Value| {
        add(v, ["x", "x2"], dx);
        add(v, ["y", "y2"], dy);
    };
    both(item);
    let points = item.get_mut("points").and_then(Value::as_array_mut);
    points.into_iter().flatten().for_each(both);
    let masks = item.get_mut("erasures").and_then(Value::as_array_mut);
    for mask in masks.into_iter().flatten() {
        let points = mask.get_mut("points").and_then(Value::as_array_mut);
        points.into_iter().flatten().for_each(both);
    }
}

impl Do {
    /// Nothing if none of it is on the page any more.
    pub fn change(self, items: &[Value]) -> Result<Option<Change>, Error> {
        let ids = match &self {
            Self::Strike { way } => {
                let changes = strike(items, way);
                return Ok((!changes.is_empty()).then_some(Change::Items(changes)));
            }
            Self::Remove { ids } | Self::Move { ids, .. } | Self::Copy { ids, .. } => ids.clone(),
            Self::Text { id, .. } | Self::Fit { id, .. } => vec![id.clone()],
        };
        let is_named = |v: &Value| {
            v["id"]
                .as_str()
                .is_some_and(|id| ids.iter().any(|i| i == id))
        };
        let mut changes = vec![];
        let mut copies = vec![];
        for (i, before) in items.iter().enumerate().filter(|(_, v)| is_named(v)) {
            let mut after = before.clone();
            match &self {
                Self::Strike { .. } => unreachable!("it has no names"),
                Self::Remove { .. } => {
                    changes.push((i, before.clone(), vec![]));
                    continue;
                }
                Self::Copy { ids, to, dx, dy } => {
                    let place = ids.iter().position(|id| before["id"] == **id);
                    let name = place.and_then(|n| to.get(n)).ok_or_else(invalid)?;
                    shift(&mut after, *dx, *dy);
                    after["id"] = json!(name);
                    copies.push(after);
                    continue;
                }
                Self::Move { dx, dy, .. } => shift(&mut after, *dx, *dy),
                Self::Text { to, .. } => after["text"] = json!(to),
                Self::Fit { to, .. } => {
                    let mut item = read_item(before).map_err(|_| invalid())?;
                    let [x, y, w, h] = *to;
                    if !(w >= 1. && h >= 1. && w <= 10_000. && h <= 10_000.) {
                        return Err(invalid());
                    }
                    let to = freeink_core::BoxRect { x, y, w, h };
                    let from = bounds(&item);
                    stretch_item(&mut item, from, to);
                    let new = serde_json::to_value(&item).map_err(|_| invalid())?;
                    for name in ["x", "y", "w", "h", "erasures"] {
                        if let Some(value) = new.get(name) {
                            after[name] = value.clone();
                        }
                    }
                }
            }
            changes.push((i, before.clone(), vec![after]));
        }
        if !copies.is_empty() {
            changes.push((items.len(), Value::Null, copies));
        }
        Ok((!changes.is_empty()).then_some(Change::Items(changes)))
    }
}

/// The id of the line that a part was cut from, and its number. The first part keeps the id of the
/// line, `s`, and the others are `s/1`, `s/2` and so on. Merging needs that.
fn line_of(id: &str) -> (&str, u32) {
    let part = id.split_once('/');
    part.map_or((id, 0), |(line, n)| (line, n.parse().unwrap_or(0)))
}

/// What erasing left of a line, if it is in several pieces. What a newer program wrote beside the
/// line stays with each.
fn pieces(value: &Value, item: &Item, items: &[Value], count: &mut u32) -> Option<Vec<Thing>> {
    let parts = split_ink(item, String::new)?;
    let line = line_of(item.id()?).0;
    if *count == 0 {
        let ids = items.iter().filter_map(|v| v["id"].as_str()).map(line_of);
        *count = ids.filter(|id| id.0 == line).map(|id| id.1).max()?;
    }
    let parts = parts.into_iter().enumerate().map(|(n, mut part)| {
        if n == 0 {
            part.set_id(item.id().map(String::from));
        } else {
            *count += 1;
            part.set_id(Some(format!("{line}/{count}")));
        }
        let mut new = serde_json::to_value(&part).ok()?;
        if value["kind"] == new["kind"] {
            let mut whole = value.clone();
            for name in ["id", "points", "cut", "erasures"] {
                match new.get_mut(name) {
                    Some(value) => whole[name] = value.take(),
                    None => drop(whole.as_object_mut()?.remove(name)),
                }
            }
            new = whole;
        }
        Some((new, part))
    });
    parts.collect()
}

type Thing = (Value, Item);
/// Something near the eraser: its place on the page, what is left of it, and how many pieces its
/// line has had.
struct Near {
    at: usize,
    left: Vec<Thing>,
    count: u32,
    is_struck: bool,
}

/// What the eraser for whole things takes on its way. The same as `erase_object` of the desktop:
/// the first contact may miss a little, but a swipe takes only what it touches.
fn strike(items: &[Value], way: &[(f64, f64)]) -> Vec<(usize, Value, Vec<Value>)> {
    const REACH: f64 = 30.;
    let Some(&(mut from)) = way.first() else {
        return vec![];
    };
    let mut steps = vec![(from, false)];
    for &to in way {
        let (dx, dy) = (to.0 - from.0, to.1 - from.1);
        let far = dx.hypot(dy);
        // One tap takes one thing, however much the hand shakes.
        if far < 4. {
            continue;
        }
        let count = (far / 4.).ceil();
        for n in 1..=count as u32 {
            let part = f64::from(n) / count;
            steps.push(((from.0 + dx * part, from.1 + dy * part), true));
        }
        from = to;
    }
    let is_near = |item: &Item, (x, y): (f64, f64)| {
        let b = bounds(item);
        (b.x - REACH..=b.x + b.w + REACH).contains(&x)
            && (b.y - REACH..=b.y + b.h + REACH).contains(&y)
    };
    let mut near: Vec<Near> = vec![];
    for (at, value) in items.iter().enumerate() {
        let Ok(item) = read_item(value) else {
            continue;
        };
        if item.id().is_some() && !item.is_locked() && steps.iter().any(|s| is_near(&item, s.0)) {
            near.push(Near {
                at,
                left: vec![(value.clone(), item)],
                count: 0,
                is_struck: false,
            });
        }
    }
    let tall = |text: &str, width: f64, size: f64, _: freeink_core::Face| height(text, width, size);
    for ((x, y), is_swipe) in steps {
        let hits = |item: &Item| {
            is_near(item, (x, y))
                && hit_item(item, x, y, &tall)
                && (!is_swipe || ink_distance(item, x, y).is_none_or(|d| d < 3.))
        };
        let mut found: Option<(usize, usize, f64)> = None;
        for (n, it) in near.iter_mut().enumerate().rev() {
            let mut left = vec![];
            for (value, item) in std::mem::take(&mut it.left) {
                let is_erased = !item.erasures().is_empty() && hits(&item);
                let parts = is_erased.then(|| pieces(&value, &item, items, &mut it.count));
                match parts.flatten() {
                    Some(parts) => left.extend(parts),
                    None => left.push((value, item)),
                }
            }
            it.left = left;
            for (part, (_, item)) in it.left.iter().enumerate().rev() {
                if !hits(item) {
                    continue;
                }
                // What is on top or, among ink, the closest.
                let is_ink = matches!(item, Item::Stroke { .. });
                let gap = ink_distance(item, x, y).filter(|_| is_ink);
                match (found, gap) {
                    (None, _) => found = Some((n, part, gap.unwrap_or(-1.))),
                    (Some((.., best)), Some(gap)) if gap < best => found = Some((n, part, gap)),
                    _ => (),
                }
            }
        }
        if let Some((n, part, _)) = found {
            near[n].left.remove(part);
            near[n].is_struck = true;
        }
    }
    let struck = near.into_iter().filter(|it| it.is_struck);
    let values = |left: Vec<Thing>| left.into_iter().map(|(value, _)| value).collect();
    struck
        .map(|it| (it.at, items[it.at].clone(), values(it.left)))
        .collect()
}

/// Only what can be shown again.
pub(super) fn check(item: &Value) -> Result<(), Error> {
    let item = read_item(item).map_err(|_| invalid())?;
    let b = bounds(&item);
    let is_good = match &item {
        Item::Image { src, .. } => ["png", "jpeg"]
            .iter()
            .any(|kind| src.starts_with(&format!("data:image/{kind};base64,"))),
        Item::Text { text, .. } => text.len() <= 256 * 1024,
        _ => true,
    };
    let is_near = [b.x, b.y, b.w, b.h].iter().all(|n| n.abs() <= 10_000.);
    (is_good && is_near).then_some(()).ok_or_else(invalid)
}

impl Reader {
    /// A large picture becomes a file of its own, as on the desktop.
    pub(super) fn store_picture(&mut self, page: Page, item: Value) -> Result<Value, Error> {
        let mut holder = json!({ "items": [item] });
        for (id, bytes) in take_pictures(&mut holder) {
            let key = self.key.of_file(Hash::of(&bytes));
            let count = bytes.len().div_ceil(PIECE);
            let mut objects = vec![];
            for (n, piece) in bytes.chunks(PIECE).enumerate() {
                let mut place = b"file".to_vec();
                place.extend((n as u32).to_be_bytes());
                place.extend((count as u32).to_be_bytes());
                let sealed = key.seal(&place, piece);
                objects.push(Hash::of(&sealed));
                self.api.put(sealed)?;
            }
            let file = FileRef {
                key: key.to_text(),
                size: bytes.len() as u64,
                objects,
                parts: vec![],
            };
            self.keep(&file, bytes);
            self.draft(page)?.local.files.insert(id, file);
        }
        Ok(holder["items"][0].take())
    }

    fn keep(&mut self, file: &FileRef, bytes: Vec<u8>) {
        let all: usize = self.pictures.values().map(Vec::len).sum();
        if all + bytes.len() > KEPT {
            self.pictures.clear();
        }
        if let Some(&object) = file.objects.first() {
            self.pictures.insert(object, bytes);
        }
    }
    pub(super) fn picture(&mut self, from: &FileRef) -> Result<Vec<u8>, Error> {
        let known = from.objects.first().and_then(|o| self.pictures.get(o));
        if let Some(bytes) = known.filter(|b| b.len() as u64 == from.size) {
            return Ok(bytes.clone());
        }
        let bytes = file(&mut self.api, from)?;
        self.keep(from, bytes.clone());
        Ok(bytes)
    }
}

#[wasm_bindgen]
impl Reader {
    /// The page as `open` gives it, but without what the eraser has struck so far. Nothing if that
    /// is no more than the last time in the same swipe.
    pub fn strike(
        &mut self,
        index: usize,
        page: &str,
        way: &str,
        is_new: bool,
    ) -> Result<Option<String>, JsError> {
        let way: Vec<(f64, f64)> = serde_json::from_str(way)?;
        let draft = self.draft((index, page.parse()?)).map_err(code)?;
        let mut part = draft.local.clone();
        let items = part.doc["items"].as_array();
        let changes = strike(items.ok_or_else(|| code(invalid()))?, &way);
        let struck = changes.iter().map(|(at, _, left)| (*at, left.len()));
        let struck: Vec<_> = struck.collect();
        if is_new {
            self.struck.clear();
        }
        if self.struck == struck {
            return Ok(None);
        }
        self.struck = struck;
        Change::Items(changes).apply(&mut part.doc, true);
        self.document(part).map(Some)
    }
    /// What lies in an area, or on top at a point if it has only one. As JSON.
    pub fn pick(&mut self, index: usize, page: &str, area: &str) -> Result<String, JsError> {
        let area: Vec<(f64, f64)> = serde_json::from_str(area)?;
        let draft = self.draft((index, page.parse()?)).map_err(code)?;
        let items = draft.local.doc["items"].as_array();
        let known = items.into_iter().flatten().filter_map(|v| {
            let item = read_item(v).ok()?;
            (item.id().is_some() && !item.is_locked()).then_some(item)
        });
        let tall =
            |text: &str, width: f64, size: f64, _: freeink_core::Face| height(text, width, size);
        let is_in = |item: &Item| match item {
            Item::Stroke { points, .. } => {
                let inside = points.iter().filter(|p| point_in_polygon(p.x, p.y, &area));
                inside.count() * 2 > points.len()
            }
            item => {
                let b = bounds(item);
                point_in_polygon(b.x + b.w / 2., b.y + b.h / 2., &area)
            }
        };
        let picked: Vec<Item> = match area[..] {
            [(x, y)] => {
                let mut hit = known.filter(|item| hit_item(item, x, y, &tall));
                hit.next_back().into_iter().collect()
            }
            _ => known.filter(is_in).collect(),
        };
        let (mut left, mut top) = (f64::MAX, f64::MAX);
        let (mut right, mut bottom) = (f64::MIN, f64::MIN);
        for item in &picked {
            let b = bounds(item);
            (left, top) = (left.min(b.x), top.min(b.y));
            (right, bottom) = (right.max(b.x + b.w), bottom.max(b.y + b.h));
        }
        let only = match &picked[..] {
            [
                Item::Text {
                    text,
                    x,
                    y,
                    w,
                    size,
                    color,
                    ..
                },
            ] => {
                json!({"text": text, "x": x, "y": y, "w": w, "size": size, "color": color})
            }
            [Item::Image { .. }] => json!({"image": true}),
            _ => Value::Null,
        };
        let ids: Vec<_> = picked.iter().map(Item::id).collect();
        Ok(
            json!({"ids": ids, "box": [left, top, right - left, bottom - top], "only": only})
                .to_string(),
        )
    }
}
