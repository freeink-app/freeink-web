//! Online protocol 1 client. All secrets stay in the network worker.
mod manage;
mod news;
mod objects;
mod share;
mod visit;
mod write;
use freeink_sync::Error;
use freeink_sync::api::{Api, Http, Request};
use freeink_sync::content::{Part, put_pictures};
use freeink_sync::crypto::{Key, PIECE};
use freeink_sync::files::FileRef;
use freeink_sync::wire::{Hash, MANIFEST, PROTOCOL, Problem, Revision};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use uuid::Uuid;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(catch, js_namespace = globalThis)]
    fn request(method: &str, path: &str, token: &str, body: &[u8]) -> Result<Vec<u8>, JsValue>;
    #[wasm_bindgen(js_namespace = globalThis)]
    fn responseStatus() -> u16;
}

struct Net {
    /// Somebody with a link gets the objects of the link, and nothing else.
    link: Option<Uuid>,
}

impl Net {
    fn path(&self, path: String) -> String {
        match (self.link, path.strip_prefix("/v1/objects/")) {
            (Some(link), Some(hash)) => format!("/v1/shared/{link}/{hash}"),
            _ => path,
        }
    }
}

impl Http for Net {
    fn send(&mut self, r: Request) -> Result<(u16, Vec<u8>), String> {
        let path = self.path(r.path);
        let bytes = request(r.method, &path, r.token.unwrap_or_default(), &r.body)
            .map_err(|_| "Offline")?;
        Ok((responseStatus(), bytes))
    }
}

/// The place of a note in `Reader::notes`, which never changes, and the id of a page.
type Page = (usize, Uuid);

struct Note {
    id: Uuid,
    title: String,
    folder: Option<String>,
    word: bool,
    /// Empty if it was deleted, or cannot be read here.
    pages: Vec<Uuid>,
    unreadable: bool,
    /// In milliseconds, as the desktop writes it.
    created: f64,
}

#[wasm_bindgen]
pub struct Reader {
    api: Api<Net>,
    key: Key,
    session: i64,
    era: Uuid,
    seq: u64,
    revisions: BTreeMap<(Uuid, Uuid), Revision>,
    /// The last content of deleted pages. Somebody may be writing on one.
    gone: BTreeMap<(Uuid, Uuid), Revision>,
    notes: Vec<Note>,
    /// The list of changes that `ahead` brought for the next `refresh`.
    ahead: Option<news::List>,
    news: news::News,
    drafts: HashMap<Page, write::Draft>,
    pending: Option<write::Upload>,
    copy: Option<share::Copy>,
    pdf: Option<FileRef>,
    /// The pictures of the last pages, by their first object.
    pictures: HashMap<Hash, Vec<u8>>,
    /// The places that the last `strike` changed, and how many pieces are left of each.
    struck: Vec<(usize, usize)>,
}

const TOO_LARGE: &str = "page size";

/// What went wrong, as a word for `failures` in web/saving.ts.
fn code(e: Error) -> JsError {
    use Problem::*;
    JsError::new(match e {
        Error::Offline(_) => "offline",
        Error::Refused(SignIn, ..) => "wrong",
        Error::Refused(TooManyRequests | Internal | Conflict, ..) => "busy",
        Error::Refused(NotFound, ..) => "missing",
        Error::Refused(QuotaExceeded, ..) => "full",
        Error::Refused(TooLarge, ..) | Error::Damaged(TOO_LARGE) => "large",
        Error::Refused(UpdateRequired, ..) | Error::TooNew => "update",
        Error::Library(why) if why == manage::CHANGED => "changed",
        Error::Library(why) if why == manage::NOTHING => "nothing",
        Error::Library(_) => "gone",
        _ => "refused",
    })
}

// Use the same bound on upload so a saved revision remains readable here.
const MAX_BODY_OBJECTS: usize = (16 * 1024 * 1024usize).div_ceil(PIECE);

fn read(api: &mut Api<Net>, key: &Key, r: &Revision) -> Result<Part, Error> {
    if r.body.is_empty() || r.body.len() > MAX_BODY_OBJECTS {
        return Err(Error::Damaged(TOO_LARGE));
    }
    let objects = r
        .body
        .iter()
        .map(|&h| api.get(h))
        .collect::<Result<Vec<_>, _>>()?;
    if api.http.link.is_some() {
        let part = Part::open_within(visit::MAX_PAGE, &objects, key, r.note, r.part, r.rev);
        return part.map(|(part, _)| part);
    }
    Part::open(&objects, &key.of_note(r.note), r.note, r.part, r.rev)
}

/// Sends the objects of a part and returns their names.
fn send(api: &mut Api<Net>, sealed: Vec<Vec<u8>>) -> Result<Vec<Hash>, Error> {
    let mut body = vec![];
    for bytes in sealed {
        body.push(Hash::of(&bytes));
        api.put(bytes)?;
    }
    Ok(body)
}

/// Which piece of a file an object is, as in `files.rs` of freeink-sync, where it is private.
fn place(n: usize, count: usize) -> Vec<u8> {
    let mut place = b"file".to_vec();
    place.extend((n as u32).to_be_bytes());
    place.extend((count as u32).to_be_bytes());
    place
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
    for (i, h) in f.objects.iter().enumerate() {
        let piece = key.open(&place(i, f.objects.len()), &api.get(*h)?)?;
        if piece.len() != (f.size as usize - bytes.len()).min(PIECE) {
            return Err(bad);
        }
        bytes.extend(piece)
    }
    Ok(bytes)
}

impl Reader {
    fn with(api: Api<Net>, key: Key, session: i64) -> Self {
        Self {
            api,
            key,
            session,
            era: Uuid::nil(),
            seq: 0,
            revisions: Default::default(),
            gone: Default::default(),
            notes: vec![],
            ahead: None,
            news: Default::default(),
            drafts: Default::default(),
            pending: None,
            copy: None,
            pdf: None,
            pictures: Default::default(),
            struck: vec![],
        }
    }
    /// Where the worker can get these objects before they are asked for one by one.
    fn paths<'a>(&self, objects: impl IntoIterator<Item = &'a Hash>) -> Vec<String> {
        let path = |hash| self.api.http.path(format!("/v1/objects/{hash}"));
        objects.into_iter().map(path).collect()
    }
}

#[wasm_bindgen]
impl Reader {
    #[wasm_bindgen(constructor)]
    pub fn new(user: &str, password: &str) -> Result<Reader, JsError> {
        let mut api = Api::new(Net { link: None }, None);
        let [min, max] = api.server().map_err(code)?.protocol;
        if !(min..=max).contains(&PROTOCOL) {
            return Err(code(Error::TooNew));
        }
        let access = api.sign_in(user, password, "FreeInk Web").map_err(code)?;
        let sessions = api.account().map_err(code)?.sessions;
        let session = sessions.into_iter().find(|s| s.current);
        let session = session.ok_or_else(|| JsError::new("refused"))?.id;
        Ok(Self::with(api, access.key, session))
    }
    /// Goes on with the session of a page that was loaded again.
    pub fn resume(token: String, key: &str, session: i32) -> Result<Reader, JsError> {
        let api = Api::new(Net { link: None }, Some(token));
        let key = Key::from_text(key).map_err(code)?;
        Ok(Self::with(api, key, session.into()))
    }
    // Keep the draft and exact pending revision IDs across session expiry.
    pub fn renew(&mut self, user: &str, password: &str) -> Result<(), JsError> {
        let mut fresh = Self::new(user, password)?;
        if self.key != fresh.key {
            let _ = fresh.logout();
            return Err(JsError::new("wrong"));
        }
        (self.api, self.session) = (fresh.api, fresh.session);
        Ok(())
    }
    /// For the window, which keeps it while its tab is open.
    pub fn session(&self) -> String {
        json!({"id": self.session, "token": self.api.token, "key": self.key.to_text()}).to_string()
    }
    pub fn logout(&mut self) -> Result<(), JsError> {
        self.api.end_session(self.session).map_err(code)
    }
    pub fn open(&mut self, index: usize, page: &str) -> Result<String, JsError> {
        let key = (index, page.parse()?);
        let part = match self.drafts.get(&key) {
            Some(draft) => draft.local.clone(),
            None => self.original(key).map_err(code)?.0,
        };
        self.document(part)
    }
    /// With its pictures, and remembers its PDF.
    fn document(&mut self, mut part: Part) -> Result<String, JsError> {
        let bad = || JsError::new("Missing");
        let mut left = 32 * 1024 * 1024u64;
        put_pictures(&mut part.doc, |id| {
            let picture = part.files.get(id).ok_or(Error::Damaged("picture"))?;
            left = left
                .checked_sub(picture.size)
                .ok_or(Error::Damaged("picture size"))?;
            self.picture(picture)
        })
        .map_err(code)?;
        self.pdf = if part.doc["pdf"].is_null() {
            None
        } else {
            let id = part.doc["pdf"]["file"].as_str().ok_or_else(bad)?;
            Some(part.files.remove(id).ok_or_else(bad)?)
        };
        Ok(part.doc.to_string())
    }
    /// The objects that `open` reads first. None if the page is here already.
    pub fn page_paths(&self, index: usize, page: &str) -> Vec<String> {
        let Ok(page) = page.parse() else {
            return vec![];
        };
        if self.drafts.contains_key(&(index, page)) {
            return vec![];
        }
        self.paths(self.current((index, page)).iter().flat_map(|r| &r.body))
    }
    /// The objects that `pdf_bytes` reads.
    pub fn pdf_paths(&self) -> Vec<String> {
        self.paths(self.pdf.iter().flat_map(|f| &f.objects))
    }
    pub fn pdf_id(&self) -> Option<String> {
        self.pdf
            .as_ref()
            .and_then(|f| f.objects.first())
            .map(ToString::to_string)
    }
    pub fn pdf_bytes(&mut self) -> Result<Vec<u8>, JsError> {
        let pdf = self.pdf.as_ref().ok_or_else(|| JsError::new("PDF"))?;
        file(&mut self.api, pdf).map_err(code)
    }
}
