# FreeInk Web

An online, read-only companion for FreeInk Cloud. The local harness creates a temporary loopback server with synthetic encrypted notes. Use only the disposable account below. Nothing is deployed.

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
| `npm test` | Build and run the browser test in a fresh Chrome profile |
| `npm start` | Build and print a temporary loopback URL. Stop with Ctrl+C |
| `npm run lint` | Check Rust formatting, Clippy and web formatting |

Wait for the printed address while the server seeds 200 notes. Open it on the same machine and sign in as `demo` with `made-up-password`. Filter by School and search for **Bài tập**. Scroll through its 200 pages, change zoom and try the PDF, Word and Unknown entries. Switch language and theme. Sign out before closing the tab to revoke the session. Restart to discard the test database.

For the physical pen check use the stage-0 branch in a separate checkout and follow its README. The reader has no drawing surface for input.

To repeat the extra browser checks, install Playwright's Firefox and WebKit with `PLAYWRIGHT_BROWSERS_PATH="$PWD/.work/browsers" node_modules/.bin/playwright-core install firefox webkit`, then run `PLAYWRIGHT_BROWSERS_PATH="$PWD/.work/browsers" npm test`.

## Dependencies

- The Cargo workspace pins FreeInk desktop 1.31.0 for models, ink and rendering, and the Cloud revision for protocol 1 and the local test server. No patched sources. Cargo.lock pins transitive versions.
- wasm-bindgen 0.2.131 generates typed glue. getrandom 0.4.4 selects browser randomness for the sync dependency. serde_json 1.0.157 and uuid 1.30.0 are the protocol's own data types.
- The rendering worker uses hayro 0.10.0 directly for PDF pages, image and base64 for image validation, and Noto Sans Regular from cosmic-text 0.12.1 for Vietnamese. See the [font license](ink/NotoSans-LICENSE).
- Only the local harness links the AGPL server. Axum 0.8.9 and Tokio 1.55.0 already serve Cloud. tempfile 3.27.0 isolates its database and objects.
- npm has only development dependencies. TypeScript 5.9.3 checks browser code, Prettier 3.6.2 checks formatting and playwright-core 1.66.1 drives installed Chrome. Linux CI uses Playwright Chromium headless shell 161.0.8219.4 (revision 1260). No browser library or CDN ships with the page.

See [design and measurements](docs/DESIGN.md) and [status](docs/PROGRESS.md). Original web sources are [MIT](LICENSE). The linked test server is local only and subject to [FreeInk Cloud's AGPL-3.0-only](https://github.com/freeink-app/freeink-cloud/blob/8ae816e7d8e745444c05f3ff50164545449eda6f/crates/freeink-cloud/Cargo.toml). Do not distribute the harness as an MIT-only server.
