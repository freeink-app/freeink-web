//! What happens elsewhere while a browser test runs. Each line on standard input is a command, and
//! its answer is one line of JSON.

use freeink_cloud::{Cloud, db};
use freeink_core::{Item, Page};
use freeink_library::{Notebook, Release, turn_on};
use freeink_sync::api::{Api, Http, Request};
use freeink_sync::client::Client;
use freeink_sync::content::{Part, Reader};
use freeink_sync::crypto::Key;
use freeink_sync::share::{Address, Piece, open};
use freeink_sync::wire::{Hash, LinkPart, MANIFEST, Push, PutLink};
use rusqlite::{Connection, params};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::cell::LazyCell;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use tempfile::TempDir;
use uuid::Uuid;

const SESSIONS: &str = "SELECT count(*) FROM sessions WHERE device = 'FreeInk Web'";

pub fn listen(cloud: &Cloud, address: SocketAddr, concurrent: Vec<Push>) {
    let mut concurrent = concurrent.into_iter();
    // The first sync takes a few seconds, so only a test that needs it waits.
    let mut desktop = LazyCell::new(|| Desktop::new(address));
    let sql = |sql: &str| {
        let done = cloud.db.write(|tx| Ok(tx.execute_batch(sql)?));
        done.unwrap();
        Value::Null
    };
    for line in std::io::stdin().lines() {
        let line = line.unwrap();
        let (command, title) = line.split_once(' ').unwrap_or((&line, ""));
        let answer = match command {
            // Ink on the first page of "Bài tập", then the end of "Note 004".
            "change" => {
                let mut api = sign_in(address).0;
                let mut push = concurrent.next().unwrap();
                push.seen = api.changes(0).unwrap().seq;
                api.push(&push).unwrap();
                Value::Null
            }
            "read" => desktop.read(title),
            "write" => {
                desktop.write(title, false);
                desktop.sync();
                Value::Null
            }
            // Without a connection: only the next command that syncs sends it.
            "write-offline" => desktop.write(title, false),
            // The first page goes, and the line is on the one behind it.
            "remove-page-offline" => desktop.write(title, true),
            "titles" => desktop.titles(),
            "delete" => desktop.delete(title),
            // The same link each time, with the note as it is now.
            "share" => desktop.share(title),
            "end" => desktop.end(title),
            "open-link" => open_link(address, title),
            "bad-links" => desktop.bad_links(),
            "sessions" => {
                let count = |r: &rusqlite::Row| r.get::<_, i64>(0);
                let count = cloud.db.write(|tx| Ok(tx.query_row(SESSIONS, [], count)?));
                json!(count.unwrap())
            }
            "full" => sql("UPDATE accounts SET quota = 1"),
            "room" => sql("UPDATE accounts SET quota = NULL"),
            "backup" => sql("CREATE TABLE old_accounts AS SELECT * FROM accounts;
                CREATE TABLE old_notes AS SELECT * FROM notes;
                CREATE TABLE old_revisions AS SELECT * FROM revisions;
                CREATE TABLE old_objects AS SELECT * FROM revision_objects;"),
            "restore" => {
                sql("DELETE FROM revisions; DELETE FROM notes;
                    INSERT INTO notes SELECT * FROM old_notes;
                    INSERT INTO revisions SELECT * FROM old_revisions;
                    INSERT INTO revision_objects SELECT * FROM old_objects;
                    UPDATE accounts SET (seq, digest) = (SELECT seq, digest FROM old_accounts)");
                cloud.db.write(|tx| db::begin_era(tx)).unwrap();
                Value::Null
            }
            other => panic!("{other}"),
        };
        println!("{answer}");
    }
}

struct Net(SocketAddr);

impl Http for Net {
    fn send(&mut self, r: Request) -> Result<(u16, Vec<u8>), String> {
        let mut stream = TcpStream::connect(self.0).unwrap();
        let Request { method, path, .. } = r;
        let token = r.token.unwrap_or_default();
        let length = r.body.len();
        let head = format!(
            "{method} {path} HTTP/1.0\r\nAuthorization: Bearer {token}\r\n\
             Content-Type: application/json\r\nContent-Length: {length}\r\n\r\n"
        );
        stream.write_all(head.as_bytes()).unwrap();
        stream.write_all(&r.body).unwrap();
        let mut answer = vec![];
        stream.read_to_end(&mut answer).unwrap();
        let end = answer.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let status = std::str::from_utf8(&answer[9..12]).unwrap();
        Ok((status.parse().unwrap(), answer.split_off(end + 4)))
    }
}

fn sign_in(address: SocketAddr) -> (Api<Net>, Key) {
    let mut api = Api::new(Net(address), None);
    let access = api.sign_in("demo", "made-up-password", "Desktop").unwrap();
    api.token = Some(access.token);
    (api, access.key)
}

/// What the desktop app gets from a link.
fn open_link(address: SocketAddr, link: &str) -> Value {
    let link = Address::read(link).unwrap();
    let (mut note, mut pages, mut size) = (Value::Null, 0, 0);
    let take = |piece| {
        match piece {
            Piece::Begin { manifest } => note = manifest,
            Piece::Page { .. } => pages += 1,
            Piece::File { bytes, .. } => size += bytes.len(),
        }
        Ok(())
    };
    open(Net(address), &link, take).unwrap();
    json!({"manifest": note, "pages": pages, "bytes": size})
}

/// What the desktop app makes of pages and items: see `Types` in its `cloud.rs`.
struct Types;

fn as_saved<T: Serialize + DeserializeOwned>(json: &Value) -> Option<Value> {
    let read = T::deserialize(json).ok()?;
    serde_json::from_str(&serde_json::to_string(&read).ok()?).ok()
}

impl Reader for Types {
    fn page(&self, page: &Value) -> Option<Value> {
        as_saved::<Page>(page)
    }
    fn item(&self, item: &Value) -> Option<Value> {
        as_saved::<Item>(item)
    }
}

/// The library of a desktop app, with the code that the app syncs it with.
struct Desktop {
    api: Api<Net>,
    key: Key,
    dir: TempDir,
    /// The connection of the app.
    conn: Connection,
}

impl Desktop {
    fn new(address: SocketAddr) -> Self {
        let (api, key) = sign_in(address);
        let dir = tempfile::tempdir().unwrap();
        let conn = Connection::open(dir.path().join("freeink.db")).unwrap();
        let tables = "CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL,
                 created INTEGER NOT NULL, modified INTEGER NOT NULL, json TEXT NOT NULL,
                 linked_path TEXT);
             CREATE TABLE pages (note_id TEXT NOT NULL, n INTEGER NOT NULL, json TEXT NOT NULL,
                 PRIMARY KEY (note_id, n));
             CREATE TABLE pdfs (note_id TEXT NOT NULL, id TEXT NOT NULL, data BLOB NOT NULL,
                 PRIMARY KEY (note_id, id));";
        conn.execute_batch(tables).unwrap();
        turn_on(&conn, &[]).unwrap();
        Self {
            api,
            key,
            dir,
            conn,
        }
    }

    fn sync(&mut self) {
        self.client(|client| {
            let report = client.sync().unwrap();
            assert!(report.problem.is_none(), "{:?}", report.problem);
        });
    }

    fn client<T>(&mut self, work: impl FnOnce(&mut Client<Notebook, Net>) -> T) -> T {
        let conn = Connection::open(self.dir.path().join("freeink.db")).unwrap();
        let gate = |_, _: Option<&_>| Ok(Box::new(|_| ()) as Release);
        let mut library = Notebook::new(conn, self.key.clone(), Box::new(gate));
        library.other_version = "other version".into();
        let mut client = Client {
            library: &mut library,
            api: &mut self.api,
            reader: &Types,
            key: &self.key,
            program: "1.33.0",
        };
        work(&mut client)
    }

    fn address(&self, link: Uuid) -> Value {
        let server = format!("http://{}", self.api.http.0);
        json!(Address::new(&server, link, &self.key).unwrap().to_string())
    }

    /// For the test, the link of a note has the id of the note.
    fn share(&mut self, title: &str) -> Value {
        self.sync();
        let note = self.find(title).parse().unwrap();
        self.client(|client| client.share(note, note, 7, |_, _| ()))
            .unwrap();
        self.address(note)
    }

    fn end(&mut self, title: &str) -> Value {
        let note = self.find(title).parse().unwrap();
        self.api.end_link(note).unwrap();
        Value::Null
    }

    /// What no program of ours would send: a Word note without its file, a page that is far larger
    /// than it looks, and a note with the same page twice.
    fn bad_links(&mut self) -> Value {
        let page = Uuid::new_v4();
        let long = "a".repeat(17 * 1024 * 1024);
        let empty = json!({"template": "blank", "items": []});
        let notes = [
            (
                json!({"title": "Word", "word": "file", "pages": [page]}),
                &empty,
            ),
            (
                json!({"title": "Bomb", "pages": [page]}),
                &json!({"template": "blank", "items": [], "new": long}),
            ),
            (json!({"title": "Twice", "pages": [page, page]}), &empty),
        ];
        let links = notes.map(|(manifest, doc)| {
            let link = Uuid::new_v4();
            let parts = [(MANIFEST, &manifest), (page, doc)].map(|(part, doc)| {
                let rev = Uuid::new_v4();
                let key = self.key.of_link(link);
                let sealed = Part::new(doc.clone(), Default::default(), 0);
                let sealed = sealed.seal(&key, link, part, rev);
                let body = sealed.iter().map(|bytes| Hash::of(bytes)).collect();
                for bytes in sealed {
                    self.api.put(bytes).unwrap();
                }
                LinkPart {
                    part,
                    rev,
                    body,
                    files: vec![],
                }
            });
            let new = PutLink {
                note: Uuid::new_v4(),
                days: 7,
                parts: parts.into(),
            };
            self.api.put_link(link, &new).unwrap();
            self.address(link)
        });
        json!(links)
    }

    fn find(&self, title: &str) -> String {
        let id = "SELECT id FROM notes WHERE title = ?1";
        self.conn.query_row(id, [title], |r| r.get(0)).unwrap()
    }

    fn titles(&mut self) -> Value {
        self.sync();
        let mut titles = self.conn.prepare("SELECT title FROM notes").unwrap();
        let titles = titles.query_map([], |r| r.get::<_, String>(0)).unwrap();
        titles.map(Result::unwrap).collect()
    }

    /// The pages in the library, and the first one as it is on the server.
    fn read(&mut self, title: &str) -> Value {
        self.sync();
        let note = self.find(title);
        let pages = "SELECT json FROM pages WHERE note_id = ?1 ORDER BY n";
        let mut pages = self.conn.prepare(pages).unwrap();
        let pages = pages.query_map([&note], |r| r.get::<_, String>(0)).unwrap();
        let pages = pages.map(|page| serde_json::from_str(&page.unwrap()).unwrap());
        let pages: Vec<Value> = pages.collect();

        let id: Uuid = note.parse().unwrap();
        let heads = self.api.note(id).unwrap();
        let mut open = |part| {
            let r = heads.iter().find(|r| r.part == part).unwrap();
            let body: Vec<_> = r.body.iter().map(|&h| self.api.get(h).unwrap()).collect();
            Part::open(&body, &self.key.of_note(id), id, part, r.rev).unwrap()
        };
        let first = open(MANIFEST).doc["pages"][0].clone();
        let raw = open(serde_json::from_value(first).unwrap()).doc;
        let folder = "SELECT json_extract(json, '$.folder') FROM notes WHERE id = ?1";
        let folder: Option<String> = self.conn.query_row(folder, [&note], |r| r.get(0)).unwrap();
        json!({"pages": pages, "raw": raw, "folder": folder, "manifest": open(MANIFEST).doc})
    }

    /// Draws a line on the first page and changes the title, as the app does it.
    fn write(&mut self, title: &str, without_first: bool) -> Value {
        self.sync();
        let note = self.find(title);
        if without_first {
            for step in [
                "DELETE FROM pages WHERE note_id = ?1 AND n = 0",
                "UPDATE pages SET n = -n WHERE note_id = ?1",
                "UPDATE pages SET n = -1 - n WHERE note_id = ?1",
            ] {
                self.conn.execute(step, [&note]).unwrap();
            }
        }
        let page = "SELECT json FROM pages WHERE note_id = ?1 AND n = 0";
        let page: String = self.conn.query_row(page, [&note], |r| r.get(0)).unwrap();
        let mut page: Page = serde_json::from_str(&page).unwrap();
        let line = json!({"kind": "stroke", "id": Uuid::new_v4(), "width": 5,
            "points": [{"x": 100, "y": 500, "p": 0.9}, {"x": 560, "y": 500, "p": 0.9}]});
        page.items.push(serde_json::from_value(line).unwrap());
        let page = serde_json::to_string(&page).unwrap();
        let save = "INSERT OR REPLACE INTO pages (note_id, n, json) VALUES (?1, 0, ?2)";
        self.conn.execute(save, params![note, page]).unwrap();
        let title = format!("{title} from the desktop");
        let save = "UPDATE notes SET title = ?2, json = json_set(json, '$.title', ?2),
            modified = modified + 1 WHERE id = ?1";
        self.conn.execute(save, params![note, title]).unwrap();
        Value::Null
    }

    fn delete(&mut self, title: &str) -> Value {
        self.sync();
        let note = self.find(title);
        for delete in [
            "DELETE FROM pages WHERE note_id = ?1",
            "DELETE FROM notes WHERE id = ?1",
        ] {
            self.conn.execute(delete, [&note]).unwrap();
        }
        self.sync();
        Value::Null
    }
}
