//! What other devices wrote since the last time. Everything is read before anything changes here,
//! so an interrupted request leaves the old state.

use super::*;
use freeink_sync::wire::{Changes, Digest};
use std::collections::BTreeSet;

type Revisions = BTreeMap<(Uuid, Uuid), Revision>;
pub(super) type List = (Revisions, Changes);

/// What the interface does not know yet.
#[derive(Default)]
pub(super) struct News {
    pub notes: BTreeSet<usize>,
    pub pages: BTreeSet<Page>,
    /// Saved from here, but not on a server that came back from a backup. They have to go again.
    lost: BTreeSet<Page>,
}

impl News {
    pub fn is_empty(&self) -> bool {
        self.notes.is_empty() && self.pages.is_empty() && self.lost.is_empty()
    }
}

/// Whether these are all newest revisions of the account.
fn is_whole(before: &Revisions, new: &Revisions, end: &Changes) -> bool {
    let mut digest = Digest::default();
    let kept = before.iter().filter(|(key, _)| !new.contains_key(key));
    kept.chain(new).for_each(|(_, r)| digest.flip(r.rev));
    digest == end.digest
}

impl Note {
    pub(super) fn new(id: Uuid) -> Self {
        Self {
            id,
            title: String::new(),
            folder: None,
            word: false,
            pages: vec![],
            unreadable: false,
            created: 0.,
        }
    }
    /// Returns `None`, and stays as it is, if this is no manifest that can be shown.
    pub(super) fn take(&mut self, manifest: &Value) -> Option<()> {
        let pages: Vec<Uuid> = serde_json::from_value(manifest["pages"].clone()).ok()?;
        let title = manifest["title"].as_str()?;
        if !(1..=2000).contains(&pages.len()) {
            return None;
        }
        self.title = title.into();
        self.folder = manifest["folder"].as_str().map(String::from);
        self.word = !manifest["word"].is_null();
        self.pages = pages;
        self.unreadable = false;
        self.created = manifest["created"].as_f64().unwrap_or(0.);
        Some(())
    }
}

impl Reader {
    fn changes(&mut self, mut after: u64) -> Result<List, Error> {
        let mut newest = Revisions::new();
        loop {
            let mut changes = self.api.changes(after)?;
            let parts = changes.parts.drain(..);
            newest.extend(parts.map(|r| ((r.note, r.part), r)));
            if newest.len() > 100_000 || changes.more && changes.seq <= after {
                return Err(Error::Damaged("the list of changes"));
            }
            if !changes.more {
                return Ok((newest, changes));
            }
            after = changes.seq;
        }
    }

    pub(super) fn learn(&mut self, r: Revision) {
        let key = (r.note, r.part);
        let deleted = r.body.is_empty();
        let old = self.revisions.insert(key, r);
        let old = old.filter(|old| deleted && !old.body.is_empty());
        self.gone.extend(old.map(|old| (key, old)));
    }

    /// The place of a note, and a new one if it was not here.
    pub(super) fn place(&mut self, id: Uuid) -> usize {
        let place = self.notes.iter().position(|n| n.id == id);
        place.unwrap_or_else(|| {
            self.notes.push(Note::new(id));
            self.notes.len() - 1
        })
    }

    /// A note for the list.
    pub(super) fn entry(&self, index: usize) -> Value {
        let note = &self.notes[index];
        // A page has no list entry of its own, so the note is as new as its newest part.
        let parts = (note.id, Uuid::nil())..=(note.id, Uuid::max());
        let modified = self.revisions.range(parts).map(|(_, r)| r.at).max();
        json!({
            "index": index,
            "title": note.title,
            "folder": note.folder,
            "word": note.word,
            "pages": note.pages,
            "unreadable": note.unreadable,
            "created": note.created,
            "modified": modified.unwrap_or(0) * 1000,
        })
    }

    pub(super) fn pull(&mut self) -> Result<(), Error> {
        if let Some(link) = self.api.http.link {
            return self.pull_link(link);
        }
        let first = self.seq == 0;
        let list = match self.ahead.take() {
            Some(list) => Ok(list),
            None => self.changes(self.seq),
        };
        let some = match list {
            Err(Error::Refused(Problem::Ahead, ..)) => None,
            changes => Some(changes?).filter(|(new, end)| {
                (first || end.era == self.era) && is_whole(&self.revisions, new, end)
            }),
        };
        // The server came back from a backup, or something was missed. Then everything is compared.
        let all = some.is_none();
        let (new, end) = match some {
            Some(changes) => changes,
            None => self.changes(0)?,
        };
        if all && !is_whole(&Revisions::new(), &new, &end) {
            return Err(Error::Damaged("the list of changes"));
        }
        let mut lost = vec![];
        if all && !self.drafts.is_empty() {
            let revs: Vec<Uuid> = self.drafts.values().map(|d| d.rev).collect();
            lost = self.api.unknown(&revs)?;
        }
        let missing = self
            .revisions
            .keys()
            .filter(|k| all && !new.contains_key(k));
        let missing: Vec<_> = missing.copied().collect();
        let is_new = |r: &Revision| {
            let known = self.revisions.get(&(r.note, r.part));
            known.is_none_or(|known| known.rev != r.rev)
        };
        let new: Vec<Revision> = new.into_values().filter(is_new).collect();
        let mut manifests = vec![];
        for r in new.iter().filter(|r| r.part == MANIFEST) {
            let doc = match read(&mut self.api, &self.key, r) {
                _ if r.body.is_empty() => None,
                Err(Error::Damaged(_) | Error::TooNew) => Some(Value::Null),
                part => Some(part?.doc),
            };
            manifests.push((r.note, doc));
        }

        let mut touched = vec![];
        for key in missing {
            manifests.extend((key.1 == MANIFEST).then_some((key.0, None)));
            let old = self.revisions.remove(&key);
            self.gone.extend(old.map(|old| (key, old)));
            touched.push(key);
        }
        for r in new {
            touched.push((r.note, r.part));
            self.learn(r);
        }
        for (id, doc) in manifests {
            if doc.is_none() && !self.notes.iter().any(|n| n.id == id) {
                continue; // it came and went
            }
            let index = self.place(id);
            let note = &mut self.notes[index];
            if doc.as_ref().and_then(|doc| note.take(doc)).is_none() {
                note.pages.clear();
                note.unreadable = doc.is_some();
            }
            self.news.notes.insert(index);
        }
        for (key, draft) in &mut self.drafts {
            if lost.contains(&draft.rev) {
                draft.lost = true;
                self.news.lost.insert(*key);
            }
        }
        for (note, part) in touched {
            if first || part == MANIFEST {
                continue;
            }
            let Some(index) = self.notes.iter().position(|n| n.id == note) else {
                continue; // it came and went
            };
            let key = (index, part);
            if self.drafts.get(&key).is_some_and(|d| d.is_saved()) {
                self.drafts.remove(&key);
            }
            self.news.pages.insert(key);
            self.news.notes.insert(index);
        }
        (self.era, self.seq) = (end.era, end.seq);
        Ok(())
    }
}

#[wasm_bindgen]
impl Reader {
    /// Asks for the list of changes, and tells which objects the next `refresh` will read.
    pub fn ahead(&mut self) -> Result<Vec<String>, JsError> {
        let list = self.changes(self.seq).map_err(code)?;
        let manifests = list.0.values().filter(|r| r.part == MANIFEST);
        let paths = self.paths(manifests.flat_map(|r| &r.body));
        self.ahead = Some(list);
        Ok(paths)
    }
    /// What is new, as JSON. The first time, that is the whole list.
    pub fn refresh(&mut self) -> Result<String, JsError> {
        let mut done = self.pull();
        // Another device was faster, and the server has thinned out what was new a moment ago.
        if matches!(done, Err(Error::Refused(Problem::NotFound, ..))) {
            done = self.pull();
        }
        done.map_err(code)?;
        let mut news = std::mem::take(&mut self.news);
        let drafts = &self.drafts;
        news.lost
            .retain(|key| drafts.get(key).is_some_and(|d| d.lost));
        let notes: Vec<Value> = news.notes.iter().map(|&i| self.entry(i)).collect();
        Ok(json!({"notes": notes, "pages": news.pages, "lost": news.lost}).to_string())
    }
}
