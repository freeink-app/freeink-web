//! Local test harness. The browser can sign in and read, never upload.
use axum::{
    extract::Request,
    http::{Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use freeink_cloud::{Cloud, config::Config, http};
use freeink_core::Page;
use freeink_render::{ExportBackground, RenderResources, render_page};
use freeink_sync::{
    content::Part,
    crypto::{Key, new_recovery_code, password_lock, recovery_lock},
    wire::{Hash, MANIFEST, Push, PushPart, Register},
};
use serde_json::{Value, json};
use std::{fs, io::Write, net::SocketAddr, sync::Arc};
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

fn seed(cloud: &Cloud) {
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
    let note = Uuid::new_v4();
    let page = Uuid::new_v4();
    let manifest =
        json!({"title":"Bài tập", "pages":[page], "created":0, "word":null, "futureTitle":17});
    let parts = [(page, fixture()), (MANIFEST, manifest)].map(|(part, doc)| {
        let rev = Uuid::new_v4();
        let objects =
            Part::new(doc, Default::default(), 0).seal(&account.of_note(note), note, part, rev);
        let body = objects
            .iter()
            .map(|bytes| {
                let hash = Hash::of(bytes);
                let path = cloud.config.new_file().unwrap();
                fs::write(&path, bytes).unwrap();
                cloud
                    .add_object(&caller, hash, bytes.len() as u64, &path)
                    .unwrap();
                hash
            })
            .collect();
        PushPart {
            part,
            rev,
            body,
            files: vec![],
            copy: false,
        }
    });
    cloud
        .push(
            &caller,
            &Push {
                note,
                era: cloud.changes(&caller, 0).unwrap().era,
                seen: 0,
                parts: parts.into(),
            },
        )
        .unwrap();
}

const CSP: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

async fn restrict(req: Request, next: Next) -> Response {
    let path = req.uri().path();
    let login = req.method() == Method::POST && matches!(path, "/v1/kdf" | "/v1/sessions");
    if req.method() != Method::GET && !login {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let mut response = next.run(req).await;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_SECURITY_POLICY, CSP.parse().unwrap());
    headers.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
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
    let cloud = Cloud::open(config).unwrap();
    seed(&cloud);
    let mut app = http::app(Arc::new(cloud));
    for name in [
        "index.html",
        "style.css",
        "app.js",
        "worker.js",
        "ink.js",
        "ink_bg.wasm",
        "cloud.js",
        "cloud_bg.wasm",
    ] {
        let mime = match name.split_once('.').unwrap().1 {
            "html" => "text/html; charset=utf-8",
            "css" => "text/css",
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
    println!("http://{}/", listener.local_addr().unwrap());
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
