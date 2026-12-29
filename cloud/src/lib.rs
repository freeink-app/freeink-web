//! Online protocol 1 client. All secrets stay in the network worker.
mod write;
use freeink_sync::api::{Api, Http, Request};
use freeink_sync::content::Part;
use freeink_sync::crypto::Key;
use freeink_sync::wire::{MANIFEST, PROTOCOL, Revision};
use uuid::Uuid;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(catch, js_namespace = globalThis)]
    fn request(method: &str, path: &str, token: &str, body: &[u8]) -> Result<Vec<u8>, JsValue>;
    #[wasm_bindgen(js_namespace = globalThis)]
    fn responseStatus() -> u16;
}

struct Net;

impl Http for Net {
    fn send(&mut self, r: Request) -> Result<(u16, Vec<u8>), String> {
        let bytes = request(r.method, &r.path, r.token.unwrap_or_default(), &r.body)
            .map_err(|_| "Offline")?;
        Ok((responseStatus(), bytes))
    }
}

#[wasm_bindgen]
pub struct Reader {
    era: Uuid,
    drafts: std::collections::HashMap<(usize, usize), write::Draft>,
    pending: Option<write::Upload>,
    api: Api<Net>,
    key: Key,
    revisions: std::collections::BTreeMap<(Uuid, Uuid), Revision>,
    notes: Vec<(Uuid, Vec<Uuid>)>,
    pdf: Option<freeink_sync::files::FileRef>,
}
use freeink_sync::{Error, content::put_pictures, crypto::PIECE, files::FileRef, wire::Digest};
use serde_json::json;

// Use the same bound on upload so a saved revision remains readable here.
const MAX_BODY_OBJECTS: usize = (16 * 1024 * 1024usize).div_ceil(PIECE);

fn read(api: &mut Api<Net>, key: &Key, r: &Revision) -> Result<Part, Error> {
    if r.body.is_empty() || r.body.len() > MAX_BODY_OBJECTS {
        return Err(Error::Damaged("page size"));
    }
    let objects = r
        .body
        .iter()
        .map(|&h| api.get(h))
        .collect::<Result<Vec<_>, _>>()?;
    Part::open(&objects, &key.of_note(r.note), r.note, r.part, r.rev)
}

fn file(api: &mut Api<Net>, f: &FileRef) -> Result<Vec<u8>, Error> {
    let bad = Error::Damaged("file");
    if f.size == 0
        || f.size > 100 * 1024 * 1024
        || !f.parts.is_empty()
        || f.size.div_ceil(PIECE as u64) != f.objects.len() as u64
    {
        return Err(bad);
    }
    let key = Key::from_text(&f.key)?;
    let mut bytes = Vec::with_capacity(f.size as usize);
    // FileRef::pieces is crate-private. Protocol 1 numbers ordinary file chunks in big endian.
    for (i, h) in f.objects.iter().enumerate() {
        let mut place = b"file".to_vec();
        place.extend((i as u32).to_be_bytes());
        place.extend((f.objects.len() as u32).to_be_bytes());
        let piece = key.open(&place, &api.get(*h)?)?;
        if piece.len() != (f.size as usize - bytes.len()).min(PIECE) {
            return Err(bad);
        }
        bytes.extend(piece)
    }
    Ok(bytes)
}

#[wasm_bindgen]
impl Reader {
    #[wasm_bindgen(constructor)]
    pub fn new(user: &str, password: &str) -> Result<Reader, JsError> {
        let mut api = Api::new(Net, None);
        let [min, max] = api.server()?.protocol;
        if !(min..=max).contains(&PROTOCOL) {
            return Err(JsError::new("Version"));
        }
        let access = api.sign_in(user, password, "FreeInk Web")?;
        Ok(Self {
            era: Uuid::nil(),
            drafts: Default::default(),
            pending: None,
            api,
            key: access.key,
            revisions: Default::default(),
            notes: vec![],
            pdf: None,
        })
    }
    // Keep the draft and exact pending revision IDs across session expiry.
    pub fn renew(&mut self, user: &str, password: &str) -> Result<(), JsError> {
        let mut fresh = Self::new(user, password)?;
        if self.key != fresh.key {
            let _ = fresh.logout();
            return Err(JsError::new("Account changed"));
        }
        self.api = fresh.api;
        Ok(())
    }
    pub fn logout(&mut self) -> Result<(), JsError> {
        let session = self
            .api
            .account()?
            .sessions
            .into_iter()
            .find(|s| s.current)
            .ok_or_else(|| JsError::new("Session"))?;
        self.api.end_session(session.id)?;
        Ok(())
    }
    pub fn list(&mut self) -> Result<String, JsError> {
        let mut after = 0;
        let mut era = None;
        loop {
            let changes = self.api.changes(after)?;
            if era.replace(changes.era).is_some_and(|v| v != changes.era)
                || (changes.more && changes.seq <= after)
            {
                return Err(JsError::new("Changed"));
            }
            for r in changes.parts {
                if self.revisions.len() >= 100_000 {
                    return Err(JsError::new("Library too large"));
                }
                self.revisions.insert((r.note, r.part), r);
            }
            if !changes.more {
                let mut digest = Digest::default();
                for r in self.revisions.values() {
                    digest.flip(r.rev)
                }
                if digest != changes.digest {
                    return Err(JsError::new("Incomplete"));
                }
                self.era = changes.era;
                break;
            }
            after = changes.seq;
        }
        let mut list = vec![];
        for r in self
            .revisions
            .values()
            .filter(|r| r.part == MANIFEST && !r.body.is_empty())
        {
            let entry = read(&mut self.api, &self.key, r).ok().and_then(|part| {
                let doc = part.doc;
                let pages: Vec<Uuid> = serde_json::from_value(doc["pages"].clone()).ok()?;
                let title = doc["title"].as_str()?;
                if !(1..=2000).contains(&pages.len()) {
                    return None;
                }
                let index = self.notes.len();
                self.notes.push((r.note, pages));
                Some(json!({
                    "index": index,
                    "title": title,
                    "folder": doc["folder"].as_str(),
                    "count": self.notes[index].1.len(),
                    "word": !doc["word"].is_null()
                }))
            });
            list.push(entry);
        }
        Ok(serde_json::to_string(&list)?)
    }
    pub fn open(&mut self, index: usize, page: usize) -> Result<String, JsError> {
        let bad = || JsError::new("Missing");
        let mut part = if let Some(d) = self.drafts.get(&(index, page)) {
            d.local.clone()
        } else {
            self.original(index, page)?
        };
        let mut left = 32 * 1024 * 1024u64;
        put_pictures(&mut part.doc, |id| {
            let picture = part.files.get(id).ok_or(Error::Damaged("picture"))?;
            left = left
                .checked_sub(picture.size)
                .ok_or(Error::Damaged("picture size"))?;
            file(&mut self.api, picture)
        })?;
        self.pdf = if part.doc["pdf"].is_null() {
            None
        } else {
            let id = part.doc["pdf"]["file"].as_str().ok_or_else(bad)?;
            Some(part.files.remove(id).ok_or_else(bad)?)
        };
        Ok(part.doc.to_string())
    }
    pub fn pdf_id(&self) -> Option<String> {
        self.pdf
            .as_ref()
            .and_then(|f| f.objects.first())
            .map(ToString::to_string)
    }
    pub fn pdf_bytes(&mut self) -> Result<Vec<u8>, JsError> {
        Ok(file(
            &mut self.api,
            self.pdf.as_ref().ok_or_else(|| JsError::new("PDF"))?,
        )?)
    }
}
