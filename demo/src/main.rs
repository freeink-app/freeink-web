//! Local test harness. Only the disposable account accepts edits.
mod elsewhere;

use axum::{
    extract::Request,
    http::{Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use freeink_cloud::{Cloud, config::Config, http, objects};
use freeink_core::Page;
use freeink_render::{ExportBackground, RenderResources, render_page};
use freeink_sync::{
    content::Part,
    crypto::{Key, new_recovery_code, password_lock, recovery_lock},
    wire::{Hash, MANIFEST, Push, PushPart, Register},
};
use rusqlite::params;
use serde_json::{Value, json};
use std::{cell::RefCell, fs, io::Write, net::SocketAddr, path::Path, sync::Arc};
use uuid::Uuid;

fn fixture() -> Value {
    json!({
        "template":"ruled", "futurePage":{"keep":true},
        "items":[
            {"kind":"stroke","id":"a","color":"#1556ba","width":6,"futurePen":[1,2],
             "points":[{"x":104,"y":112,"p":0.1},{"x":142,"y":63,"p":0.75},
                       {"x":168,"y":130,"p":0.95},{"x":197,"y":74,"p":0.3},
                       {"x":218,"y":110,"p":0.8},{"x":275,"y":89,"p":0.1}]},
            {"kind":"stroke","id":"b","color":"#243340","width":4,
             "points":[{"x":115,"y":147,"p":0.2},{"x":230,"y":139,"p":0.9},
                       {"x":312,"y":148,"p":0.4}]}
        ]
    })
}

/// Returns what another device wrote after the browser has read the originals.
fn seed(cloud: &Cloud) -> Vec<Push> {
    let mut concurrent = vec![];
    let account = Key::random();
    let (kdf, password) = password_lock("made-up-password", &account).unwrap();
    let signed = cloud
        .register(&Register {
            user: "demo".into(),
            password,
            kdf,
            device: "Fixture".into(),
            recovery: recovery_lock(&new_recovery_code(), &account).unwrap(),
            invite: Some(cloud.new_invite().unwrap()),
        })
        .unwrap();
    let caller = cloud.caller(&signed.token).unwrap();

    let sealed = RefCell::new(vec![]);
    let store = |bytes: &[u8]| {
        sealed.borrow_mut().push(bytes.to_vec());
        Hash::of(bytes)
    };
    let mut pushes = vec![];
    let mut position = cloud.changes(&caller, 0).unwrap();
    for n in 0..200 {
        let note = Uuid::new_v4();
        let pages: Vec<_> = (0..if n == 0 { 200 } else { 10 })
            .map(|_| Uuid::new_v4())
            .collect();
        if n == 0 || n == 4 {
            let rev = Uuid::new_v4();
            let part = if n == 0 { pages[0] } else { MANIFEST };
            let mut doc = fixture();
            doc["items"].as_array_mut().unwrap().push(json!({"kind":"stroke","id":"desktop","width":5,"points":[{"x":100,"y":370,"p":0.9},{"x":560,"y":370,"p":0.9}]}));
            let body = if n == 0 {
                Part::new(doc, Default::default(), 1)
                    .seal(&account.of_note(note), note, part, rev)
                    .iter()
                    .map(|b| store(b))
                    .collect()
            } else {
                vec![]
            };
            concurrent.push(Push {
                note,
                era: position.era,
                seen: 0,
                parts: vec![PushPart {
                    part,
                    rev,
                    body,
                    files: vec![],
                    copy: false,
                }],
            });
        }
        let title = match n {
            0 => "Bài tập".to_owned(),
            1 => "PDF".into(),
            2 => "Word".into(),
            3 => "Unknown".into(),
            _ => format!("Note {n:03}"),
        };
        let mut manifest = json!({"title":title,"pages":pages,"created":n as i64*86_400_000,"folder":if n<4{"School"}else{"Home"}});
        if n == 2 {
            manifest["word"] = json!("sample.docx")
        }
        let mut parts = vec![];
        for (i, part) in pages.into_iter().chain([MANIFEST]).enumerate() {
            let rev = Uuid::new_v4();
            let mut files = std::collections::BTreeMap::new();
            let mut doc = fixture();
            if part == MANIFEST {
                doc = manifest.clone()
            } else if n == 1 && i == 0 {
                let bytes = pdf_fixture();
                let key = account.of_file(Hash::of(&bytes));
                let chunks = bytes.chunks(freeink_sync::crypto::PIECE);
                let count = chunks.len();
                let objects = chunks
                    .enumerate()
                    .map(|(i, b)| {
                        let mut place = b"file".to_vec();
                        place.extend((i as u32).to_be_bytes());
                        place.extend((count as u32).to_be_bytes());
                        store(&key.seal(&place, b))
                    })
                    .collect();
                files.insert(
                    "sheet".into(),
                    freeink_sync::files::FileRef {
                        key: key.to_text(),
                        size: bytes.len() as u64,
                        objects,
                        parts: vec![],
                    },
                );
                doc = json!({"template":"blank","items":[],"pdf":{
                    "file":"sheet","page":0,"height":1056,"parts":[
                    {"left":0,"right":816,"top":0,"bottom":456,"at":0,"to":456},
                    {"left":0,"right":816,"top":456,"bottom":456,"at":456,"to":556,"room":true},
                    {"left":0,"right":816,"top":456,"bottom":956,"at":556,"to":1056}
                ]}})
            } else if n == 3 {
                let item = match i {
                    1 => {
                        json!({"kind":"image","src":"data:image/png;base64,YmFk","x":1,"y":1,"w":10,"h":10})
                    }
                    2 => json!({"kind":"stroke","points":[]}),
                    3 => {
                        json!({"kind":"image","src":"https://invalid.invalid/external","x":1,"y":1,"w":10,"h":10})
                    }
                    _ => json!({"kind":"unknown"}),
                };
                doc = json!({"items":[item],"template":"blank"})
            } else if n != 0 || i > 0 {
                let paper = [
                    "blank",
                    "ruled",
                    "graph",
                    "dots",
                    "dark",
                    "music",
                    "narrow",
                    "squares",
                    "school",
                    "isometric",
                    "cornell",
                    "darksquares",
                ][i % 12];
                doc = json!({"template":paper,"landscape":i==1,"items":[
                {"kind":"text","id":"t","x":80,"y":80,"text":format!("Tiếng Việt – Bài tập {}",i+1),"size":30,"color":if i%12==4||i%12==11{"#ffffff"}else{"#1556ba"}},
                {"kind":"shape","id":"s","shape":"rect","x":110,"y":200,"x2":300,"y2":310,"color":"#1556ba"},
                {"kind":"image","id":"i","src":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","x":350,"y":200,"w":64,"h":64}
                ]})
            }
            let refs = files
                .values()
                .flat_map(|f| f.objects.iter().copied())
                .collect();
            let body = Part::new(doc, files, 0)
                .seal(&account.of_note(note), note, part, rev)
                .iter()
                .map(|b| store(b))
                .collect();
            parts.push(PushPart {
                part,
                rev,
                body,
                files: refs,
                copy: false,
            });
        }
        pushes.push(Push {
            note,
            era: position.era,
            seen: 0,
            parts,
        });
    }
    // `add_object` waits for the disk each time, which takes 20 s for all of them.
    cloud
        .db
        .write(|tx| {
            for bytes in sealed.into_inner() {
                let hash = Hash::of(&bytes);
                let name = objects::name(caller.account, &hash);
                let path = Path::new(&cloud.config.objects).join(name);
                fs::create_dir_all(path.parent().unwrap())?;
                let added = "INSERT OR IGNORE INTO objects (account, hash, size, added)
                    VALUES (?1, ?2, ?3, 0)";
                tx.prepare_cached(added)?
                    .execute(params![caller.account, hash.0, bytes.len()])?;
                fs::write(path, bytes)?;
            }
            Ok(())
        })
        .unwrap();
    for mut push in pushes {
        push.seen = position.seq;
        position.seq = cloud.push(&caller, &push).unwrap().0.seq;
    }
    concurrent
}

fn pdf_fixture() -> Vec<u8> {
    let mut pdf = String::from("%PDF-1.4\n");
    let mut offsets = String::new();
    let content = "1 0 0 rg 300 100 100 100 re f\n";
    for (i,obj) in ["<< /Type /Catalog /Pages 2 0 R >>".into(),"<< /Type /Pages /Count 1 /Kids [3 0 R] >>".into(),"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Rotate 90 /Resources << >> /Contents 4 0 R >>".into(),format!("<< /Length {} >>\nstream\n{content}endstream",content.len())].iter().enumerate(){
 offsets+=&format!("{:010} 00000 n \n",pdf.len());
 pdf+=&format!("{} 0 obj\n{obj}\nendobj\n",i+1);
 }
    let size = 50 * 1024 * 1024;
    let trailer = |pos| {
        format!(
            "xref\n0 5\n0000000000 65535 f \n{offsets}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n{pos}\n%%EOF\n"
        )
    };
    let pos = size - trailer(size).len();
    let mut bytes = pdf.into_bytes();
    bytes.resize(pos, b' ');
    bytes.extend(trailer(pos).bytes());
    bytes
}

const CSP: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

async fn restrict(req: Request, next: Next) -> Response {
    let path = req.uri().path();
    let page = !path.starts_with("/v1/");
    let login = req.method() == Method::POST && matches!(path, "/v1/kdf" | "/v1/sessions");
    if req.method() != Method::GET
        && !login
        && !(req.method() == Method::POST
            && matches!(
                path,
                "/v1/push" | "/v1/objects/missing" | "/v1/revisions/unknown"
            ))
        && !(req.method() == Method::PUT && path.starts_with("/v1/objects/"))
        && !(matches!(*req.method(), Method::PUT | Method::DELETE)
            && path.starts_with("/v1/links/"))
        && !(req.method() == Method::DELETE && path.starts_with("/v1/sessions/"))
    {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let mut response = next.run(req).await;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_SECURITY_POLICY, CSP.parse().unwrap());
    // Cloud says it itself for `/v1`. Setting it here too would hide that it is missing.
    if page {
        headers.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    }
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    headers.insert(header::REFERRER_POLICY, "no-referrer".parse().unwrap());
    response
}

#[tokio::main]
async fn main() {
    if std::env::args().nth(1).as_deref() == Some("--reference") {
        let page: Page = serde_json::from_value(fixture()).unwrap();
        let image = render_page(
            &page,
            1.,
            ExportBackground::Paper,
            &mut RenderResources::new(),
        )
        .unwrap();
        std::io::stdout().write_all(image.data()).unwrap();
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let config = Config::read(|name| {
        (name == "FREEINK_DATA").then(|| dir.path().to_str().unwrap().to_owned())
    })
    .unwrap();
    let cloud = Arc::new(Cloud::open(config).unwrap());
    let concurrent = seed(&cloud);
    let mut app = http::app(cloud.clone());
    for name in [
        "index.html",
        "style.css",
        "NotoSans-LICENSE",
        "app.js",
        "covers.js",
        "session.js",
        "dom.js",
        "link.js",
        "list.js",
        "manage.js",
        "objects.js",
        "pages.js",
        "pen.js",
        "saving.js",
        "share.js",
        "words.js",
        "worker.js",
        "render.js",
        "ink.js",
        "ink_bg.wasm",
        "cloud.js",
        "cloud_bg.wasm",
    ] {
        let mime = match name.rsplit('.').next().unwrap() {
            "html" => "text/html; charset=utf-8",
            "css" => "text/css",
            "NotoSans-LICENSE" => "text/plain",
            "wasm" => "application/wasm",
            _ => "text/javascript",
        };
        let path = if name == "index.html" {
            "/".into()
        } else {
            format!("/{name}")
        };
        let data = axum::body::Bytes::from(fs::read(format!("dist/{name}")).unwrap());
        app = app.route(
            &path,
            get(move || async move { ([(header::CONTENT_TYPE, mime)], data) }),
        );
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    println!("http://{address}/");
    if std::env::args().nth(1).as_deref() == Some("--test") {
        let thread = std::thread::spawn(move || elsewhere::listen(&cloud, address, concurrent));
        // Otherwise the test would wait for the answer, or this would outlive a test that broke.
        std::thread::spawn(|| std::process::exit(thread.join().is_err().into()));
    }
    let app = app
        .layer(middleware::from_fn(restrict))
        .into_make_service_with_connect_info::<SocketAddr>();
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .unwrap();
}
