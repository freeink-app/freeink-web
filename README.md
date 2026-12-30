# FreeInk Web

An online reading and handwriting companion for FreeInk Cloud. The local harness creates a temporary loopback server with synthetic encrypted notes. Use only the disposable account below. A private trial is being [prepared](docs/ADMIN.md). Nothing is deployed from here.

## Run on macOS or Linux

Use Node 22.21.1 (npm 10.9.4), Rust 1.100.1 via rustup, a native compiler and Google Chrome. One-time setup from the repository root:

```sh
rustup toolchain install 1.100.1 --profile minimal --component rustfmt,clippy --target wasm32-unknown-unknown
rustup override set 1.100.1
cargo install wasm-bindgen-cli --version 0.2.131 --locked --root .work/tools
npm ci --ignore-scripts
```

| Command | Result |
| --- | --- |
| `npm run build` | Build the native fixture server and both Wasm modules, then compile TypeScript into dist |
| `npm test` | Build and run the browser tests in fresh Chrome profiles, each file with a server of its own |
| `npm start` | Build and print a temporary loopback URL. Stop with Ctrl+C |
| `npm run test:load` | Run ten disposable Chrome sessions for 30 minutes and verify all marks after login. `node tests/load.mjs 1` takes one minute with nine |
| `npm run test:proxy` | Rehearse a local Apache upgrade and rollback with keyboard and throttled CPU checks |
| `sh scripts/archive.sh` | Pack a clean commit for a server into one archive and print its SHA-256 |
| `npm run lint` | Check Rust formatting, Clippy and web formatting |

Wait for the printed address while the server seeds 200 notes. Open it on the same machine and sign in as `demo` with `made-up-password`. Filter by School and search for **Bài tập**. Scroll through its 200 pages, change zoom and try the PDF, Word and Unknown entries. Switch language and theme. Loading the page again keeps you signed in. A closed tab, 30 minutes without use, or signing out ends that. Restart to discard the test database.

Choose **New note**, enter a title, pick one of 12 papers, then select a tool. Its colors, widths and kinds are beside the page, or open with a second tap on the tool in a narrower window. Use a mouse, pen or finger. Once a pen has touched the page, fingers only scroll and zoom. Without a pen, select **View** to go back to scrolling. **Part** rubs out only ink, **Whole** takes lines, shapes, texts and pictures as a whole. Undo and redo apply to the last page you edited in the open note. **Add page** takes the paper of the last page. Changes from other devices appear when you open a note, come back to the tab, or within a minute.

**•••** beside the title renames, moves or deletes the note, also a Word note. **•••** beside the page number changes the paper of that page, moves it or deletes it. Undo brings the old paper back, but not a deleted page. **Deleted notes** below the list restores a note as a new one while the server still has it.

Wait for **Saved** before leaving. One signed-in tab can write per origin and browser profile. Close other writing tabs and sign in again to take over. A failed save pauses input and says why. Without a connection FreeInk tries again by itself. **Give up unsaved changes…** lists what would be lost and asks first. Unsent work lives only in memory. Closing or killing the tab can lose it. The local server discards everything at shutdown.

For physical pen diagnostics use the stage-0 branch in a separate checkout. Repeat the same tests here, checking pressure, fast curves, palm rejection, side button, eraser and input lag.

To repeat the extra browser checks, install Playwright's Firefox and WebKit with `PLAYWRIGHT_BROWSERS_PATH="$PWD/.work/browsers" node_modules/.bin/playwright-core install firefox webkit`, then run `PLAYWRIGHT_BROWSERS_PATH="$PWD/.work/browsers" npm test`.

Use `EDGE=1 npm test` with installed Microsoft Edge instead of Chrome. See the [audit](docs/AUDIT.md) for measured results and remaining release gates, and the [administrator guide](docs/ADMIN.md) for Apache requirements and optional accessibility checks.

## Dependencies

- The Cargo workspace pins FreeInk desktop 1.33.0 for models, input, ink and rendering, and the Cloud revision for protocol 1 and the local test server. No patched sources. Cargo.lock pins transitive versions.
- wasm-bindgen 0.2.131 generates typed glue. getrandom 0.4.4 selects browser randomness for the sync dependency. serde_json 1.0.157 and uuid 1.30.0 are the protocol's own data types.
- The rendering worker uses hayro 0.10.0 directly for PDF pages, image and base64 for image validation, and Noto Sans Regular from cosmic-text 0.12.1 for Vietnamese. See the [font license](ink/NotoSans-LICENSE).
- Only the local harness links the AGPL server. Axum 0.8.9 and Tokio 1.55.0 already serve Cloud. tempfile 3.27.0 isolates its database and objects.
- npm has only development dependencies. TypeScript checks browser code, Prettier checks formatting and playwright-core drives installed Chrome. Linux CI uses Playwright's own Chromium headless shell. No browser library or CDN ships with the page.

Found a problem or want to help? See [contributing](CONTRIBUTING.md). Report security holes [privately](SECURITY.md).

See the [design](docs/DESIGN.md). Original web sources are [MIT](LICENSE). The linked test server is local only and subject to [FreeInk Cloud's AGPL-3.0-only](https://github.com/freeink-app/freeink-cloud/blob/d942464829c31c11cec9be4642c05514434208c5/crates/freeink-cloud/Cargo.toml). Do not distribute the harness as an MIT-only server.
