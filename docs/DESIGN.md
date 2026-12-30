# FreeInk Web design

An online companion to the desktop app: read and write notes of an existing account where FreeInk is not installed, and open share links. It is served from the address of the Cloud server. No stored notes, offline mode or service worker.

This page says how it works now, and why. Stages 1 to 6 are done and no further stage is planned. The owner approved a private trial for a few invited people. [Before release](AUDIT.md#before-release) lists what is not tested, above all a physical pen. Older measurements and experiments are in the git history of this file.

Baseline: [FreeInk 1.39.0](https://github.com/freeink-app/freeink/tree/e881d9fa9f9366f401e7185e28bf6380f8b6848b/freeink-rs/crates), [Cloud 0.8.0](https://github.com/freeink-app/freeink-cloud/tree/d942464829c31c11cec9be4642c05514434208c5), [protocol 1](https://github.com/freeink-app/freeink-cloud/blob/d942464829c31c11cec9be4642c05514434208c5/docs/PROTOCOL.md). No changes to protocol, encryption, merging or note format. All measurements are from synthetic data.

## Parts

HTML, CSS and TypeScript without a framework, and two Rust modules built from the crates of FreeInk.

- **Why not the desktop app in Wasm.** It does not build for the browser, and its canvas interface would need a keyboard, screen reader and input method of its own. Browser controls bring them, also Telex and VNI.
- **Why not ink in TypeScript.** It took less time per stroke in a test, but drew other edges and widths. It would be a second ink engine to keep equal to the first.
- **Network worker** (`cloud`). Signs in, reads, decrypts, merges and sends. It alone has the account key while it works, and it never draws. Its requests are synchronous, so a stuck worker is timed out from outside.
- **Render worker** (`ink`). Draws paper, ink, pictures, shapes and text with the code of the desktop, and PDF pages with hayro. It starts on first use and is ended after 15 s without an answer. A crash there loses no edit.
- **Window.** The same `ink` module draws the stroke under the pen, on a plain Canvas 2D. The desynchronized hint of the first experiment is not used. Try it if a real pen lags. WebGL, WebGPU and a canvas in a worker showed no gain that would justify them.

The revisions of FreeInk and Cloud are pinned in the root `Cargo.toml`. Move them only after the tests for protocol, images and unknown fields pass. For a release of Cloud, `update-cloud.yml` opens the pull request within a day. Click "Approve workflows to run" there, and it merges itself when they passed; FreeInk is moved by hand. Never vendor a fork.

**Text** uses Noto Sans Regular for everything, so lines can wrap differently from other fonts. **Word notes** show a line that points to the desktop app: betteroffice 0.8.0 still refuses Wasm, and a viewer with another layout would put the ink in the wrong place.

## Input and compatibility

| Browser | Pressure and tilt | Coalesced events |
|---|---|---|
| Chrome, Edge on Windows and Mac | yes | yes |
| Firefox on Windows and Mac | yes | yes |
| Safari on Mac and iPad | yes | from 18.2 |
| Chrome on Android | yes | yes |
| Firefox on Android | yes | always empty |

From [MDN browser-compat-data 8.1.14](https://github.com/mdn/browser-compat-data/tree/v8.1.14/api), not from devices. Module workers need Chromium 80, Firefox 114 or Safari 15.

- **One ordered stream.** `pointermove` with its coalesced events when there are any, otherwise the event itself. Never count a point twice. Predicted points never enter the saved line.
- **Close to the pen.** As on the desktop, the ink runs up to 8 ms ahead of a moving pen, not through corners, and takes that back when the pen rests for 20 ms. The code that draws it is compiled for speed, the rest for size. In Chrome on the Mac, a frame of a long stroke on a full page at twice the pixels took 4.8 ms at the median and 7.1 ms at p95, with 4× CPU slowdown 10.5 and 23 ms. Before it was 6.0 and 8.9, and 13.2 and 32 ms.
- **Width.** Pressure and tilt go to the crates of the desktop. Mouse and touch use its simulation of speed. A lift with zero pressure keeps the last width.
- **Pen buttons.** The side button is usually `buttons` bit 2, the other end bit 32. Drivers can map them to mouse keys, so the eraser is always visible, too.
- **Pen and finger.** After the first contact of a pen, fingers scroll and zoom until the tab is closed, and an unfinished finger stroke is taken off the page. While the pen is near, and for half a second after it, nothing scrolls. Without a pen a finger draws.
- **Reading the canvas back** at the start of a stroke is needed for the dry background. For a page of 1576 × 2040 pixels it took 6 ms at the median and 8 ms at p95 in Chrome on the Mac, and 9 and 10 ms with 4× CPU slowdown. Look again if a real tablet needs more than a frame.

## Reading

Signing in checks the protocol, reads all revisions, verifies the digest of the server and fetches the manifests. Pages are fetched, verified and decrypted when they are in sight, with one neighbor on either side.

Limits: 2,000 pages in a note, 100 MiB for a file, 16 megapixels for a picture, about four million pixels for a drawn page, zoom from 50% to 400%. Content that is unknown or fails the check gets a warning, never a blank page.

Budgets on a local server: first page under 250 ms after selection, scroll p95 under 33 ms, PDF under 3 s, both modules together under 200 MiB of memory.

## Writing and saving

- **One writer.** A tab takes a Web Lock after sign-in. Other tabs stay read-only. Other browsers and devices are covered by the conflict check of the server.
- **Saving.** After one second of rest the worker reads the current revisions, merges with freeink-sync and sends. Unknown fields stay. A page that was deleted or does not fit becomes a separate note. Revision numbers stay the same when an answer is lost, so nothing is sent twice.
- **Unsaved work is only in memory.** Without a connection the page stays on the screen and writing pauses. Signing out, the idle lock and an ended session hide the library and finish saving first. A new sign-in continues only with the same user and account key. A browser that is killed can still lose it.
- **News.** The worker asks for changes when a note is opened, when the tab is shown or gets focus, and every minute while it is visible, but only when nothing is unsaved. It never waits for news on the connection, because that would block saving. Pages are named by their UUID, so a page that another device adds, moves or removes cannot redirect an edit. The page on screen changes only between strokes and without unsaved ink.
- **Failed saves.** The worker names the reason: no connection, busy server, full storage, too large, too old, or refused. The interface says in plain words what to do. **Try again** stays, and **Give up unsaved changes…** lists what would be lost and asks first. A restored server is compared like on the desktop: what it no longer has is sent again, never taken as deleted.
- **Copies** are called like the note, with "(other version)" or "(bản khác)", and stay in its folder.
- **Time limits.** 5 minutes for an object of at most 8 MiB, one minute for everything else. A file of 100 MB is many objects, so it needs 28 KB/s and no single long request.
- **Undo** belongs to a page and starts anew when changes from elsewhere were merged into it.

`demo/src/elsewhere.rs` plays the other devices and the server in trouble. Its desktop is `freeink-sync` and `freeink-library` as the app uses them, on a library of its own.

## Notes and pages

- **On the newest manifest.** A task reads the manifest that the server has now, changes one field or the list of pages, and pushes it back. Several tabs or devices need no other merge, because the server refuses a push that has not seen the last one and the task then begins again.
- **Deleting never takes what nobody saw.** If a page, or any part of a note, has another revision than the one shown here, nothing is deleted and the interface shows the news first. A deleted page goes in the same push as the manifest that no longer names it.
- **Restoring** makes a new note of the last version, as the desktop does, because the mark of a deletion stays forever. Up to 1,000 parts go in one push and the manifest goes last. If pages are gone from the server, the others come back and the interface says so. The note stays in the list of deleted ones, as on the desktop.
- **Paper** is an edit of a page like a stroke, with undo. Pages of a PDF keep their background, and a page with something below the edge of landscape paper stays upright. The network worker has no fonts, so it estimates the height of text on the large side.
- **Not here:** paper for all pages at once, renaming or removing a whole folder, empty folders, dragging and small pictures of pages, older versions, PDF import and export, .freeink files.

## Tools and objects

- **Ink.** Pen, pencil and highlighter. Eight colors of the desktop and an own one, three widths and a slider with the limits of the desktop, remembered for each tool in memory. Pen, pencil and shapes can be dashed. All 15 shapes come from `Figure` of the desktop: the five old ones are saved as shapes, the others as ink, as there.
- **Where the work is.** `web/objects.ts` draws the gesture in a layer over the canvas and sends one command. The network worker (`cloud/src/objects.rs`) finds what lies in an area with the hit test of the desktop and changes the page, with undo. The layer stays until the page is drawn again, so nothing blinks.
- **Unknown fields stay.** Moving adds to the numbers in the JSON. Changing a text or the size of a picture sets only those fields.
- **Text.** The editor is a real text area, so Telex, VNI and the keyboards of tablets work. It opens in the tap itself, and shows the text below the finger once the worker has found it. Another tool, note or sign-out keeps what was typed. The frame of a selected text is an estimate.
- **Pictures** are drawn anew, up to 4,096 pixels a side and 4 megapixels, so place and camera do not get into the note. From 32 KB on they are files of their own, like on the desktop. The worker keeps up to 64 MB of them, and a line beside one does not fetch it again. They can also be pasted or dropped.
- **Lasso.** Free or square. **Duplicate** puts a copy beside what is selected, and selects it.
- **Whole eraser.** Follows `erase_object` of the desktop: the first contact may miss a little, a swipe takes only what it touches, and locked things stay. While it moves, the worker draws the page without what is struck so far, and one command goes out on lift. On a page with 80 dense lines in Chrome, at twice the pixels, a line was gone 21 ms after contact at the median and 24 ms at p95. With the UI thread slowed down four times it was 29 and 30 ms.
- **Part eraser.** The render worker also draws the page without strokes, and the way of the eraser uncovers that picture. It is made for the pages in sight when the eraser is chosen and with each new picture of a page, or at the first contact of the other end or the button of a pen. Until it is there the points wait. The command is sent once, on lift. A finger that is cancelled, also by a second finger, erases nothing. **Part** is the first choice, and the button of the pen always takes only a part, as on the desktop.
- **Not here:** turning, copying to another page, groups, layers, the ruler, a highlighter that follows text, fonts, bold, the size of shapes and texts, and changing colors afterwards.

## Share links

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
- **Order.** Last changed comes first, as on the desktop. The time is that of the newest revision of any part. "Last opened" starts anew when the page is loaded, and so do the order, cards or list, and the size, because none of them is stored on the computer.
- **The app.** For a shared note, the button opens `freeink://<server>/s#<link>.<key>` where there is a mouse, and shows how to paste the link in case nothing happens. FreeInk 1.36.0 and later fill in the link and wait for "Open note". Chrome 159, Edge 156 and Firefox 162 on a Mac pass on everything behind the `#` unchanged, tried with a stand-in for the app. Safari is not tried yet.
- **Help.** A short guide is in the menu and below the cards, with a link to the website.
- **Page bar.** Over the lower right corner, as on the desktop. The page number leads to any page.
- **Keys.** Those of the desktop: V, P, H, E, L, S, T, and undo and redo. Single letters count only where the page and the tools are, so they do not disturb the list or a field.

`tests/layout.test.mjs` checks this from 320 to 1280 px, `tests/move.test.mjs` the zoom and the gestures.

## Safety and sessions

A line under the sign-in button says that whoever runs the site can change the page and so steal a password. “Why?” opens the reason. The desktop app stays the stronger choice, because its code does not come from the server at every visit. Its downloads are [not signed yet](https://github.com/freeink-app/freeink/blob/main/docs/CODE-SIGNING.md).

| Threat | Control | What remains |
|---|---|---|
| Changed page, stolen host or rollback | Reviewed pinned builds, fingerprinted assets and hashes for independent verification. | A hostile origin can replace page, hashes, policy and worker together. A service worker or a check from the same origin cannot prevent that. A stolen backup alone shows ciphertext and metadata. |
| Cloudflare or another end of TLS | Treat it as somebody who publishes code. Use [strict origin TLS](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/), no rewriting, analytics, challenge scripts, cached API or sensitive logs. | It sees metadata and session tokens, and can change the page. |
| Script injection | `textContent`, validated messages and URLs, no inline or foreign scripts, no HTML from notes, no eval. The policy below for page and worker, nosniff and no-referrer. | Extensions and the computer itself can act as the user. |
| Hostile note, picture or PDF | Objects and the identity of their parts are verified first. Limits for size, dimensions and page counts before display. A separate decoder, no external references or PDF actions. | Bad input can use up memory or stop the decoder. |
| Borrowed computer, stolen session | The password is cleared once the notes are there, on leaving the page and 30 minutes after a failed sign-in. Locked after 30 minutes without use, checked again on wake. Nothing secret in URLs of one's own notes or in `localStorage`. | JS cannot reliably wipe memory. A token works until it is revoked. On a borrowed computer people have to sign out. |

**Loading the page again does not sign out**, on request of the owner. `sessionStorage` keeps the token, the account key and the page on the screen while the tab is open, and at most 30 minutes after it was last used. A browser may write that to its disk, and a tab that is opened again right after it was closed is still signed in.

No page can tell whether it is closed or loaded again, so closing does not end the session. Each tab holds a Web Lock for its session, and `localStorage` has only the numbers of sessions. The next sign-in ends those that no tab holds. Until then, or for 180 days, the session of a closed tab stays on the server. See `web/session.ts`.

```text
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'
```

## Delivery

Cloud sends no CORS headers, so the page has to have the scheme, host and port of `/v1`. The proxy in front of Cloud serves a versioned directory at `/app/` and leaves `/v1`, `/admin` and health alone. Built into Cloud, every fix of the page would need a new server. A container of its own would be one more thing to run.

The files of a release are in place before the entry page points to them, and the ones before stay for open tabs and for going back. The page checks the protocol on sign-in and refuses to write if it does not fit. See the [administrator guide](ADMIN.md).
