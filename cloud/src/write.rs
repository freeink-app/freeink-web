use super::manage::{CHANGED, Task};
use super::*;
use freeink_core::{Item, LANDSCAPE_H, PageTemplate, erase_items, item_bounds};
use freeink_sync::{
    merge,
    wire::{Hash, Push, PushPart},
};
use std::{collections::VecDeque, sync::Arc};

/// How often to begin again when another device is faster.
const TRIES: usize = 5;

pub(super) fn invalid() -> Error {
    Error::Damaged("page")
}

pub(super) struct Draft {
    base: Part,
    /// The revision of `base`, and its number.
    pub rev: Uuid,
    seq: u64,
    /// The server came back from a backup and does not have `base`.
    pub lost: bool,
    pub local: Part,
    undo: Vec<Change>,
    redo: Vec<Change>,
}
pub(super) enum Change {
    Stroke(Value),
    Mask(Value, Vec<usize>),
    /// Their places, what was there, or `null` if nothing was, and what comes instead.
    Items(Vec<(usize, Value, Vec<Value>)>),
    /// The fields of `PAPER`, before and after.
    Paper([Value; 2], [Value; 2]),
}
/// `null` stands for a field that is not there.
const PAPER: [&str; 2] = ["template", "landscape"];
/// Added to what `edit` returns if the page keeps its paper.
const TOO_LOW: u8 = 4;
const IS_PDF: u8 = 8;

/// Whether something would lie below a page in landscape. Nobody can measure text here, so its
/// letters count as wide ones.
fn is_low(items: &[Value]) -> Result<bool, Error> {
    let height = |text: &str, width: f64, size: f64| {
        let lines = text.split('\n');
        let lines = lines.map(|l| {
            (l.chars().count() as f64 * size * 0.7 / width)
                .ceil()
                .max(1.)
        });
        lines.sum::<f64>() * size * 1.44
    };
    for item in items {
        // Something unknown may lie anywhere.
        let Ok(item) = serde_json::from_value::<Item>(item.clone()) else {
            return Ok(true);
        };
        let bounds = item_bounds(&item, &|text, width, size, _| height(text, width, size));
        if bounds.y + bounds.h > LANDSCAPE_H {
            return Ok(true);
        }
    }
    Ok(false)
}
impl Change {
    pub fn apply(&self, doc: &mut Value, forward: bool) {
        if let Self::Paper(before, after) = self {
            for (name, value) in PAPER.iter().zip(if forward { after } else { before }) {
                match value {
                    Value::Null => drop(doc.as_object_mut().unwrap().remove(*name)),
                    value => doc[name] = value.clone(),
                }
            }
            return;
        }
        let items = doc["items"].as_array_mut().unwrap();
        match self {
            Self::Paper(..) => {}
            Self::Stroke(s) => {
                if forward {
                    items.push(s.clone())
                } else {
                    items.pop();
                }
            }
            Self::Items(all) if forward => {
                for (i, before, after) in all.iter().rev() {
                    let old = usize::from(!before.is_null());
                    items.splice(*i..i + old, after.iter().cloned());
                }
            }
            Self::Items(all) => {
                for (i, before, after) in all {
                    let old = Some(before.clone()).filter(|v| !v.is_null());
                    items.splice(*i..i + after.len(), old);
                }
            }
            Self::Mask(mask, indices) => {
                for &i in indices {
                    let item = &mut items[i];
                    if forward {
                        if item.get("erasures").is_none() {
                            item["erasures"] = json!([])
                        }
                        item["erasures"].as_array_mut().unwrap().push(mask.clone());
                    } else {
                        item["erasures"].as_array_mut().unwrap().pop();
                    }
                }
            }
        }
    }
}
impl Draft {
    pub fn is_saved(&self) -> bool {
        !self.lost && self.local.doc == self.base.doc
    }
    fn change(&mut self, cmd: &str) -> Result<u8, Error> {
        let doc = &mut self.local.doc;
        let items = doc["items"].as_array().ok_or_else(invalid)?;
        if cmd == "undo" {
            if let Some(change) = self.undo.pop() {
                change.apply(doc, false);
                self.redo.push(change)
            }
        } else if cmd == "redo" {
            if let Some(change) = self.redo.pop() {
                change.apply(doc, true);
                self.undo.push(change)
            }
        } else {
            let mut value: Value = serde_json::from_str(cmd).map_err(|_| invalid())?;
            // A line that is not on the screen yet, see `refresh` in web/worker.ts.
            if value["do"] == "add" {
                value = value["item"].take();
            }
            let change = if value["template"].is_string() {
                serde_json::from_value::<PageTemplate>(value["template"].clone())
                    .map_err(|_| invalid())?;
                if !doc["pdf"].is_null() {
                    return Ok(IS_PDF);
                }
                let before = PAPER.map(|name| doc[name].clone());
                let mut after = PAPER.map(|name| value[name].take());
                let was = before[1] == true;
                if after[1] == true && !was && is_low(items)? {
                    return Ok(TOO_LOW);
                }
                if (after[1] == true) == was {
                    after[1] = before[1].clone();
                }
                if after == before {
                    return Ok(0);
                }
                Change::Paper(before, after)
            } else if value["do"].is_string() {
                let what: objects::Do = serde_json::from_value(value).map_err(|_| invalid())?;
                match what.change(items)? {
                    Some(change) => change,
                    None => return Ok(0),
                }
            } else if value["kind"].is_string() {
                value["id"] = json!(Uuid::new_v4());
                Change::Stroke(value)
            } else {
                let mask = serde_json::from_value(value.clone()).map_err(|_| invalid())?;
                let mut indices = vec![];
                let strokes = items
                    .iter()
                    .enumerate()
                    .filter(|(_, v)| v["kind"] == "stroke")
                    .map(|(i, v)| {
                        indices.push(i);
                        serde_json::from_value::<Item>(v.clone())
                            .map(Arc::new)
                            .map_err(|_| invalid())
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                let (after, changed) =
                    erase_items(&strokes, mask, |i| item_bounds(i, &|_, _, _, _| 0.));
                if !changed {
                    return Ok(0);
                }
                let touched = indices
                    .into_iter()
                    .enumerate()
                    .filter_map(|(n, i)| (!Arc::ptr_eq(&strokes[n], &after[n])).then_some(i))
                    .collect();
                Change::Mask(value, touched)
            };
            change.apply(doc, true);
            self.redo.clear();
            self.undo.push(change);
        }
        Ok(0)
    }
}

// Retain the exact revision IDs until the server acknowledges an atomic push.
pub(super) struct Upload {
    /// Those that the server does not have yet. Only a large note that is restored has several.
    pushes: VecDeque<Push>,
    page: Page,
    note: Uuid,
    /// The part that this is about, and its new revision.
    part: Uuid,
    rev: Uuid,
    /// The new content of the manifest, if it is sent, too.
    manifest: Option<Value>,
    saved: Option<Part>,
    copy: bool,
    merged: bool,
    /// How many pages of a deleted note are lost.
    pub missing: usize,
}
impl Upload {
    pub fn new(page: Page, part: Uuid, pushes: Vec<Push>, manifest: Option<Value>) -> Self {
        let mut parts = pushes.iter().flat_map(|p| &p.parts);
        Self {
            page,
            note: pushes[0].note,
            part,
            rev: parts.find(|p| p.part == part).map_or(part, |p| p.rev),
            pushes: pushes.into(),
            manifest,
            saved: None,
            copy: false,
            merged: false,
            missing: 0,
        }
    }
}
impl Reader {
    pub(super) fn current(&self, (index, page): Page) -> Option<&Revision> {
        let key = (self.notes.get(index)?.id, page);
        let here = self.revisions.get(&key).filter(|r| !r.body.is_empty());
        here.or(self.gone.get(&key))
    }
    /// The last content of a page, and the revision that it has. A page that was deleted while
    /// somebody writes on it still has one, so that the ink can go into another note.
    pub(super) fn original(&mut self, page: Page) -> Result<(Part, Uuid, u64), Error> {
        let r = self.current(page).ok_or_else(invalid)?.clone();
        Ok((read(&mut self.api, &self.key, &r)?, r.rev, r.seq))
    }
    /// What somebody writes on begins as it was on the server.
    pub(super) fn draft(&mut self, key: Page) -> Result<&mut Draft, Error> {
        if !self.drafts.contains_key(&key) {
            let (base, rev, seq) = self.original(key)?;
            self.drafts.insert(
                key,
                Draft {
                    local: base.clone(),
                    base,
                    rev,
                    seq,
                    lost: false,
                    undo: vec![],
                    redo: vec![],
                },
            );
        }
        self.drafts.get_mut(&key).ok_or_else(invalid)
    }
    pub(super) fn upload(&mut self, note: Uuid, part: Uuid, doc: &Part) -> Result<PushPart, Error> {
        let rev = Uuid::new_v4();
        let mut body = vec![];
        let sealed = doc.seal(&self.key.of_note(note), note, part, rev);
        if sealed.len() > MAX_BODY_OBJECTS {
            return Err(Error::Damaged(TOO_LARGE));
        }
        for bytes in sealed {
            body.push(Hash::of(&bytes));
            self.api.put(bytes)?;
        }
        let files = doc
            .files
            .values()
            .flat_map(|f| f.objects.iter().copied())
            .collect();
        Ok(PushPart {
            part,
            rev,
            body,
            files,
            copy: false,
        })
    }
    fn prepare(
        &mut self,
        key: Page,
        create: Option<&Task>,
        other_version: &str,
        now: i64,
    ) -> Result<Upload, Error> {
        let (index, page) = key;
        let known = self.notes.get(index);
        let heads = match known.map(|n| self.api.note(n.id)) {
            // A server that came back from a backup may not know it.
            None | Some(Err(Error::Refused(Problem::NotFound, ..))) => vec![],
            Some(heads) => heads?,
        };
        let head = |p| heads.iter().find(|r| r.part == p && !r.body.is_empty());
        let mut manifest = match head(MANIFEST).map(|r| read(&mut self.api, &self.key, r)) {
            Some(Err(Error::Damaged(_) | Error::TooNew)) if create.is_none() => None,
            part => part.transpose()?,
        };
        if manifest.as_ref().is_some_and(|m| !m.doc["word"].is_null()) {
            manifest = None;
        }
        let (mut copy, mut merged) = (false, false);
        let mut saved = if create.is_some() {
            if known.is_some() && manifest.is_none() {
                return Err(Error::Library("The note was deleted".into()));
            }
            let mut doc = json!({"template": "ruled", "items": []});
            match create {
                Some(Task::Create {
                    template,
                    landscape,
                    ..
                }) => {
                    doc["template"] = json!(template);
                    doc["landscape"] = json!(landscape);
                }
                // The paper of the last page.
                _ => {
                    let pages = manifest.as_ref().and_then(|m| m.doc["pages"].as_array());
                    let last = pages.and_then(|pages| pages.last()?.as_str()?.parse().ok());
                    if let Some(r) = last.and_then(head) {
                        match read(&mut self.api, &self.key, r) {
                            Err(Error::Damaged(_) | Error::TooNew) => {}
                            page => {
                                let page = page?.doc;
                                for name in PAPER.iter().filter(|name| !page[**name].is_null()) {
                                    doc[name] = page[name].clone();
                                }
                            }
                        }
                    }
                }
            }
            Part::new(doc, Default::default(), now)
        } else {
            let draft = self.drafts.get(&key).ok_or_else(invalid)?;
            let mut local = draft.local.clone();
            let pages = manifest.as_ref().and_then(|m| m.doc["pages"].as_array());
            let is_there = pages.is_some_and(|pages| pages.contains(&json!(page)));
            match head(page).filter(|_| is_there) {
                None => copy = true,
                Some(r) if r.rev == draft.rev => {}
                Some(r) => match read(&mut self.api, &self.key, r) {
                    Err(Error::Damaged(_) | Error::TooNew) => copy = true,
                    remote => {
                        let remote = remote?;
                        // What a server from a backup has instead is older, so both began with it.
                        // Otherwise strokes that were saved here would count as deleted there.
                        let base = match draft.lost {
                            false => Some(&draft.base.doc),
                            true => (r.seq < draft.seq).then_some(&remote.doc),
                        };
                        let result = merge::pages(base, &local.doc, &remote.doc);
                        let page = serde_json::from_value::<freeink_core::Page>(result.doc.clone());
                        if result.lost
                            || result.extra.is_some()
                            || remote.files != draft.base.files
                            || !remote.doc["items"].is_array()
                            || remote.doc["template"].is_null()
                            || page.is_err()
                        {
                            copy = true;
                        } else {
                            merged = !merge::same(&result.doc, &local.doc);
                            local.doc = result.doc;
                        }
                    }
                },
            }
            local
        };
        saved.modified = now;

        let mut note = known.map_or_else(Uuid::new_v4, |n| n.id);
        let mut seen = heads.iter().map(|r| r.seq).max().unwrap_or(0);
        let id = match create.is_some() || copy {
            true => Uuid::new_v4(),
            false => page,
        };
        if copy || known.is_none() {
            let (mut title, mut folder) = (String::new(), None);
            if let Some(Task::Create { title: new, .. }) = create {
                title = new.clone();
            }
            if let Some(known) = known {
                let there = manifest.as_ref().map(|m| &m.doc);
                let name = there.map_or(Some(&*known.title), |doc| doc["title"].as_str());
                folder = there.map_or(known.folder.as_deref(), |doc| doc["folder"].as_str());
                let name = name.unwrap_or_default().chars();
                // A title has at most 200 letters.
                let name: String = name.take(197 - other_version.chars().count()).collect();
                title = format!("{name} ({other_version})").trim_start().into();
                (note, seen) = (Uuid::new_v4(), 0);
            }
            let mut doc = json!({"title": title, "created": now, "pages": []});
            if let Some(folder) = folder {
                doc["folder"] = json!(folder);
            }
            manifest = Some(Part::new(doc, Default::default(), now));
        }
        let mut parts = vec![];
        let manifest = match manifest.filter(|_| create.is_some() || copy) {
            None => None,
            Some(mut m) => {
                let pages = m.doc["pages"].as_array_mut().ok_or_else(invalid)?;
                if pages.len() >= 2000 {
                    return Err(invalid());
                }
                pages.push(json!(id));
                m.modified = now;
                parts.push(self.upload(note, MANIFEST, &m)?);
                Some(m.doc)
            }
        };
        parts.push(self.upload(note, id, &saved)?);
        let push = Push {
            note,
            era: self.era,
            seen,
            parts,
        };
        let mut upload = Upload::new(key, id, vec![push], manifest);
        upload.saved = Some(saved);
        (upload.copy, upload.merged) = (copy, merged);
        Ok(upload)
    }

    /// Remembers what the server has now.
    fn acknowledge(&mut self, push: Push, seq: u64) {
        for p in push.parts {
            self.learn(Revision {
                note: push.note,
                part: p.part,
                rev: p.rev,
                seq,
                at: 0,
                device: String::new(),
                body: p.body,
                copy: false,
            });
        }
    }

    /// Returns the number of the last push.
    fn send(
        &mut self,
        key: Page,
        task: Option<&Task>,
        other: &str,
        now: i64,
    ) -> Result<u64, Error> {
        let mut tries = 0;
        while tries < TRIES {
            if self.pending.is_none() {
                let upload = match task {
                    None | Some(Task::Create { .. } | Task::Append) => {
                        self.prepare(key, task, other, now)
                    }
                    Some(task) => self.prepare_task(key, task, now),
                };
                match upload {
                    // The server has thinned out what was new a moment ago.
                    Err(Error::Refused(Problem::NotFound, ..)) => {
                        tries += 1;
                        continue;
                    }
                    upload => self.pending = Some(upload?),
                }
            }
            let pending = self.pending.as_mut().ok_or_else(invalid)?;
            if pending.page != key {
                return Err(invalid());
            }
            let push = pending.pushes.front().ok_or_else(invalid)?;
            let e = match self.api.push(push) {
                Ok(done) => {
                    let push = pending.pushes.pop_front().ok_or_else(invalid)?;
                    let next = pending.pushes.front_mut();
                    let is_last = next.is_none();
                    next.into_iter().for_each(|next| next.seen = done.seq);
                    self.acknowledge(push, done.seq);
                    if is_last {
                        return Ok(done.seq);
                    }
                    continue;
                }
                Err(e) => e,
            };
            tries += 1;
            use Problem::*;
            let Error::Refused(problem, ..) = &e else {
                return Err(e); // nobody knows whether it arrived
            };
            if !matches!(
                problem,
                SignIn | TooManyRequests | Internal | UpdateRequired
            ) {
                self.pending = None;
            }
            match problem {
                Conflict | MissingObjects => {}
                Ahead => {
                    self.pull()?;
                    // Nobody has seen yet what the server has instead.
                    if matches!(task, Some(Task::Delete | Task::Remove(_))) {
                        return Err(Error::Library(CHANGED.into()));
                    }
                }
                _ => return Err(e),
            }
        }
        Err(Error::Refused(Problem::Conflict, String::new(), vec![]))
    }
}
#[wasm_bindgen]
impl Reader {
    /// Whether there is something to undo (1) and to redo (2), and why the paper stays as it is.
    pub fn edit(&mut self, index: usize, page: &str, cmd: &str) -> Result<u8, JsError> {
        let key = (index, page.parse()?);
        let new = serde_json::from_str::<Value>(cmd).unwrap_or_default();
        let is_ink = new["kind"].is_null() || new["kind"] == "stroke";
        let refused = if is_ink {
            self.draft(key).and_then(|d| d.change(cmd))
        } else {
            objects::check(&new)
                .and_then(|()| self.store_picture(key, new))
                .and_then(|item| self.draft(key)?.change(&item.to_string()))
        };
        let refused = refused.map_err(code)?;
        let d = &self.drafts[&key];
        Ok(refused + u8::from(!d.undo.is_empty()) + 2 * u8::from(!d.redo.is_empty()))
    }
    /// Forgets what was not saved on this page.
    pub fn give_up(&mut self, index: usize, page: &str) -> Result<(), JsError> {
        self.drafts.remove(&(index, page.parse()?));
        self.pending = None;
        Ok(())
    }
    /// Saves a page, or does a `Task`. A new note has no `index`, and only what is written on a
    /// page has the id of one.
    pub fn save(
        &mut self,
        index: Option<usize>,
        page: &str,
        task: Option<String>,
        other_version: &str,
        now: f64,
    ) -> Result<String, JsError> {
        let key = (index.unwrap_or(usize::MAX), page.parse()?);
        let task: Option<Task> = task.map(|t| serde_json::from_str(&t)).transpose()?;
        let sent = self.send(key, task.as_ref(), other_version, now as i64);
        let seq = sent.map_err(code)?;
        let done = self.pending.take().unwrap();
        let mut result = json!({
            "merged": done.merged,
            "copy": done.copy,
            "page": done.part,
            "missing": done.missing,
            "news": !self.news.is_empty(),
        });
        match task {
            Some(Task::Delete) => {
                self.notes[key.0].pages.clear();
                self.drafts.retain(|(note, _), _| *note != key.0);
                result["note"] = self.entry(key.0);
            }
            Some(Task::Remove(page)) => drop(self.drafts.remove(&(key.0, page))),
            _ => {}
        }
        if let Some(manifest) = done.manifest {
            let index = self.place(done.note);
            self.notes[index].take(&manifest);
            result["note"] = self.entry(index);
        }
        if done.copy {
            self.drafts.remove(&key);
        } else if let Some((d, saved)) = self.drafts.get_mut(&key).zip(done.saved) {
            if done.merged {
                d.undo.clear();
                d.redo.clear();
            }
            (d.rev, d.seq, d.lost) = (done.rev, seq, false);
            d.local = saved.clone();
            d.base = saved;
        }
        Ok(result.to_string())
    }
}
