# FreeInk Web

Stage 0 is a local pen test. A real FreeInk Cloud server starts with a disposable account and one encrypted note. The browser can sign in and read. Ink you add **disappears on reload**. There is no connection to an existing library and no field for real credentials.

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

Open the printed address on this Mac. Click **Sign in to the demo**, then **Bài tập**. Move the pen without touching, draw lightly then firmly, tilt it and press the side button. Check the pointer type, pressure range, tilt, buttons and event counts. A mouse or constant pressure can mean the driver exposes no pen data. Try a quick curve, a dot and a stroke out of bounds. Scroll outside the paper. Restart the server if repeated sign-ins hit its limit.

To repeat the extra browser checks, install Playwright's Firefox and WebKit with `PLAYWRIGHT_BROWSERS_PATH="$PWD/.work/browsers" node_modules/.bin/playwright-core install firefox webkit`, then run `PLAYWRIGHT_BROWSERS_PATH="$PWD/.work/browsers" npm test`.

## Dependencies

- The Cargo workspace pins FreeInk desktop 1.31.0 for models, input, ink and rendering, and the Cloud revision for protocol 1 and the local test server. No patched sources. Cargo.lock pins transitive versions.
- wasm-bindgen 0.2.131 generates typed glue. getrandom 0.4.4 selects browser randomness for the sync dependency. serde_json 1.0.157 and uuid 1.30.0 are the protocol's own data types.
- Only the local harness links the AGPL server. Axum 0.8.9 and Tokio 1.55.0 already serve Cloud. tempfile 3.27.0 isolates its database and objects.
- npm has only development dependencies. TypeScript 5.9.3 checks browser code, Prettier 3.6.2 checks formatting and playwright-core 1.66.1 drives installed Chrome. Linux CI uses Playwright Chromium headless shell 161.0.8219.4 (revision 1260). No browser library or CDN ships with the page.

See [design and measurements](docs/DESIGN.md) and [status](docs/PROGRESS.md). Original web sources are [MIT](LICENSE). The linked test server is local only and subject to [FreeInk Cloud's AGPL-3.0-only](https://github.com/freeink-app/freeink-cloud/blob/8ae816e7d8e745444c05f3ff50164545449eda6f/crates/freeink-cloud/Cargo.toml). Do not distribute the harness as an MIT-only server.
