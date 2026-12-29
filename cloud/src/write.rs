use super::*;
use freeink_core::{Item, erase_items, item_bounds};
use freeink_sync::{
    merge,
    wire::{Hash, Problem, Push, PushPart},
};
use serde_json::Value;
use std::sync::Arc;

type Page = (usize, usize);
fn invalid() -> Error {
    Error::Damaged("page")
}

pub(super) struct Draft {
    base: Part,
    pub local: Part,
    undo: Vec<Change>,
    redo: Vec<Change>,
}
enum Change {
    Stroke(Value),
    Mask(Value, Vec<usize>),
}
impl Change {
    fn apply(&self, items: &mut Vec<Value>, forward: bool) {
        match self {
            Self::Stroke(s) => {
                if forward {
                    items.push(s.clone())
                } else {
                    items.pop();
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
    fn change(&mut self, cmd: &str) -> Result<(), Error> {
        let items = self.local.doc["items"].as_array_mut().ok_or_else(invalid)?;
        if cmd == "undo" {
            if let Some(change) = self.undo.pop() {
                change.apply(items, false);
                self.redo.push(change)
            }
        } else if cmd == "redo" {
            if let Some(change) = self.redo.pop() {
                change.apply(items, true);
                self.undo.push(change)
            }
        } else {
            let mut value: Value = serde_json::from_str(cmd).map_err(|_| invalid())?;
            let change = if value["kind"] == "stroke" {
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
                    return Ok(());
                }
                let touched = indices
                    .into_iter()
                    .enumerate()
                    .filter_map(|(n, i)| (!Arc::ptr_eq(&strokes[n], &after[n])).then_some(i))
                    .collect();
                Change::Mask(value, touched)
            };
            change.apply(items, true);
            self.redo.clear();
            self.undo.push(change);
        }
        Ok(())
    }
}

// Retain the exact revision IDs until the server acknowledges an atomic push.
pub(super) struct Upload {
    push: Push,
    result: Value,
    page: Page,
    saved: Part,
}
impl Reader {
    pub(super) fn original(&mut self, index: usize, page: usize) -> Result<Part, Error> {
        let (note, pages) = self.notes.get(index).ok_or_else(invalid)?;
        let rev = self
            .revisions
            .get(&(*note, *pages.get(page).ok_or_else(invalid)?))
            .filter(|r| !r.body.is_empty())
            .ok_or_else(invalid)?;
        read(&mut self.api, &self.key, rev)
    }
    fn upload(&mut self, note: Uuid, part: Uuid, doc: &Part) -> Result<PushPart, Error> {
        let rev = Uuid::new_v4();
        let mut body = vec![];
        let sealed = doc.seal(&self.key.of_note(note), note, part, rev);
        if sealed.len() > MAX_BODY_OBJECTS {
            return Err(Error::Damaged("page size"));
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
    fn prepare(&mut self, key: Page, create: Option<&str>, now: i64) -> Result<Upload, Error> {
        let (index, page) = key;
        let new = index == self.notes.len();
        let mut note = if new {
            Uuid::new_v4()
        } else {
            self.notes.get(index).ok_or_else(invalid)?.0
        };
        let mut id = if create.is_some() {
            Uuid::new_v4()
        } else {
            *self.notes[index].1.get(page).ok_or_else(invalid)?
        };
        let heads = if new { vec![] } else { self.api.note(note)? };
        let mut seen = heads.iter().map(|r| r.seq).max().unwrap_or(0);
        let head = |p| heads.iter().find(|r| r.part == p && !r.body.is_empty());
        let mut manifest = match head(MANIFEST) {
            Some(r) => Some(read(&mut self.api, &self.key, r)?),
            None => None,
        };
        let mut copy = false;
        let mut merged = false;
        let mut saved = if create.is_some() {
            Part::new(
                json!({"template":"ruled","items":[]}),
                Default::default(),
                now,
            )
        } else {
            let d = self.drafts.get(&key).ok_or_else(invalid)?;
            let mut local = d.local.clone();
            let present = manifest.as_ref().is_some_and(|m| {
                m.doc["word"].is_null()
                    && m.doc["pages"]
                        .as_array()
                        .is_some_and(|a| a.contains(&json!(id)))
            });
            if let Some(r) = head(id).filter(|_| present) {
                let remote = read(&mut self.api, &self.key, r)?;
                if remote.doc != d.base.doc || remote.files != d.base.files {
                    let result = merge::pages(Some(&d.base.doc), &local.doc, &remote.doc);
                    if result.lost
                        || result.extra.is_some()
                        || remote.files != d.base.files
                        || !remote.doc["items"].is_array()
                        || remote.doc["template"].is_null()
                        || serde_json::from_value::<freeink_core::Page>(remote.doc.clone()).is_err()
                    {
                        copy = true;
                    } else {
                        local.doc = result.doc;
                        merged = true;
                    }
                }
            } else {
                copy = true
            }
            local
        };
        saved.modified = now;
        let mut result = json!({"merged":merged,"copy":copy});
        let mut parts = vec![];
        if copy || new {
            if copy {
                note = Uuid::new_v4();
                id = Uuid::new_v4();
                seen = 0;
            }
            let title = create.unwrap_or("FreeInk (other version)");
            manifest = Some(Part::new(
                json!({"title":title,"created":now,"pages":[]}),
                Default::default(),
                now,
            ));
            result["note"] = json!({"index":self.notes.len(),"title":title,"count":1,"word":false,"folder":null});
        }
        if create.is_some() || copy {
            let m = manifest.as_mut().ok_or_else(invalid)?;
            if !m.doc["word"].is_null() {
                return Err(invalid());
            }
            let pages = m.doc["pages"].as_array_mut().ok_or_else(invalid)?;
            if pages.len() >= 2000 {
                return Err(invalid());
            }
            pages.push(json!(id));
            m.modified = now;
            parts.push(self.upload(note, MANIFEST, m)?);
        }
        parts.push(self.upload(note, id, &saved)?);
        Ok(Upload {
            push: Push {
                note,
                era: self.era,
                seen,
                parts,
            },
            result,
            page: key,
            saved,
        })
    }
}
#[wasm_bindgen]
impl Reader {
    pub fn edit(&mut self, index: usize, page: usize, cmd: &str) -> Result<u8, JsError> {
        let key = (index, page);
        if !self.drafts.contains_key(&key) {
            let base = self.original(index, page)?;
            self.drafts.insert(
                key,
                Draft {
                    local: base.clone(),
                    base,
                    undo: vec![],
                    redo: vec![],
                },
            );
        }
        let d = self.drafts.get_mut(&key).unwrap();
        d.change(cmd)?;
        Ok(u8::from(!d.undo.is_empty()) + 2 * u8::from(!d.redo.is_empty()))
    }
    pub fn save(
        &mut self,
        index: usize,
        page: usize,
        create: Option<String>,
        now: f64,
    ) -> Result<String, JsError> {
        let key = (index, page);
        for _ in 0..3 {
            if self.pending.is_none() {
                self.pending = Some(self.prepare(key, create.as_deref(), now as i64)?)
            }
            let pending = self.pending.as_ref().unwrap();
            if pending.page != key {
                return Err(invalid().into());
            }
            let seq = match self.api.push(&pending.push) {
                Ok(r) => r.seq,
                Err(Error::Refused(Problem::Conflict, ..)) => {
                    self.pending = None;
                    continue;
                }
                Err(e) => return Err(e.into()),
            };
            let Upload {
                push,
                result,
                saved,
                ..
            } = self.pending.take().unwrap();
            let note = push.note;
            let id = push.parts.last().unwrap().part;
            for p in push.parts {
                self.revisions.insert(
                    (note, p.part),
                    Revision {
                        note,
                        part: p.part,
                        rev: p.rev,
                        seq,
                        at: 0,
                        device: String::new(),
                        body: p.body,
                        copy: false,
                    },
                );
            }
            if result["note"].is_object() {
                self.notes.push((note, vec![id]));
                if result["copy"] == true {
                    self.drafts.remove(&key);
                }
            } else if create.is_some() {
                self.notes[index].1.push(id);
            } else if let Some(d) = self.drafts.get_mut(&key) {
                if result["merged"] == true {
                    d.undo.clear();
                    d.redo.clear();
                }
                d.local = saved.clone();
                d.base = saved;
            }
            return Ok(result.to_string());
        }
        Err(invalid().into())
    }
}
