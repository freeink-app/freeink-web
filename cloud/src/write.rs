use super::*;
use freeink_core::{Item, erase_items, item_bounds};
use freeink_sync::{
    merge,
    wire::{Hash, Push, PushPart},
};
use std::sync::Arc;

/// How often to begin again when another device is faster.
const TRIES: usize = 5;

fn invalid() -> Error {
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
    pub fn is_saved(&self) -> bool {
        !self.lost && self.local.doc == self.base.doc
    }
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
    page: Page,
    /// The new content of the manifest, if it is sent, too.
    manifest: Option<Value>,
    saved: Part,
    copy: bool,
    merged: bool,
}
impl Reader {
    /// The last content of a page, and the revision that it has. A page that was deleted while
    /// somebody writes on it still has one, so that the ink can go into another note.
    pub(super) fn original(&mut self, (index, page): Page) -> Result<(Part, Uuid, u64), Error> {
        let key = (self.notes.get(index).ok_or_else(invalid)?.id, page);
        let here = self.revisions.get(&key).filter(|r| !r.body.is_empty());
        let r = here.or(self.gone.get(&key)).ok_or_else(invalid)?;
        Ok((read(&mut self.api, &self.key, r)?, r.rev, r.seq))
    }
    fn upload(&mut self, note: Uuid, part: Uuid, doc: &Part) -> Result<PushPart, Error> {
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
        create: Option<&str>,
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
            let doc = json!({"template": "ruled", "items": []});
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
            let (mut title, mut folder) = (create.unwrap_or_default().to_string(), None);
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
        Ok(Upload {
            push: Push {
                note,
                era: self.era,
                seen,
                parts,
            },
            page: key,
            manifest,
            saved,
            copy,
            merged,
        })
    }

    fn send(
        &mut self,
        key: Page,
        create: Option<&str>,
        other: &str,
        now: i64,
    ) -> Result<u64, Error> {
        for _ in 0..TRIES {
            if self.pending.is_none() {
                match self.prepare(key, create, other, now) {
                    // The server has thinned out what was new a moment ago.
                    Err(Error::Refused(Problem::NotFound, ..)) => continue,
                    upload => self.pending = Some(upload?),
                }
            }
            let pending = self.pending.as_ref().ok_or_else(invalid)?;
            if pending.page != key {
                return Err(invalid());
            }
            let e = match self.api.push(&pending.push) {
                Ok(done) => return Ok(done.seq),
                Err(e) => e,
            };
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
                Ahead => self.pull()?,
                _ => return Err(e),
            }
        }
        Err(Error::Refused(Problem::Conflict, String::new(), vec![]))
    }
}
#[wasm_bindgen]
impl Reader {
    pub fn edit(&mut self, index: usize, page: &str, cmd: &str) -> Result<u8, JsError> {
        let key = (index, page.parse()?);
        if !self.drafts.contains_key(&key) {
            let (base, rev, seq) = self.original(key).map_err(code)?;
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
        let d = self.drafts.get_mut(&key).unwrap();
        d.change(cmd).map_err(code)?;
        Ok(u8::from(!d.undo.is_empty()) + 2 * u8::from(!d.redo.is_empty()))
    }
    /// Forgets what was not saved on this page.
    pub fn give_up(&mut self, index: usize, page: &str) -> Result<(), JsError> {
        self.drafts.remove(&(index, page.parse()?));
        self.pending = None;
        Ok(())
    }
    /// Saves a page, or creates one with the title of a new note or with none. A new note has no
    /// `index`, and a new page the id zero.
    pub fn save(
        &mut self,
        index: Option<usize>,
        page: &str,
        create: Option<String>,
        other_version: &str,
        now: f64,
    ) -> Result<String, JsError> {
        let key = (index.unwrap_or(usize::MAX), page.parse()?);
        let sent = self.send(key, create.as_deref(), other_version, now as i64);
        let seq = sent.map_err(code)?;
        let Upload {
            push,
            manifest,
            saved,
            copy,
            merged,
            ..
        } = self.pending.take().unwrap();
        let note = push.note;
        let (part, rev) = push.parts.last().map(|p| (p.part, p.rev)).unwrap();
        for p in push.parts {
            let new = Revision {
                note,
                part: p.part,
                rev: p.rev,
                seq,
                at: 0,
                device: String::new(),
                body: p.body,
                copy: false,
            };
            self.revisions.insert((note, p.part), new);
        }
        let news = !self.news.is_empty();
        let mut result = json!({"merged": merged, "copy": copy, "page": part, "news": news});
        if let Some(manifest) = manifest {
            let index = self.place(note);
            self.notes[index].take(&manifest);
            result["note"] = self.entry(index);
        }
        if copy {
            self.drafts.remove(&key);
        } else if let Some(d) = self.drafts.get_mut(&key) {
            if merged {
                d.undo.clear();
                d.redo.clear();
            }
            (d.rev, d.seq, d.lost) = (rev, seq, false);
            d.local = saved.clone();
            d.base = saved;
        }
        Ok(result.to_string())
    }
}
