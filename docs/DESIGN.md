# FreeInk Web design

Stage 0, 2026-12-28–29. **Proceed to reading after approval.** The desktop ink engine fits the browser budget on this Mac. Require real pen tests before committing to writing. A browser cannot guarantee recovery of an unsent edit after its only copy is cleared. If that guarantee is absolute, ship a reader and leave durable editing to installed clients.

Baseline: [FreeInk 1.31.0](https://github.com/freeink-app/freeink/tree/67a3044bf93413326fb077a6f7d9b8405738fafd/freeink-rs/crates), [Cloud 0.6.0 plus no-store](https://github.com/freeink-app/freeink-cloud/tree/8ae816e7d8e745444c05f3ff50164545449eda6f), [protocol 1](https://github.com/freeink-app/freeink-cloud/blob/8ae816e7d8e745444c05f3ff50164545449eda6f/docs/PROTOCOL.md). No upstream edits or changes to protocol, encryption, merging or note format. All results below are from synthetic data.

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

These are dispatch and rendering costs, not pen-to-photon latency. The browser can queue Canvas commands. The permanent browser test also injects two 61-event PointerEvent strokes, checks pressure changes pixel width, reloads and checks unknown fields. The original two-stroke page matched native freeink-render::render_page at all 3,446,784 channel bytes on each engine. This proves one fixture at 1×. Desktop band rendering can round edges differently. Exported PDF, long strokes and low-end devices remain unverified.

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
- [XP-Pen Deco mini7 V2](https://www.xp-pen.com/product/deco-mini7-v2.html) advertises 16,384 pressure levels and 60° tilt. Browser values depend on driver and app mapping. Follow the README on Windows and Mac with the same driver profile, check pen versus mouse, hover, tilt, button masks, pressure range, stray palm dots and scrolling. Compare fast loops against desktop on the same display at 240 fps. Count frames from contact to first pixel and moving tip separation. Repeat while syncing and decoding a PDF. No synthetic test answers this.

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
| Word | freeink-word fails in betteroffice-ooxml-raster 0.7.1 with native-only SVG and reduced raster decoder errors. Preserve the original encrypted file, support both protocol file forms, offer explicit download to a trusted device. Never show blank placeholder pages or convert and overwrite. |
| freeink-sync | Builds and runs in a dedicated worker with browser randomness enabled. Http is synchronous. The caller supplies transport and the worker, the crate starts neither. Use Api::get and Part::open for verified lazy reads. The existing Cloud browser test also uploads, so this demo has its own read-only harness. |
| freeink-library | rusqlite, bundled SQLite, blobs and triggers specific to freeink.db. Not a drop-in browser library. Reuse the invariants and simulator as an oracle. |

The UI receives labels and display data, never the token or key. Ink knows no HTTP. The worker checks /v1/server before credentials and calls the existing Api. [Synchronous XHR](https://developer.mozilla.org/en-US/docs/Web/API/XMLHttpRequest_API/Synchronous_and_Asynchronous_Requests) blocks that worker. Keep long polling separate from saving, time out a stuck worker from outside. In the demo a fixed fake login unlocks one account. The fixture is inserted before listening. The only permitted POSTs are kdf and sessions. No real credential input, durable cache, edit upload or service worker exists.

## 4. Storage and the path of a stroke

**Choose IndexedDB for transactional state. Add OPFS for large immutable encrypted file chunks when available.** Store the same chunks in IndexedDB otherwise. Avoid two authoritative stores. OPFS without a transaction layer is fast but insufficient for recording a push and its common version atomically.

Worker benchmark, fresh persistent browser profile per engine, five passes, median write / read ms. One batch of 200 synthetic 4 KiB note records, then ten 5 MiB chunks standing in for a 50 MiB PDF. Reused random bytes, same keys on overwrite, verify byte counts. IndexedDB uses strict transactions, OPFS uses a single pre-opened sync handle with offsets and one flush, SQLite Wasm 3.55.0-build1 uses the SAH pool, synchronous FULL, one transaction of parameterized blob replacements. Includes API copies, warm reads, excludes setup, KDF, rendering, PDF parsing and network.

| Engine | IndexedDB 200 | OPFS 200 | SQLite 200 | IndexedDB 50 MiB | OPFS 50 MiB | SQLite 50 MiB |
|---|---:|---:|---:|---:|---:|---:|
| Chrome | 6.8 / 1.2 | 1.0 / 0.1 | 7.9 / 1.5 | 34 / 13.2 | 5.1 / 2.5 | 134.2 / 16.3 |
| Firefox | 6 / 3 | 7 / 2 | 31 / 2 | 108 / 102 | 5 / 3 | 921 / 84 |
| WebKit | 5 / 4 | 1 / <1 | 5 / 2 | 122 / 13 | 5 / 3 | 88 / 15 |

A separate Chrome ephemeral context gave 50 MiB writes of 34.5, 31.4 and 3,284.5 ms respectively. Private storage behavior varies. No claim about private Safari. IndexedDB and OPFS require zero extra download. SQLite added 909,466 B Wasm plus a 674,353 B JS module before compression and auxiliary files.

| Store | Crash and tabs |
|---|---|
| IndexedDB | Commit related records together. Wait for transaction complete, request [strict durability](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/durability), treat it as a hint. Concurrent writes serialize, stale application state still needs version checks. |
| Plain OPFS | A [worker flush](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemSyncAccessHandle/flush) is not a multi-file commit. Use unique immutable chunks, verify length and hash, flush and close before indexing. Sweep unreferenced chunks only under the writer lock. A missing chunk triggers refetch or a visible recovery error. |
| [SQLite on OPFS](https://sqlite.org/wasm/doc/trunk/persistence.md) | Journaled transactions, VFS and browser durability still matter. SAH pool reserves handles, unsuitable for uncoordinated tabs. Standard OPFS VFS needs extra isolation headers and handles busy errors. Useful if the schema later needs SQL. |

Two tabs in each engine each performed 50 read-modify-write transactions on a shared page and sequence. Deliberately aborting the next transaction left both at 100. A second [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) was unavailable until the first tab closed, then succeeded. This tests abort and lock release, not power loss.

[Browser quotas](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) are shared within an origin and vary with disk, mode and policy. Chromium allows roughly 60% of disk per origin. Firefox best effort is the smaller of 10% or 10 GiB per site group, persistent up to 50% capped at 8 TiB. [Safari 17+](https://webkit.org/blog/14403/updates-to-storage-policy/) allows up to 60% per browser origin, 80% overall, less in embedded views. These are ceilings. All can evict best-effort data under pressure or on user request. [WebKit ITP](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/) also describes seven days of Safari use without interaction, not seven calendar days. Private contexts may deny storage or clear it on exit. Never infer safe persistence from a successful write.

### Planned writing contract, only after approval

1. On shared machines use memory only, reading by default. On a trusted device request persistence and test a strict write/read/delete, quota estimate and writer lock. Cache encrypted manifests and newest revision metadata including tombstones. Fetch visible pages plus bounded neighbors and referenced file chunks. Pin dirty data, common versions, pending requests and explicitly kept notes. Evict only clean refetchable objects. Never put titles in keys.
2. List via changes from zero through more, validate digest and era, fetch manifests. Remember page revision references independently of presence. Offline show cached pages and mark missing pages as requiring a connection. Never interpret absence as deletion. Without an unlocked worker there is no offline unlock in v1. If an offline reload cannot start, require reconnection and sign-in before resuming.
3. Pointer samples go to the wet layer immediately. Redraw once per frame, finalize rounded points on lift, commit to dry and pass the real samples with stable IDs to a separate persistence worker. For long strokes checkpoint confirmed points periodically. No predicted points in storage. Keep an explicit unsaved indicator from contact through the durable transaction. Queue local changes before sync. Apply remote changes between strokes and outside text composition, remap pages by ID and carry history as desktop does.
4. Partition by account key identity and origin. Obtain one writer lock per account, other tabs read-only, notify via BroadcastChannel and re-read versions on takeover. Reject stale generation or schema in each transaction. No lock support means read-only. Encrypt private records using existing sealed parts and unique revision IDs. A revision ID belongs to exactly one payload. Never persist plaintext, password, token or account key.
5. Library is synchronous and has no absent-but-known page state. IndexedDB is asynchronous. Do not block the page on a promise or claim Client::sync supports partial notes. First implement a read index with Api. For writing, stage a complete affected note and common state in a bounded worker snapshot. Reuse freeink-sync merging, Common::with_unknown and protocol APIs, with asynchronous transaction barriers around every externally visible step. Keep the global cursor independent of a hydrated note. If safe reuse needs a sparse client or resumable steps, request upstream review before stage 2. Never run a full pull against a sparse Library. Leave oversized or incomplete notes read-only.
6. Atomically record local revision, base and work queue. Seal and persist the exact pending push and referenced bytes before any upload. Ask missing, send objects then push pages before manifest before deletions with era and seen. Retry the same revision IDs after ambiguous failure. Reconcile acknowledgement with newer local edits by generation. Advance position last after durable application of the entire batch. While visible use wait up to server max_wait when available, refresh on foreground and after pushes. Aim for desktop cadence of 1 s idle or 10 s continuous.
7. Preserve raw JSON plus the projection understood then. Never serialize a typed Page over the original. Retain unknown fields, ordering, missing IDs per protocol, unknown items and file references. Show supported content with a warning. Unsupported formats, unknown paper, incomplete dependencies or invalid content block edits. Stage 0 only reads, and never round-trips the typed projection.

| Failure | Response and truth shown to the user |
|---|---|
| Close, crash, suspend | Save continuously. On hidden request a checkpoint, warn on navigation while dirty, never depend on unload. Reopen the journal after sign-in. Samples since the last commit may be lost. Distinguish “Saving”, “On this device only” and “Sent” after server acknowledgement. Only the other device can confirm receipt. |
| Quota, denied persistence, full disk, aborted write | Keep the last committed state and visible draft. Pause editing, reclaim only clean cache, retry or offer a verified independent export. Never indicate saved. Private or failed capability checks default to reading. |
| Eviction, cleared storage, lost device | Refetch server state. Always warn before offline writing that clearing site data can erase unsent work. If all evidence vanished, even detecting the loss is impossible. Require a second copy or limit use to reading if unacceptable. |
| Disconnect, timeout, 429, 5xx, proxy | Keep queue, show offline, back off with jitter, resume interrupted chunks. On missing_objects re-upload requested objects. On server quota retain work and continue other notes. On 401 lock and reauthenticate, on 426 preserve data and request update. |
| Conflict, restore, damaged part | On 409 conflict pull and merge against the common version. Preserve losing content as a history copy with notice, handle PDF layout changes as extra pages. On ahead, era or digest mismatch rescan and ask revisions/unknown. Without a base never delete either side. Refetch superseded references, isolate corrupt data, never replace with blank. |

## 5. Safety and session design

Before sign-in explain in everyday words that the site operator or delivery provider can change the page to steal a password and read notes. Use only a trusted device. This is already visible in the demo.

| Threat | Control | Residual risk |
|---|---|---|
| Changed page, stolen host or rollback | Reviewed pinned builds, immutable assets and public hashes for independent verification. Keep signed desktop as the stronger choice. | A hostile origin can replace HTML, script, hashes, policy and worker together or replay valid older content. Backup theft alone exposes ciphertext and metadata. |
| Cloudflare or other TLS terminator | Treat as a code publisher. Use [strict origin TLS](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/), no rewriting, analytics, challenge scripts, cached API or sensitive logs. Self-host directly for a smaller trust boundary. | Provider can see transport metadata, requests, bearer tokens and modify the client even with TLS to origin. No public service was contacted. |
| Script injection | DOM textContent, validated messages and URLs, no inline scripts, third parties, HTML from notes, eval or reports. CSP on page and worker, nosniff and no-referrer. | Same-origin compromised scripts, extensions and the machine can still act as the user. A worker is not a barrier to a hostile page. |
| Hostile note, image, document or PDF | Verify objects and authenticated part identity first. Bound chunks, inflation, dimensions, page counts, CPU and allocation before display. Use disposable offline decoders, no external references or executable PDF actions. | Malformed input can exhaust memory or trap. Protocol's 512 MiB expansion ceiling is too high for small devices. Require stricter local limits before accepting real accounts. |
| Borrowed computer and stolen session | No remember-me. Token and account key live in worker memory only. Clear password input immediately. Lock after 5 minutes idle or on pagehide, recheck on wake. On bfcache restore demand sign-in. Never put credentials into URLs or persistent stores. | Memory cannot be reliably scrubbed in JS. A token can read ciphertext and submit changes until revoked. Closing a tab is not server revocation. |

Planned explicit sign-out checks pending edits first. Require confirmed sync or independently saved recovery before deleting the last copy. Revoke the current session via account lookup and DELETE, terminate workers, clear DOM, canvas, object URLs, caches and this account's local records. Notify other tabs and wait for deletion completion. On failure lock locally, preserve any sole encrypted draft, say what remains and how to revoke from another device. Server expiry is 180 days of inactivity. No offline revocation guarantee. Demo sessions die with the disposable server.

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

Future Cloud work is optional Compose mount, proxy example, guide and deployment tests. No desktop, API or database change for stage 0. Deploy assets before switching the no-store HTML pointer, serve Wasm with application/wasm, fingerprint scripts and workers, keep previous builds for old tabs and rollbacks. Do not cache authenticated traffic. Check protocol range and advertised capabilities at login and resume. Stage schema changes additively, close stale IndexedDB connections on versionchange, refuse incompatible writes and prompt for a safe reload. If old assets expire preserve outstanding work and require reopening. Never reload during a stroke.

No service worker now. For offline startup later, scope to /app/ only, cache a complete versioned static bundle, bypass API and admin, wait for old clients to close rather than forcing [skipWaiting](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/skipWaiting). Offline shell availability does not unlock credentials.

Keep freeink-web separate and MIT like desktop and sync. A desktop folder ties frontend work to an automatic release path. A Cloud folder couples browser builds to server operations and makes licensing less clear. Keep AGPL server code out of web bundles. The local combined harness links the [AGPL server](https://github.com/freeink-app/freeink-cloud/blob/8ae816e7d8e745444c05f3ff50164545449eda6f/crates/freeink-cloud/Cargo.toml) and is never a distribution artifact. Review corresponding source and license notices before any release.

## 7. Scope, budgets and decision gates

| Desktop feature | Web plan | Why |
|---|---|---|
| Sign in and out, folders, search, page navigation, zoom, EN/VI, light/dark | First, stage 1 | Find work and read every supported page on desktop and tablet. |
| PDF background with rotation and inserted space, existing ink, images, shapes and text | First, stage 1 | Homework must line up with the original. Warn on missing fonts and partial pages. |
| Pen, highlighter, erasers, undo/redo, new notes/pages, sync | First, stage 2 after durability gate | Mark up an assignment and resume on desktop. |
| Lasso, text, shapes, paper, page management, PDF import/export and .freeink interchange | First, stage 3 | Arrange and hand in homework. Compare exported geometry and links with desktop. |
| History, deleted notes, conflict copies, bounded offline work | First, stage 3 | Recover as another note. Offline editing only under the approved safety contract. |
| Word | First, preserve and offer original download only. Later reconsider preview and editing. | Native-only dependency, no safe partial rewrite or false blank page. |
| Pencil, advanced rulers, smart highlighting, make room, thumbnails, tabs, rich clipboard, print dialog, linked file workflow, account administration | Later | Secondary to pen and PDF, some require browser-specific permissions or layout parity. |
| Native updater, global shortcuts, driver hooks, OS associations, Store migration and desktop database backups | Never in the web client | Browser or desktop owns these functions. |

Sharing, simultaneous collaboration, email accounts and store phone apps remain outside this plan. Stable IDs and protocol boundaries leave room for separate future designs.

Proposed release gates, measured on each reference tablet and computer, not promises from this Mac:

- 120 samples/s for 60 s while saving and opening a PDF. Input work p95 ≤2 ms per frame, p99 ≤4 ms. No >50 ms main-thread stall. Film p95 pen-to-ink ≤33 ms at 60 Hz and ≤20 ms at 120 Hz, no more than one frame behind native.
- Cold shell ≤1 s at 10 Mbit/s and 80 ms RTT, first ink path ≤600 KiB gzip excluding lazy fonts and PDF. Login to first ten titles ≤3 s on a reference laptop, page open p95 ≤500 ms for a 130 KiB compressed page, ≤100 ms cached. Test 200 notes separately and show titles progressively.
- Worker linear memory ≤80 MiB for ordinary sign-in, drawing ≤32 MiB for one 1× page. Measure total incremental browser memory with a 50 MiB PDF, target ≤256 MiB using bounded tiles and eviction. No claim yet on actual peak.
- Local durable acknowledgement p95 ≤100 ms after lift. Second online device receives a normal change within 3 s p95. No silent loss, unreported partial display or duplicate retry in fault tests.

Stage 1 is read-only and served with Cloud after approval. Stage 2 requires an explicit storage decision, real pen gate, tests against the real desktop library, interrupted requests, randomized conflicts, two tabs, quota, clears and crashes. Stage 3 adds the remaining first-version rows. Stage 4 requires security and dependency review, accessibility, slow hardware, real browser matrix, load, update/rollback exercises, user and admin guides, then an audit with findings reported before fixes. Wait between stages.

| Owner decision | Recommendation and cost | Hard to change later |
|---|---|---|
| Continue and select the stack | B and a reader first. Maintain Rust and TypeScript toolchains. | Renderer parity fixtures, input interface and UI model. |
| What writing may promise | Require trusted storage, honest pending states and second copies for irreplaceable work. Shared machines read by default. Otherwise stay read-only. | Once edits exist, cache migration and recovery become data contracts. |
| Hosting and trust | Same-origin proxy, disclose code delivery risk, no persistent key. More sign-ins and an admin mount. | Origin controls stored data, worker scope and user trust. |
| Scope and license | Separate MIT client, Word download only. Maintain separate pins and releases. | Relicensing contributions and promising editable Word fidelity are costly. |
