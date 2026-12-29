# FreeInk Web design

Stage 4 approved 2026-12-29. Physical pen testing is still deferred by the owner. This is an online companion. Read existing accounts on the same origin. No stored notes, offline mode or service worker. A tab keeps its session while it is open, see [section 5](#5-safety-and-session-design). Sections 1–3 record stage 0 experiments only. The plan below supersedes those recommendations.

Baseline: [FreeInk 1.33.0](https://github.com/freeink-app/freeink/tree/f12df02610b79625c24e05c2497bb7b4f713a19c/freeink-rs/crates) since stage 4, 1.31.0 before, [Cloud 0.8.0](https://github.com/freeink-app/freeink-cloud/tree/d942464829c31c11cec9be4642c05514434208c5), [protocol 1](https://github.com/freeink-app/freeink-cloud/blob/d942464829c31c11cec9be4642c05514434208c5/docs/PROTOCOL.md). No upstream edits or changes to protocol, encryption, merging or note format. All results below are from synthetic data.

## 1. Choose HTML, CSS and TypeScript with two Rust modules

| Option | Evidence | Input, accessibility and cost |
|---|---|---|
| A. Compile the desktop application | The actual app fails to build. Its getrandom 0.2.17 requires a JS backend. BetterOffice separately refuses wasm32. No runnable app, size, latency or memory figure. | eframe's web runner would still need replacements for OS pen hooks, rusqlite, ureq, threads, dialogs, printing and updates. Canvas UI would need a keyboard, screen reader and IME audit. Touch and tablet layout still need work. Largest native integration burden. |
| B. DOM and Rust Wasm | Running login, list, first page and pressure pen. Exact page bytes on all three engines. See timings below. | Browser controls handle focus, selection and composition. Use a real text area over text being edited, wait for compositionend before committing, test Telex/VNI, VoiceOver and NVDA. Canvas still needs a text/structure alternative. Shared pressure, geometry and rasterizer. Two small typed boundaries to maintain. |
| C. DOM, TypeScript ink and Rust sync | Ran a 419-byte compiled pressure-line experiment against B. Less CPU submission time, saves the ink module and its linear memory. Different edges and widths even on one stroke. | Same DOM and touch advantages. Reimplementing corners, smoothing, tilt, cuts, blends, erasures, splines and export parity creates a second evolving engine. The measured speed is for fewer operations. |

No IME, assistive technology or physical touch claims follow from synthetic input. Choose B for fidelity within budget. If the real tablet fails, profile event delivery and presentation before replacing geometry.

### Measured on macOS 27.2.1 arm64

Headless installed Chrome 159.0.8154.113, Playwright Firefox 162.0.1 and WebKit 27.2 (not shipping Safari). Node 22.21.1, Playwright Core 1.66.1, Rust 1.100.1, wasm-bindgen 0.2.131. Release Wasm, loopback, no HTTP compression or cache, fresh browser per engine. Five loads, first / median in ms. Shell is navigation start through load and test dispatch. Login includes worker load, KDF, list and manifest. Open includes downloading the page and ink module through the first canvas write. No user think time or display scanout.

| Engine | Shell | Login to list | Open |
|---|---:|---:|---:|
| Chrome | 27.7 / 8.7 | 130.8 / 124.2 | 10.8 / 4.6 |
| Firefox | 77 / 11 | 203 / 139 | 14 / 13 |
| WebKit | 26 / 6 | 149 / 114 | 12 / 9 |

Link-time optimization reduced the two modules from 4,059,818 to 1,115,920 bytes. Drawing into the public dry surface directly removed an extra 3,446,784-byte pixmap and reduced observed drawing linear memory from 15,073,280 to 11,796,480 bytes in the repeated test. Final ink 705,185 B, sync 410,276 B. All eight assets 1,143,080 B raw or 402,501 B gzip level 9, computed separately. Sync worker linear memory reached 68,485,120 B after sign-in. Worker is terminated on opening the page in this demo. These numbers exclude JS, browser, GPU, caches and process overhead. Each 816 × 1056 RGBA buffer adds 3.29 MiB, four times that at 2×.

### Pen measurements

Same 120 points for both engines, x = 100 + 4i, y = 400 + 36 sin(0.12i), p = 0.5 + 0.4 sin(0.035i), 4.17 ms sample spacing, width 5. Thirty runs, redraw after every four points, elapsed ms p50 / p95 over a whole stroke without waiting for frames. C clears a rectangle and redraws round line segments with the pressure curve. B uses LiveStrokeBuffer, WetDrySurface and putImageData. Compare the red channel on white paper. Separately replay one stroke paced by 30 animation callbacks, four samples each. Below timer resolution is shown as <1.

| Engine | B whole stroke | C whole stroke | Pixels differing B vs C | B update p95 | Frame interval p95 |
|---|---:|---:|---:|---:|---:|
| Chrome | 6.3 / 6.8 | 0.2 / 0.4 | 1,258 | 0.6 | 17.5 |
| Firefox | 7 / 12 | 2 / 3 | 2,125 | 1 | 18 |
| WebKit | 6 / 8 | <1 / 1 | 1,585 | 1 | 18 |

These are dispatch and rendering costs, not pen-to-photon latency. The browser can queue Canvas commands. The stage-0 browser test also injected two 61-event PointerEvent strokes, checked pressure changes pixel width, reloaded and checked unknown fields. The original two-stroke page matched native freeink-render::render_page at all 3,446,784 channel bytes on each engine. This proves one fixture at 1×. Desktop band rendering can round edges differently. Exported PDF, long strokes and low-end devices remain unverified.

| 64 × 64 patch, ms per operation p95 | Chrome | Firefox | WebKit |
|---|---:|---:|---:|
| Canvas 2D, normal / desynchronized requested | .01 / .01 | .1 / .1 | .1 / .1 |
| OffscreenCanvas in worker, including round trip | .11 | .3 | .7 |
| WebGL2 texture upload + flush | .02 | .1 | <.1 |
| WebGPU writeTexture | .03 | no adapter | .1 |

Forty frames of ten serial operations per method on an 816 × 1056 canvas. GPU tests only transfer the patch, excluding shaders, completion and presentation. Offscreen includes a reply that production need not wait for. Chrome and WebKit reported accepting the [desynchronized hint](https://developer.chrome.com/blog/new-in-chrome-75), Firefox ignored it. No method proved earlier physical presentation. Start with opaque Canvas 2D and the hint, update dirty rectangles only, keep PDF and expensive dry preparation in workers. No measured reason to require GPU APIs or shared memory.

## 2. Input and compatibility

Support evidence as of December 28 from [MDN browser-compat-data 8.1.14](https://github.com/mdn/browser-compat-data/tree/v8.1.14/api), [Pointer Events 3](https://www.w3.org/TR/pointerevents3/), [Safari 18.2](https://webkit.org/blog/16301/webkit-features-in-safari-18-2/) and [Firefox platform notes](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Experimental_features). Numbers are first reported API versions, not minimum supported app versions. Probe features in a secure context. A graphics device, OS, policy or driver can disable them.

| Browser and OS | Pressure + tilt | Coalesced / predicted / raw | 2D hint / transfer to Offscreen | GL2 / WebGPU | OPFS sync handle |
|---|---|---|---|---|---|
| Chrome Windows, Mac | 55 | 58 / 77 / 77 | 81 Windows, probe Mac / 69 | 56 / 113 | 102 |
| Edge Windows, Mac | 79 Chromium | 79 / 79 / 79 | 79, probe / 79 | 79 / 113 | 102 |
| Firefox Windows, Mac | 59 | 59 / 89 / 148 | no / 105 | 51 / 141 Windows, 147 Apple silicon, probe | 111 |
| Safari Mac and iPadOS | 13 | 18.2 / 18.2 / no | 15 / 16.4 | 15 / 26 | 15.2, probe async differences |
| Chrome Android | 55 | 58 / 77 / 77 | 75 / 69 | 58 / 121 on supported devices | 109 |
| Firefox Android | 79 | 79 empty / 89 / 148 | no / 105 | 51 / no by default in BCD | 111 |
| Edge Android | Chromium estimate only | probe all three | probe both | probe adapter | probe |
| Chrome, Edge, Firefox on iPad | use WebKit row where WebKit is used | probe, no raw assumption | probe | probe | probe |

Safari has no current Windows or Android target. Firefox 140–147 had partial raw support. Module workers need Chromium 80, Firefox 114 or Safari 15 at least. Test current and previous browser releases on actual devices before promising support. The Windows, Edge, shipping Safari, iPad and Android rows are desk research.

- Capture the active pointer on contact. Convert CSS coordinates through page scale and inverse view transform. Use one ordered stream, pointermove with getCoalescedEvents when nonempty, otherwise the parent. Never count raw and move twice. Only try pointerrawupdate as a replacement after physical tests. Diagnostic counters do not feed ink.
- Keep pressure, tiltX/Y, twist and timestamps. Use desktop speed simulation for mouse and touch. A zero-pressure lift keeps the last pen width. Desktop predicts the wet tip. Browser predictions may be empty and must never enter the saved line. Use at most one predictor.
- Barrel is usually button 2 / buttons bit 2, inverted eraser 5 / bit 32. Observe button changes during moves and hover with no contact. Drivers can map to mouse keys. The demo only reports them. Keep a visible eraser later. Hover is optional.
- Set touch-action none only on the writing surface before contact. Leave outside scrolling and browser zoom intact. Pen takes priority, suppress duplicate mouse and palms for 500 ms. The demo accepts a single contact and finishes received samples on cancel or lost capture. For writing, arbitrate touch-first palms, two-finger pan and zoom before marking, keep interrupted strokes undoable and never silently drop a draft.
- [XP-Pen Deco mini7 V2](https://www.xp-pen.com/product/deco-mini7-v2.html) advertises 16,384 pressure levels and 60° tilt. Browser values depend on driver and app mapping. Follow the stage-0 README on Windows and Mac with the same driver profile, check pen versus mouse, hover, tilt, button masks, pressure range, stray palm dots and scrolling. Compare fast loops against desktop on the same display at 240 fps. Count frames from contact to first pixel and moving tip separation. Repeat while syncing and decoding a PDF. No synthetic test answers this.

## 3. Shared code and boundaries

Pinned Git revisions in Cargo.toml and Cargo.lock, as on desktop. Move pins only after protocol vectors, image and preservation tests. Never vendor a fork. Built each desktop crate separately with cargo build --locked --target wasm32-unknown-unknown in an isolated 1.31.0 clone.

| Component | Finding and smallest action |
|---|---|
| freeink-ink | Builds unchanged. Reuse corner detection, smoothing, widths, ribbons, dashes and cuts, including for PDF annotations. |
| freeink-input | Builds unchanged with native hooks excluded. Map DOM events to PointerEvent and use LiveStrokeBuffer. Desktop canvas/gesture.rs bypasses egui's drag threshold too. |
| freeink-core | Builds unchanged. Rayon in model and runtime can fall back to one thread. Keep expensive jobs off the input path. Deserialize a projection only. validate_page is an import sanitizer that can substitute blank paper and strip IDs. |
| freeink-render | Builds unchanged. In a Node Wasm probe render_page returned 3,446,784 bytes for one and 15 strokes, including the Rayon path at 12+. Instant::now trapped. Use update with no deadline or work in batches timed by JS. The demo uses draw_paper_template, draw_item and wet/dry patches like state/pages.rs. |
| Text | TextEngine found zero faces in Wasm. Load local TTF bytes into the public font_system database before shaping and configure fallback. [Noto Sans](https://github.com/google/fonts/blob/main/ofl/notosans/METADATA.pb) supports Vietnamese, SIL OFL 1.1. Fontsource 6.0.1 Latin + Vietnamese WOFF2 weigh 20,096 B regular and 21,664 B semibold. Those are CSS transfer sizes, not a TTF estimate. Keep the OFL notice and original font name. Check combining marks, missing glyphs, wraps and PDF metrics. |
| PDF | Direct hayro 0.10 rendered a synthetic 612-point one-page PDF to width 612 in Node Wasm. The exploratory full renderer + PDF module was 7.00 MB raw before LTO. guarded could not spawn, even the synchronous PdfPictures path calls it. Use direct hayro in a disposable worker, lazy load, bound pixels and time, keep rotation, crop and PdfPage.parts. Later propose an upstream synchronous render entry if necessary. A Wasm trap kills that worker. |
| Word | freeink-word fails in betteroffice-ooxml-raster 0.7.1 with native-only SVG and reduced raster decoder errors. Show the desktop notice. See section 4. Never show blank placeholder pages or convert and overwrite. |
| freeink-sync | Builds and runs in a dedicated worker with browser randomness enabled. Http is synchronous. The caller supplies transport and the worker, the crate starts neither. Use Api::get and Part::open for verified lazy reads. The existing Cloud browser test also uploads, so this demo has its own read-only harness. |
| freeink-library | rusqlite, bundled SQLite, blobs and triggers specific to freeink.db. Not a drop-in browser library. Reuse the invariants and simulator as an oracle. |

The UI receives labels and display data, never the token or key. Ink knows no HTTP. The worker checks /v1/server before credentials and calls the existing Api. [Synchronous XHR](https://developer.mozilla.org/en-US/docs/Web/API/XMLHttpRequest_API/Synchronous_and_Asynchronous_Requests) blocks that worker. Keep long polling separate from saving, time out a stuck worker from outside. In the demo a fixed fake login unlocks one account. The fixture is inserted before listening. The only permitted POSTs are kdf and sessions. No real credential input, durable cache, edit upload or service worker exists.

## 4. Reader

The UI sends credentials once to a dedicated worker on the same origin. It checks protocol compatibility, authenticates with freeink-sync, collects every batch of revisions and verifies era and final digest before fetching manifests. Titles, folders and page counts form a snapshot until the next login. Search filters titles locally. The worker verifies and decrypts requested pages. Only visible pages and one neighbor on either side need canvases. Zoom ranges from 50% to 400%. Use device pixels up to 3,264 wide and approximately four million pixels per page. Limits include 2,000 pages per note, 100 MiB per ordinary attachment and 16 MP per image. Unsupported content or failed verification gets a warning.

A second worker loads the renderer on first use. It runs desktop paper, ink, image, shape and text rendering and uses hayro directly for rotated PDF backgrounds and inserted bands. A 15 s watchdog can terminate the renderer. Noto Sans Regular supports Vietnamese. Other fonts or weights can change wrapping. Sign-out clears the screen immediately, revokes the current server session and terminates workers. Warn on failure. Lock after 30 minutes idle. Leaving the page clears local state without guaranteeing revocation.

### Stage 1 measurements

One local run per engine using the stage 0 machine and versions. Run the three-engine test described in README. There are 200 notes, 2,190 pages and 200 manifests. Times in ms include Playwright interaction and waiting for the canvas. Scroll measures 90 animation frame intervals at 55 CSS pixels per frame. Seek jumps to page 200.

| Engine | Login to list | First page | Scroll p95 | Seek | PDF |
|---|---:|---:|---:|---:|---:|
| Chrome | 316 | 99 | 17 | 24 | 809 |
| Firefox | 929 | 136 | 18 | 26 | 832 |
| WebKit | 405 | 99 | 18 | 26 | 807 |

First page matched all 3,446,784 native RGBA bytes on each engine. All 12 paper types loaded. Checked landscape text, shape and image regions and visually inspected Vietnamese accents on a simulated tablet. The 50 MiB PDF has padding and a simple rotated graphic with an inserted band. It exercises transfer and positioning, not complex layout. Login fetches each manifest sequentially, so remote latency can dominate.

Cloud Wasm is 453,150 B. Renderer Wasm grew to 7,892,271 B (3,032,921 gzip) with PDF, font and image support. Chrome tablet emulation at 744 × 1000, DPR 2, produced 1,424 pixels across 712 CSS pixels. The first two canvas buffers used 16,222,208 B. Temporary probes of both workers' Wasm memory.buffer.byteLength totaled 84.625 MiB after those pages and 162.875 MiB after opening the PDF. These are allocated capacities at checkpoints, excluding JS, canvas, GPU and browser overhead. Peak process memory remains unmeasured.

### Word decision

After the reader tests, a wasm32-unknown-unknown cargo check with defaults off for betteroffice-docx-edit, layout and raster 0.7.1 still failed. The desktop view needs EngineSession and its painter needs docx-raster. That crate enables SVG and downscale even without PDF. betteroffice-ooxml-raster src/lib.rs lines 9 and 13 reject native-only SVG and reduced raster decoding. docx-raster src/lib.rs independently rejects Wasm and gates its JPEG dependency on native targets. The [0.8.0 painter](https://docs.rs/crate/betteroffice-docx-raster/0.8.0/source/src/lib.rs) and [raster helpers](https://docs.rs/crate/betteroffice-ooxml-raster/0.8.0/source/src/lib.rs) retain guards. Removing diagnostics alone would leave missing functionality.

Keep the desktop notice at zero extra Wasm bytes. No runnable module exists for comparing pagination, text positions or ink alignment. An upstream portable painter would require integration, matching fonts and desktop comparison tests. A private fork would also carry ongoing decoder, threading and upgrade maintenance. Stop here unless separately approved. Do not substitute a viewer with different layout.

## 5. Safety and session design

Before sign-in explain in everyday words that the site operator or delivery provider can change the page to steal a password and read notes. Use only a trusted device. One line under the sign-in button says so, and “Why?” below it opens the reason.

| Threat | Control | Residual risk |
|---|---|---|
| Changed page, stolen host or rollback | Reviewed pinned builds, immutable assets and public hashes for independent verification. Keep signed desktop as the stronger choice. | A hostile origin can replace HTML, script, hashes, policy and worker together or replay valid older content. Backup theft alone exposes ciphertext and metadata. |
| Cloudflare or other TLS terminator | Treat as a code publisher. Use [strict origin TLS](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/), no rewriting, analytics, challenge scripts, cached API or sensitive logs. Self-host directly for a smaller trust boundary. | Provider can see transport metadata, requests, bearer tokens and modify the client even with TLS to origin. No public service was contacted. |
| Script injection | DOM textContent, validated messages and URLs, no inline scripts, third parties, HTML from notes, eval or reports. CSP on page and worker, nosniff and no-referrer. | Same-origin compromised scripts, extensions and the machine can still act as the user. A worker is not a barrier to a hostile page. |
| Hostile note, image, document or PDF | Verify objects and authenticated part identity first. Bound chunks, inflation, dimensions, page counts, CPU and allocation before display. Use disposable isolated decoders, no external references or executable PDF actions. | Malformed input can exhaust memory or trap. Protocol's 512 MiB expansion ceiling is too high for small devices. Require stricter local limits before accepting real accounts. |
| Borrowed computer and stolen session | Since 2026-12-30, on request of the owner, loading the page again does not sign out: `sessionStorage` keeps the token and the account key while the tab is open, and at most 30 minutes after it was last used. Clear the password when the notes are there, on pagehide and 30 minutes after a failed sign-in. Lock after 30 minutes idle or on pagehide, recheck on wake. Never put credentials into URLs or `localStorage`. | Memory cannot be reliably scrubbed in JS. A token can read ciphertext and submit changes until revoked. A browser may write `sessionStorage` to its disk, and a tab that is opened again right after it was closed is still signed in. On a borrowed computer people have to sign out. The session of a closed tab stays on the server until the next sign-in in that browser, or 180 days. |

[CryptPad](https://blog.cryptpad.org/2024/03/14/Most-Secure-CryptPad-Usage/) explicitly requires trust in the instance. [Proton](https://proton.me/blog/cryptographic-architecture-response) acknowledges that the provider can change delivered code. Independent signed installed code can anchor verification. A same-origin integrity check or service worker cannot protect first use or prevent a targeted future update.

Exact CSP for the app and worker, exercised in stage 0. [wasm-unsafe-eval](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src) permits Wasm compilation without enabling general JS eval.

```text
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'
```

## 6. Delivery, updates and ownership

Cloud has no CORS headers and already serves /admin when its password is set. Serve the app at /app/ on the same scheme, host and port as /v1. No cross-origin exception.

| Choice | Administrator and update cost |
|---|---|
| Embed in Cloud | Simple one-image install as with admin, but every frontend fix needs a server rebuild and couples releases. |
| Separate Compose static container | Pin an extra image and proxy route. Independent update, extra process and image lifecycle. |
| Proxy serves a versioned directory (recommended) | Mount a verified static release read-only in the existing TLS proxy. Route /app/ there and leave /v1, /admin and health untouched. No added daemon or paid service. Manual proxy users need the same documented block. |

Future Cloud work is optional Compose mount, proxy example, guide and deployment tests. No desktop, API or database change required. Deploy assets before switching the no-store HTML pointer, serve Wasm with application/wasm, fingerprint scripts and workers, keep previous builds for old tabs and rollbacks. Do not cache authenticated traffic. Check protocol range and advertised capabilities at login and resume. Refuse incompatible writes and prompt for a safe reload. If old assets expire preserve outstanding work and require reopening. Never reload during a stroke.

## 7. Approved stages

The following performance budgets are engineering targets for local synthetic runs. Record device and browser with results. They do not promise internet speeds.

### Stage 1 · Read online

Complete when the section 4 reader works in English and Vietnamese, light and dark, wide and tablet layouts, with the Word fallback if blocked. No edits or registration. Run lint, Linux CI and browser tests. Require all 200 titles, access through page 200, 12 paper types, a matching native ink fixture, correct 50 MiB PDF bands, and no outgoing mutations except authentication and session revocation. Reject an altered digest, warn on unknown data and verify clearing on logout and idle. Target first page under 250 ms after selection, scroll p95 under 33 ms, PDF under 3 s and combined Wasm capacity under 200 MiB at the measured checkpoints.

### Stage 2 · Write online

Record physical pen results when hardware is available. Add pen, highlighter, eraser, undo, redo, new note and new page only. Follow section 2 for input. Permit one writer tab. Send after about one second of rest. Use freeink-sync merging, preserve unknown fields and surface conflicts with copies. Pending edits live only in RAM. On disconnect explain the risk, keep the screen, stop input and warn before closing. Never silently discard drafts on lock, sign-out or failed saves.

Finish after testing pressure, cancellation, undo and redo, a second tab, disconnect during upload, reconnect, concurrent desktop changes and reload after acknowledgement against a disposable server. Require zero silent losses and one writer. Target 0.8–1.5 s from rest to send and p95 frame interval under 33 ms during the section 1 replay while syncing and decoding PDF. Repeat physical pen checks and retain reader tests.

#### Stage 2 implementation and checks

The writer takes an exclusive Web Lock after sign-in. Other tabs or unsupported browsers stay read-only. Separate browser profiles and devices use server conflict checks. Pointer capture and coalesced samples feed LiveStrokeBuffer and WetDrySurface on the UI thread. A fresh stroke uses the current canvas as its dry background. The same Wasm binary runs separately for page and PDF decoding. The worker applies desktop erasure masks to ink, recording reversible changes by page. Undo history resets for a page when remote edits merge.

After one second of rest the network worker reads current note heads. It merges the raw encrypted page's decoded JSON with freeink-sync, preserving unknown fields and object references. Deleted or incompatible pages become single-page recovery notes. New pages and manifests are pushed atomically. Revision IDs survive a lost response until the server acknowledges the same push. Edits during upload queue in RAM. On disconnect keep the page visible and pause writing. On logout or idle with pending changes hide the library and finish saving before revoking the session. Browser shutdown and crashes can still lose unacknowledged work.

Run the README tests against the temporary server. The harness injects two native revisions after login via test-only stdin, one concurrent ink change and one deleted note. Chrome exercises merging, recovery copies, undo, redo, pressure, cancellation, a read-only second tab, lost acknowledgement, offline pause, reconnect, reload and deferred sign-out. It replays 120 points over 30 frames during a delayed push while the second tab opens the 50 MiB PDF. This measures browser scheduling under load, not pen-to-display latency. Firefox and WebKit also exercise mouse writing and acknowledgement in the extended suite.

On the same Mac, Chrome started the push 1,029 ms after lift and reported 17 ms frame p95 during replay. First page after selection was 101 ms in Chrome, 136 ms in Firefox and 100 ms in WebKit. Scroll p95 was 18 ms in all three. Cloud Wasm grew from 453,150 to 744,553 bytes for merge, upload and native erasure logic. Ink grew from 7,892,271 to 7,912,717 bytes for the live pen. The additional UI Wasm instance, canvas readback per stroke and per-edited-page history need memory profiling on real tablets. No physical pen measurement was available.

### Stage 3 · Review before release

See [audit results](AUDIT.md) and the [administrator rehearsal](ADMIN.md). A 401 with pending edits hides the library. The same worker retains the pending revision IDs and accepts a new session only for the original username and matching account key. The local proxy rehearsal pins assets by release ID and switches the entry atomically.

Audit delivery, dependencies, hostile files, session loss and update recovery against sections 5–6. Test current and previous browsers in section 2 on physical computers and tablets, including slow hardware. Check keyboard navigation, screen readers, contrast, zoom and both languages. Repeat both workloads under load with 10 concurrent synthetic sessions for 30 minutes on an isolated loopback server. Record peak process memory, failures and response times. Target scroll p95 under 50 ms on the slowest device, zero lost edits, crashes or unresolved critical safety and accessibility issues. Document browser limits. Finish with a tested administrator guide covering same-origin proxy setup, headers, upgrades and rollback, and a final audit. Publication and deployment need separate approval.

### Stage 4 · Ready for daily use

The scope of stages 1 and 2 stays. The network worker alone reads, merges and sends. The rest is split by job: the list, the pages, saving, and the session.

- **News.** The worker keeps the last `seq`, era and revisions. It asks for changes when a note is opened, when the tab is shown or gets focus, and every minute while it is visible, but only when nothing is unsaved. It never waits for news on the connection, because that would block saving. Pages are named by their UUID, so a page that another device adds, moves or removes cannot redirect an edit. The page on screen changes only between strokes and without unsaved ink. An edit on a page that was removed meanwhile starts from its last revision and becomes a separate note.
- **Failed saves.** The worker names the reason: no connection, busy server, full storage, too large, too old, or refused. The interface says in plain words what to do. **Try again** stays, and **Give up unsaved changes…** lists what would be lost and asks first. It also works while signing out or after the session ended. A restored server is compared like on the desktop: what it no longer has is sent again, never taken as deleted.
- **Copies** are called like the note, with "(other version)" or "(bản khác)", and stay in its folder.
- **Sessions.** `web/session.ts` keeps what a tab needs to go on after loading again, with the page on the screen. No page can tell whether it is closed or loaded again, so closing does not end the session. Each tab holds a Web Lock for its session, and `localStorage` has only the numbers of sessions. The next sign-in ends those that no tab holds.
- **Time limits.** 5 minutes for an object of at most 8 MiB, one minute for everything else. A file of 100 MB is many objects, so it needs 28 KB/s and no single long request.
- **Pen and finger.** After the first contact of a pen, fingers scroll and zoom until the tab is closed, and an unfinished finger stroke is taken off the page. While the pen is near, and for half a second after it, nothing scrolls. Without a pen a finger draws.
- **Ink.** Pen, pencil and highlighter. Eight colors of the desktop and an own one, three widths and a slider with the limits of the desktop, remembered for each tool in memory. Pen, pencil and shapes can be dashed. All 15 shapes come from `Figure` of the desktop: the five old ones are saved as shapes, the others as ink, as there.
- **Looks.** Colors, spacing, icons and words of FreeInk 1.33.0. No fonts or images are added.

Reading the canvas back at the start of a stroke stays. For a page of 1576 × 2040 pixels, as on a tablet with DPR 2, it took 6 ms at the median and 8 ms at p95 in Chrome on the Mac, and 9 and 10 ms with 4× CPU slowdown. The whole start took 11 and 15 ms at the median. Look again if a real tablet needs more than a frame.

`demo/src/elsewhere.rs` plays the other devices and the server in trouble. Its desktop is `freeink-sync` and `freeink-library` as the app uses them, on a library of its own. `tests/elsewhere.test.mjs` covers news, copies, failures and a restored server, `tests/touch.test.mjs` pen, palm, fingers, sessions, time limits and signing out.

No offline support or durable client data. Keep lasso, text and shape tools, page management beyond adding a page, PDF import/export, .freeink files, history and Word editing on desktop. Point users there with one short line where relevant.

### Stage 5 · Notes and pages

Approved 2026-12-29: rename, delete, restore and move notes, choose paper, move and delete pages.

- **On the newest manifest.** A task reads the manifest that the server has now, changes one field or the list of pages, and pushes it back. Titles, ink and fields from elsewhere stay. Several tabs or devices need no other merge, because the server refuses a push that has not seen the last one and the task then begins again.
- **Deleting never takes what nobody saw.** If a page, or any part of a note, has another revision than the one shown here, nothing is deleted and the interface shows the news first. A deleted page goes in the same push as the manifest that no longer names it.
- **Restoring** makes a new note of the last version, as the desktop does, because the mark of a deletion stays forever. Up to 1,000 parts go in one push and the manifest goes last. The revisions stay the same when a lost answer makes the client send them again. If pages are gone from the server, the others come back and the interface says so.
- **Paper** is an edit of a page like a stroke, with undo. Pages of a PDF keep their background, and a page with something below the edge of landscape paper stays upright. The network worker has no fonts, so it estimates the height of text on the large side.
- **Not here:** paper for all pages at once, duplicates, renaming or removing a whole folder, empty folders, dragging and small pictures of pages, and older versions. A restored note stays in the list of deleted ones, as on the desktop.

### Stage 6 · Objects

Approved 2026-12-29: lasso, shapes, text and pictures, with the names of the desktop.

- **Where the work is.** `web/objects.ts` draws the gesture in a layer over the canvas and sends one command. The network worker (`cloud/src/objects.rs`) finds what lies in an area with the hit test of the desktop and changes the page, with undo. The layer stays until the page is drawn again, so nothing blinks.
- **Unknown fields stay.** Moving adds to the numbers in the JSON. Changing a text or the size of a picture sets only those fields.
- **Text.** The editor is a real text area, so Telex, VNI and the keyboards of tablets work. It opens in the tap itself, and shows the text below the finger once the worker has found it. Another tool, note or sign-out keeps what was typed. The network worker has no fonts, so the frame of a selected text is an estimate.
- **Pictures** are drawn anew, up to 4,096 pixels a side and 4 megapixels, so place and camera do not get into the note. From 32 KB on they are files of their own, like on the desktop. The worker keeps up to 64 MB of them, and a line beside one does not fetch it again.
- **Lasso.** Free or square. **Duplicate** puts a copy beside what is selected, and selects it.
- **Not here:** turning, copying to another page, groups, layers, the ruler, a highlighter that follows text, fonts, bold, the size of shapes and texts, and changing colors afterwards.

### Share links

Approved 2026-12-29: open a share link and look at the note, without an account. The proxy sends `/s` to `/app/`, so a click on `/s#<link>.<key>` shows the note. “Open in the app” gives that address back, for FreeInk on the computer.

- **The key stays in the browser.** It is behind the `#`, only the worker uses it, and no request carries it or a token. The page asks for nothing but `/v1/shared`. Closing the note takes the key out of the address.
- **The same reader.** A link becomes a list with one note, so pages, PDFs, zoom and the separate decoder are the ones for one's own notes. Only the pages in sight are fetched. `share::open` of freeink-sync would bring up to 1 GB before the first page shows.
- **From a stranger.** Besides the limits for one's own notes: 16 MB for an unpacked page, checked before it is parsed, no page twice, and at most 200 letters of the title.
- **Another copy.** If an object is gone, the page asks for the link once more. It shows the new copy, or says that the link has ended.
- **Making links.** Approved 2026-12-29, with the words and choices of the desktop. The worker makes the copy of what the server has, 12 parts at a time, once nothing is unsaved. The limits are those for opening. The folder, unknown fields of the manifest, times and files that no page shows stay out. PDFs and pictures are named, not sent again. Closing the window stops it before the link shows anything.
- **Its key is in the window**, too, because somebody has to copy the address. It opens that copy and nothing else. Every device makes the address again from the account key, so nothing is stored.
- **Revisions are new for each copy**, because the function of freeink-sync that makes them from the content is private. So an update sends all pages again.
- **Not here:** keeping a copy in an account, and Word notes. The warning about PDFs and rubbed-out ink always shows, since finding out would need every page.

## Layout

The page gets the room, and it never moves when a tool is chosen.

- **Top bar.** The note, undo and redo, and one menu for language, colors and signing out. Without notes on the screen these few buttons stand in the bar itself, by CSS alone.
- **All notes.** Without an open note, the notes fill the window as cards with the top of their first page. `web/covers.ts` asks for one after the other and only for those in sight, with a renderer of its own. A PDF over 8 MB shows its page once somebody has opened it. With one, they are a list beside it, which can be hidden.
- **Tools.** One row that floats over the pages, with names from 680 px. The colors stand to the left of the page from 960 px, and are behind the button with the current color below that. *View* is no tool: it never draws, and the mouse takes hold of the page.
- **Zoom.** Ctrl and the wheel, two fingers, or the buttons. What is under the pointer stays there, and the old picture is scaled until the new one is drawn. Two fingers also work while one finger draws. The browser does not zoom the pages itself, because it would zoom the tools, too.
- **Whole eraser.** Follows `erase_object` of the desktop: the first contact may miss a little, a swipe takes only what it touches, and locked things stay. While it moves, the worker draws the page without what is struck so far, and one command goes out on lift. On a page with 80 dense lines in Chrome, at twice the pixels, a line was gone 21 ms after contact at the median and 24 ms at p95, with frames of 17 ms. With the UI thread slowed down four times it was 29 and 30 ms. **Part** is the first choice, because it was the only one until now. The button of the pen always takes only a part, as on the desktop.
- **Part eraser.** Ink disappears while the eraser moves. The render worker also draws the page without strokes, and the way of the eraser uncovers that picture. It is made for the pages in sight when the eraser is chosen and with each new picture of a page, or at the first contact of the other end or the button of a pen. Until it is there the points wait. The command is still sent once, on lift. A finger that is cancelled, also by a second finger, erases nothing. On a page of 1632 × 2112 pixels with 80 lines in Chrome on the Mac, the ink was gone 170 to 370 ms after lift before, and now while moving. Frames stay at 16.7 ms at the median and 16.8 ms at p95. The first contact takes 8 to 14 ms instead of 0, because it reads the canvas like the pen.
- **Order.** Last changed comes first, as on the desktop. The time is that of the newest revision of any part. "Last opened" starts anew when the page is loaded, and so do the order, cards or list, and the size, because none of them is stored on the computer.
- **Pictures** can also be pasted or dropped.
- **The app.** For a shared note, the button opens `freeink://<server>/s#<link>.<key>` where there is a mouse, and shows how to paste the link in case nothing happens. FreeInk 1.36.0 and later fill in the link and wait for "Open note". Chrome 159, Edge 156 and Firefox 162 on a Mac pass on everything behind the `#` unchanged, tried with a stand-in for the app. Safari is not tried yet.
- **Help.** A short guide is in the menu and below the cards, with a link to the website.
- **Page bar.** Over the lower right corner, as on the desktop. The page number leads to any page.
- **Keys.** Those of the desktop: V, P, H, E, L, S, T, and undo and redo. Single letters count only where the page and the tools are, so they do not disturb the list or a field.

`tests/layout.test.mjs` checks this from 320 to 1280 px, `tests/move.test.mjs` the zoom and the gestures.
