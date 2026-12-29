//! Makes, lists and ends links to copies of the user's notes, as `Client::share` of freeink-sync
//! does it for a library. Here a copy is made of what the server has, some pages at a time.

use super::write::invalid;
use super::*;
use freeink_sync::content::{pdf_of, picture_ids};
use freeink_sync::share::Address;
use freeink_sync::wire::{LinkPart, MAX_LINK, MAX_LINK_PAGES, PutLink};
use std::collections::HashSet;

/// Bytes of everything in a link when it is unpacked. Nobody opens a larger one.
const MAX_OPENED: u64 = 1024 * 1024 * 1024;

/// A copy that is on its way.
pub(super) struct Copy {
    note: usize,
    link: Uuid,
    /// The manifest is the last one.
    todo: Vec<Uuid>,
    parts: Vec<LinkPart>,
    files: HashSet<String>,
    left: u64,
}

impl Copy {
    /// The same limits as for those who open it.
    fn count(&mut self, part: &Part) -> Result<(), Error> {
        let size = |id: &str| part.files.get(id).map_or(0, |f| f.size);
        let page = part.doc.to_string().len() as u64;
        let pictures = picture_ids(&part.doc)
            .map(size)
            .fold(0, u64::saturating_add);
        let mut all = page.saturating_add(pictures);
        let word = part.doc["word"].as_str();
        for file in word.into_iter().chain(pdf_of(&part.doc)) {
            if self.files.insert(file.into()) {
                all = all.saturating_add(size(file));
            }
        }
        let left = self.left.checked_sub(all);
        let left = left.filter(|_| page <= visit::MAX_PAGE && pictures <= MAX_LINK);
        self.left = left.ok_or(Error::Damaged(TOO_LARGE))?;
        Ok(())
    }
}

/// Only what the page or manifest shows goes out.
fn strip(part: Part) -> Part {
    let Part {
        mut doc, mut files, ..
    } = part;
    if let Some(fields) = doc.as_object_mut().filter(|doc| doc.contains_key("pages")) {
        // Not the folder, nor what is not known here: perhaps it is not for others.
        fields.retain(|key, _| ["title", "created", "word", "pages"].contains(&&**key));
    }
    let mut used: HashSet<String> = picture_ids(&doc).map(String::from).collect();
    used.extend(pdf_of(&doc).map(String::from));
    used.extend(doc["word"].as_str().map(String::from));
    files.retain(|id, _| used.contains(id));
    Part::new(doc, files, 0)
}

impl Reader {
    fn begin_copy(&mut self, note: usize, link: Uuid) -> Result<usize, Error> {
        let known = self.notes.get(note).filter(|n| !n.pages.is_empty());
        let mut todo = vec![MANIFEST];
        todo.extend(known.ok_or_else(invalid)?.pages.iter().rev());
        if todo.len() > MAX_LINK_PAGES + 1 {
            return Err(Error::Damaged(TOO_LARGE));
        }
        let count = todo.len();
        self.copy = Some(Copy {
            note,
            link,
            todo,
            parts: vec![],
            files: Default::default(),
            left: MAX_OPENED,
        });
        Ok(count)
    }

    fn copy_part(&mut self, copy: &mut Copy) -> Result<(), Error> {
        let part = copy.todo.pop().ok_or_else(invalid)?;
        let note = self.notes[copy.note].id;
        let head = self.revisions.get(&(note, part)).ok_or_else(invalid)?;
        let content = strip(read(&mut self.api, &self.key, &head.clone())?);
        copy.count(&content)?;
        // A revision is the same only for the same content, so each copy gets new ones.
        let rev = Uuid::new_v4();
        let mut body = vec![];
        for bytes in content.seal(&self.key.of_link(copy.link), copy.link, part, rev) {
            body.push(Hash::of(&bytes));
            self.api.put(bytes)?;
        }
        let files = content.files.values();
        copy.parts.push(LinkPart {
            part,
            rev,
            body,
            files: files.flat_map(|f| f.objects.iter().copied()).collect(),
        });
        Ok(())
    }
}

#[wasm_bindgen]
impl Reader {
    /// The links of the account, the newest copy first, as JSON. `server` is the address of this
    /// website.
    pub fn links(&mut self, server: &str) -> Result<String, JsError> {
        let rules = self.api.server().map_err(code)?.links;
        let rules = rules.ok_or_else(|| JsError::new("noLinks"))?;
        let mut links = self.api.links().map_err(code)?;
        links.sort_by_key(|link| std::cmp::Reverse(link.at));
        let mut all = vec![];
        for info in links {
            let address = Address::new(server, info.link, &self.key).map_err(code)?;
            let note = self.notes.iter().position(|n| n.id == info.note);
            all.push(json!({
                "link": info.link,
                "note": note,
                "until": info.until,
                "address": address.to_string(),
            }));
        }
        Ok(json!({"days": rules.days, "all": all}).to_string())
    }

    /// Begins a copy of a note for a new link, or for one that lives. Returns how many parts it has.
    pub fn share(&mut self, index: usize, link: Option<String>) -> Result<usize, JsError> {
        let link = match link {
            Some(link) => link.parse()?,
            None => Uuid::new_v4(),
        };
        self.begin_copy(index, link).map_err(code)
    }

    /// The objects that the next calls of `share_part` read.
    pub fn share_paths(&self, count: usize) -> Vec<String> {
        let copy = self.copy.iter();
        let next = copy.flat_map(|copy| {
            let note = self.notes[copy.note].id;
            let next = copy.todo.iter().rev().take(count);
            next.filter_map(move |part| self.revisions.get(&(note, *part)))
        });
        self.paths(next.flat_map(|r| &r.body))
    }

    /// Sends one part.
    pub fn share_part(&mut self) -> Result<(), JsError> {
        let mut copy = self.copy.take().ok_or_else(|| JsError::new("refused"))?;
        self.copy_part(&mut copy).map_err(code)?;
        self.copy = Some(copy);
        Ok(())
    }

    /// From now on the link shows this copy, for so many days.
    pub fn share_done(&mut self, days: u32) -> Result<(), JsError> {
        let copy = self.copy.take().filter(|copy| copy.todo.is_empty());
        let copy = copy.ok_or_else(|| JsError::new("refused"))?;
        let new = PutLink {
            note: self.notes[copy.note].id,
            days,
            parts: copy.parts,
        };
        self.api.put_link(copy.link, &new).map_err(code)?;
        Ok(())
    }

    pub fn end_link(&mut self, link: &str) -> Result<(), JsError> {
        match self.api.end_link(link.parse()?) {
            Err(Error::Refused(Problem::NotFound, ..)) => Ok(()), // it has ended already
            done => done.map_err(code),
        }
    }
}
