//! Names, folders, papers and pages of notes, and what was deleted.

use super::write::{Upload, invalid};
use super::*;
use freeink_sync::wire::{MAX_PARTS, Push, PushPart};
use serde::Deserialize;

/// What to do besides saving ink. See `Task` in web/saving.ts.
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Task {
    Create {
        title: String,
        template: String,
        landscape: bool,
    },
    Append,
    Title(String),
    Folder(Option<String>),
    Remove(Uuid),
    Move {
        page: Uuid,
        before: Option<Uuid>,
    },
    Delete,
    /// The id of a deleted note.
    Restore(Uuid),
}

/// Not in the state that somebody saw when they asked.
pub(super) const CHANGED: &str = "changed";
/// Not on the server any more.
pub(super) const NOTHING: &str = "nothing";

fn because(why: &str) -> Error {
    Error::Library(why.into())
}
/// The server forgets the content of deleted notes after a while.
fn there<T>(result: Result<T, Error>) -> Result<T, Error> {
    match result {
        Err(Error::Refused(Problem::NotFound, ..)) => Err(because(NOTHING)),
        result => result,
    }
}
fn deleted(part: Uuid) -> PushPart {
    PushPart {
        part,
        rev: Uuid::new_v4(),
        body: vec![],
        files: vec![],
        copy: false,
    }
}
/// The last content in a history, which begins with the newest.
fn last(history: &[Revision]) -> Option<&Revision> {
    history.iter().find(|r| !r.copy && !r.body.is_empty())
}

impl Reader {
    /// Changes the manifest that the server has now, so what others did to the note stays.
    pub(super) fn prepare_task(
        &mut self,
        key: Page,
        task: &Task,
        now: i64,
    ) -> Result<Upload, Error> {
        if let Task::Restore(old) = task {
            return self.prepare_restore(key, *old, now);
        }
        let note = self.notes.get(key.0).ok_or_else(invalid)?.id;
        let heads = match self.api.note(note) {
            Err(Error::Refused(Problem::NotFound, ..)) => return Err(because("gone")),
            heads => heads?,
        };
        let head = |part| heads.iter().find(|r| r.part == part && !r.body.is_empty());
        let known = |r: &Revision| {
            let known = self.revisions.get(&(note, r.part));
            known.is_some_and(|known| known.rev == r.rev)
        };
        let now_there = head(MANIFEST).ok_or_else(|| because("gone"))?;
        let changed = || because(CHANGED);
        let mut parts = vec![];
        let mut doc = None;
        if matches!(task, Task::Delete) {
            // Never what another device wrote and nobody has seen here.
            if !heads.iter().all(known) {
                return Err(changed());
            }
            parts.push(deleted(MANIFEST));
        } else {
            let mut manifest = read(&mut self.api, &self.key, now_there)?;
            let pages = manifest.doc["pages"].as_array_mut().ok_or_else(invalid)?;
            let find = |pages: &[Value], page: &Uuid| {
                let id = page.to_string();
                pages.iter().position(|p| p.as_str() == Some(&id))
            };
            match task {
                Task::Title(title) => manifest.doc["title"] = json!(title),
                Task::Folder(folder) => manifest.doc["folder"] = json!(folder),
                Task::Move { page, before } => {
                    let page = pages.remove(find(pages, page).ok_or_else(changed)?);
                    let to = match before {
                        Some(before) => find(pages, before).ok_or_else(changed)?,
                        None => pages.len(),
                    };
                    pages.insert(to, page);
                }
                Task::Remove(page) => {
                    let at = find(pages, page).filter(|_| pages.len() > 1);
                    pages.remove(at.ok_or_else(changed)?);
                    if let Some(head) = head(*page) {
                        if !known(head) {
                            return Err(changed());
                        }
                        parts.push(deleted(*page));
                    }
                }
                _ => return Err(invalid()),
            }
            // Moving a note is no edit of it.
            if !matches!(task, Task::Folder(_)) {
                manifest.modified = now;
            }
            // Before the page that it does not name any more.
            parts.insert(0, self.upload(note, MANIFEST, &manifest)?);
            doc = Some(manifest.doc);
        }
        let seen = heads.iter().map(|r| r.seq).max().unwrap_or(0);
        let part = match task {
            Task::Move { page, .. } => *page,
            _ => MANIFEST,
        };
        let push = Push {
            note,
            era: self.era,
            seen,
            parts,
        };
        Ok(Upload::new(key, part, vec![push], doc))
    }

    /// Makes a new note of the last version of a deleted one, as the desktop app does.
    fn prepare_restore(&mut self, key: Page, old: Uuid, now: i64) -> Result<Upload, Error> {
        let heads = there(self.api.note(old))?;
        let history = there(self.api.history(old, MANIFEST))?;
        let r = last(&history).ok_or_else(|| because(NOTHING))?;
        let mut manifest = there(read(&mut self.api, &self.key, r))?;
        let named: Vec<Uuid> =
            serde_json::from_value(manifest.doc["pages"].take()).map_err(|_| invalid())?;
        let note = Uuid::new_v4();
        let (mut parts, mut pages) = (vec![], vec![]);
        for &page in &named {
            let here = heads.iter().find(|r| r.part == page && !r.body.is_empty());
            let found = match here {
                Some(r) => Some(r.clone()),
                None => match self.api.history(old, page) {
                    Err(Error::Refused(Problem::NotFound, ..)) => None,
                    history => last(&history?).cloned(),
                },
            };
            let Some(r) = found else { continue };
            let content = there(read(&mut self.api, &self.key, &r))?;
            parts.push(self.upload(note, page, &content)?);
            pages.push(page);
        }
        if pages.is_empty() {
            return Err(because(NOTHING));
        }
        manifest.doc["pages"] = json!(pages);
        manifest.modified = now;
        parts.push(self.upload(note, MANIFEST, &manifest)?);
        // The manifest is the last one, so nobody sees a part of the note.
        let mut pushes = vec![];
        while !parts.is_empty() {
            let rest = parts.split_off(parts.len().min(MAX_PARTS));
            pushes.push(Push {
                note,
                era: self.era,
                seen: 0,
                parts,
            });
            parts = rest;
        }
        let mut upload = Upload::new(key, MANIFEST, pushes, Some(manifest.doc));
        upload.missing = named.len() - pages.len();
        Ok(upload)
    }
}

#[wasm_bindgen]
impl Reader {
    /// The deleted notes that the server still has, the last one first.
    // shortcut: a request for every note that was ever deleted, as in the desktop app. Let the
    // server leave out those without content when somebody has to wait for it.
    pub fn deleted(&mut self) -> Result<String, JsError> {
        let marks = self.revisions.values();
        let marks = marks.filter(|r| r.part == MANIFEST && r.body.is_empty());
        let mut marks: Vec<_> = marks.map(|r| (r.seq, r.note)).collect();
        marks.sort_unstable_by(|a, b| b.cmp(a));
        let mut all = vec![];
        for (_, note) in marks {
            let history = match self.api.history(note, MANIFEST) {
                Err(Error::Refused(Problem::NotFound, ..)) => continue,
                history => history.map_err(code)?,
            };
            let Some(r) = last(&history) else { continue };
            let title = match read(&mut self.api, &self.key, r) {
                // It is in the list anyway: restoring it tells what is wrong.
                Err(Error::Damaged(_) | Error::TooNew | Error::Refused(Problem::NotFound, ..)) => {
                    Value::Null
                }
                part => part.map_err(code)?.doc["title"].take(),
            };
            all.push(json!({"note": note, "title": title, "at": history[0].at}));
        }
        Ok(Value::from(all).to_string())
    }
}
