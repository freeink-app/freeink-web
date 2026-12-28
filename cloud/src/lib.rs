//! Read-only protocol 1 client for the disposable demo account.
use freeink_sync::api::{Api, Http, Request};
use freeink_sync::content::Part;
use freeink_sync::crypto::Key;
use freeink_sync::wire::{MANIFEST, PROTOCOL, Revision};
use serde_json::Value;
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
    api: Api<Net>,
    key: Key,
    pages: Vec<Revision>,
}

fn read(api: &mut Api<Net>, key: &Key, r: &Revision) -> Result<Value, JsError> {
    let objects = r
        .body
        .iter()
        .map(|&hash| api.get(hash))
        .collect::<Result<Vec<_>, _>>()?;
    let part = Part::open(&objects, &key.of_note(r.note), r.note, r.part, r.rev)?;
    Ok(part.doc)
}

#[wasm_bindgen]
impl Reader {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Result<Reader, JsError> {
        let mut api = Api::new(Net, None);
        let [min, max] = api.server()?.protocol;
        if !(min..=max).contains(&PROTOCOL) {
            return Err(JsError::new("Incompatible server"));
        }
        let access = api.sign_in("demo", "made-up-password", "Browser demo")?;
        Ok(Self {
            api,
            key: access.key,
            pages: vec![],
        })
    }

    pub fn titles(&mut self) -> Result<Vec<String>, JsError> {
        let changes = self.api.changes(0)?;
        // shortcut: the fixture fits one response, paginate and verify the digest in stage 1.
        if changes.more {
            return Err(JsError::new("Too many notes"));
        }
        let mut titles = vec![];
        for r in changes
            .parts
            .iter()
            .filter(|r| r.part == MANIFEST && !r.body.is_empty())
        {
            let doc = read(&mut self.api, &self.key, r)?;
            let first: Uuid = serde_json::from_value(doc["pages"][0].clone())?;
            let page = changes
                .parts
                .iter()
                .find(|p| p.note == r.note && p.part == first && !p.body.is_empty());
            self.pages
                .push(page.ok_or_else(|| JsError::new("Missing page"))?.clone());
            titles.push(
                doc["title"]
                    .as_str()
                    .ok_or_else(|| JsError::new("Missing title"))?
                    .to_owned(),
            );
        }
        Ok(titles)
    }

    pub fn open(&mut self, index: usize) -> Result<String, JsError> {
        let page = self
            .pages
            .get(index)
            .ok_or_else(|| JsError::new("Missing page"))?;
        Ok(read(&mut self.api, &self.key, page)?.to_string())
    }
}
