//! A share link: a copy of one note that somebody made, for everybody who has the address. It needs
//! no account. Whoever made it is a stranger, so everything is checked before memory is used for it.

use super::*;
use flate2::read::DeflateDecoder;
use freeink_sync::share::Address;
use freeink_sync::wire::MAX_LINK_PAGES;
use std::collections::BTreeSet;
use std::io;

/// Bytes of a page when it is unpacked, as in `share.rs` of freeink-sync. Parsed, it takes 20 times
/// the memory.
pub(super) const MAX_PAGE: u64 = 16 * 1024 * 1024;

/// Opens a part of a link, if it is not too large when unpacked.
// shortcut: `Part::open` allows 512 MB, so this unpacks twice. Not needed once `open_within` of
// freeink-sync is public.
pub(super) fn open(objects: &[Vec<u8>], key: &Key, r: &Revision) -> Result<Part, Error> {
    let mut packed = vec![];
    for (n, object) in objects.iter().enumerate() {
        let mut place = b"part".to_vec();
        for id in [r.note, r.part, r.rev] {
            place.extend(id.as_bytes());
        }
        place.extend((n as u32).to_be_bytes());
        place.extend((objects.len() as u32).to_be_bytes());
        packed.extend(key.open(&place, object)?);
    }
    let mut unpacked = io::Read::take(DeflateDecoder::new(&*packed), MAX_PAGE + 1);
    let size = io::copy(&mut unpacked, &mut io::sink());
    if !size.is_ok_and(|size| size <= MAX_PAGE) {
        return Err(Error::Damaged(TOO_LARGE));
    }
    Part::open(objects, key, r.note, r.part, r.rev)
}

impl Reader {
    /// Everything is read before anything changes, as in `pull`.
    pub(super) fn pull_link(&mut self, link: Uuid) -> Result<(), Error> {
        let damaged = || Error::Damaged("the note of this link");
        let mut new = BTreeMap::new();
        for part in self.api.shared(link)?.parts {
            let r = Revision {
                note: link,
                part: part.part,
                rev: part.rev,
                seq: 0,
                at: 0,
                device: String::new(),
                body: part.body,
                copy: false,
            };
            if new.insert((link, r.part), r).is_some() {
                return Err(damaged());
            }
        }
        let manifest = new.get(&(link, MANIFEST)).ok_or_else(damaged)?;
        let manifest = read(&mut self.api, &self.key, manifest)?.doc;
        let mut note = Note::new(link);
        note.take(&manifest).ok_or_else(damaged)?;
        note.title = note.title.chars().take(200).collect();
        note.folder = None;
        let pages: BTreeSet<_> = note.pages.iter().collect();
        if pages.len() != note.pages.len()
            || pages.len() > MAX_LINK_PAGES
            || !pages.iter().all(|&&page| new.contains_key(&(link, page)))
        {
            return Err(damaged());
        }
        let is_new = |key| {
            let rev = |all: &BTreeMap<_, Revision>| all.get(key).map(|r| r.rev);
            rev(&self.revisions) != rev(&new)
        };
        if !self.notes.is_empty() {
            let changed = new.keys().filter(|key| is_new(key)).map(|key| (0, key.1));
            self.news.pages.extend(changed);
        }
        self.news.notes.insert(0);
        self.revisions = new;
        self.notes = vec![note];
        Ok(())
    }
}

#[wasm_bindgen]
impl Reader {
    /// `address` is the whole link. What is behind its `#` never leaves this worker. The first
    /// `refresh` brings the note.
    pub fn visit(address: &str) -> Result<Reader, JsError> {
        let link = Address::read(address).map_err(code)?.link;
        let key = address.trim().rsplit_once('.');
        let key = Key::from_text(key.unwrap_or_default().1).map_err(code)?;
        // Never with a token.
        let api = Api::new(Net { link: Some(link) }, None);
        Ok(Self::with(api, key, 0))
    }
}
