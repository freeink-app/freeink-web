# Stage 3 review · 2026-12-29

**The source is public, the web version is still a private trial.** Local synthetic tests passed on macOS arm64. Approval of a public release remains open. No production service, user notes, installed library, DNS or live proxy were used.

## Measured workload

Run `npm run test:load` with Chrome installed. Ten isolated browser contexts shared one account on a disposable server for 1,802 seconds including verification. Each signed in to 200 notes and repeated a 90-frame scroll, jump to page 200 and a separate mouse edit once a minute. Each opened the padded 50 MiB PDF every fifth round. Contexts started each round three seconds apart. Each wrote its own note. A separate browser test covers competing edits.

| Operation | Median ms | p95 ms |
| --- | ---: | ---: |
| Login through 200 visible titles | 1,516 | 1,583 |
| Open ordinary note to first canvas | 54 | 99 |
| Scroll frame interval | 17 | 18 |
| Open PDF | 811 | 830 |
| Mouse lift to saved indication, including debounce | 1,292 | 1,306 |

Chrome 159.0.8154.113 headless at 1280 × 960. **300 saves, 300 marks found after fresh login**, zero observed HTTP errors, uncaught page errors or tab crashes. The check looks for blue pixels at each expected height. It does not compare every point. Peak summed browser process RSS was 4,730 MiB across ten contexts and the server peaked at 21 MiB during sampling. The five-second samples can miss short spikes and summed RSS can count shared memory more than once. This excludes startup seeding. Loopback and an inexpensive padded PDF do not establish WAN or complex PDF performance.

The 30-minute test preceded the additional upload size guard. The ordinary browser regression suite was repeated after that change. A preliminary run with a shorter viewport was stopped after 60 saves because the final coordinates would have been below the window. The table uses only the complete run.

### After stage 4

One round of the same load with nine tabs, `node tests/load.mjs 1`: 9 saves, 9 marks found after a fresh login, no HTTP errors, page errors or crashes. The 30 minutes were not repeated.

| Operation | Median ms | p95 ms |
| --- | ---: | ---: |
| Login through 200 visible titles | 1,136 | 1,183 |
| Open ordinary note to first canvas | 103 | 122 |
| Scroll frame interval | 17 | 18 |
| Mouse lift to saved indication | 1,296 | 1,303 |

One tab with six rounds of a long note, the PDF and a short note peaked at 1,343 MiB, against 1,326 MiB for the version before stage 4. The cloud module grew from 747,251 to 790,369 bytes. Chrome 159, Firefox 162.0.1 and WebKit 27.2 passed the reader test with FreeInk 1.33.0 and zero different RGBA bytes. Axe-core 4.14.1 found nothing in the three snapshots of the proxy rehearsal. Screenshots in both languages, light and dark, were checked at 1280, 1180, 820 and 390 px. The new dialogs and failure messages were not scanned with axe.

### After stage 5

`tests/manage.test.mjs` passed on Chrome 159, Firefox 162.0.1 and WebKit 27.2. It checks each change with the desktop's own sync and library code, two deletions that another device overtook, a deletion whose answer got lost, and restoring a note with a 50 MiB PDF. Screenshots of the menus and some dialogs were checked in English light at 1280 px and in Vietnamese at 820 px dark and 390 px light. Axe-core 4.14.1 first found rows covered by the button for deleted notes, which was fixed, and then nothing in the list, a page, both menus and four dialogs (new note, folder, delete page, deleted notes), in English light at 1280 px and Vietnamese dark at 320 px. The dialogs for renaming, paper, moving a page and deleting a note were not scanned. Load and memory were not measured again.

## Compatibility and accessibility

- Chrome 159 and Edge 156.0.4314.58 on macOS ran the full synthetic reader and writing tests, including simultaneous tabs, native concurrent revisions, lost acknowledgement, an expired-session response, wrong account rejection, retry, sign-out and reload. Chromium 158.0.8127.18 and 161.0.8219.4 also passed on this Mac with Playwright 1.65 and 1.66.1 respectively.
- Firefox 159.0 and 162.0.1 and Playwright WebKit 27.2 builds 2388 and 2413 exercised the reader and a mouse save. The native ink fixture differed in zero RGBA bytes. These are engine checks. The two WebKit builds do not represent two shipping Safari versions.
- Chrome with 4× CPU slowdown measured 18 ms p95 scrolling in the proxy rehearsal. CPU emulation leaves real GPU, available memory, touch and driver behavior untested.
- The [administrator rehearsal](ADMIN.md) exercised keyboard sign-in, search, opening a note, returning focus, the accessibility tree for Vietnamese text, a 744 px tablet viewport at DPR 2, 320 px reflow and zoom. Axe-core 4.14.1 reported zero violations for the selected WCAG A/AA rules across three snapshots including both themes and languages. See [contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) and [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html). An automated scan cannot certify conformance.
- Native text items without erasures supply canvas fallback text. PDF text, handwriting, shapes and images have no semantic transcript. Do not claim equivalent screen-reader access.

## Safety and recovery

| Area | Evidence and remaining risk |
| --- | --- |
| Delivery | Isolated Apache 2.4.65 served only versioned static assets under /app/ and proxied /v1/ on the same origin. Header and MIME checks passed. A pre-upgrade tab loaded its old workers, a newer tab saved during rollback and reload selected the former build. This rehearsal used a CSS-only version change. A compromised host can still replace code. TLS, external caches and incompatible upgrades remain untested. |
| Credentials | Worker retains keys. At the time of the audit the window had the token of its session to end it when the tab closed, and app storage remained empty. Since then a tab keeps its session, see [DESIGN](DESIGN.md#safety-and-sessions). The request allowlist covers reads, sign-in/out and explicit writes. A simulated HTTP 401 hid the library and preserved drafts in RAM. Renewal checks the original username and account key before reusing the queue. No recovery after process death. [Unload warnings](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event) can be skipped by the browser. |
| Files | Unknown items, invalid PNG bytes, empty strokes and external image references produced warnings without a complete-looking canvas. The reader limits revisions to 100,000, body objects to three per part, expanded attached pictures to 32 MiB per page and decoded image pixels to 16 MP per image and 32 MP combined. It rejects over 20,000 items, 250,000 stroke and mask samples, 4,096 PDF bands or 256 KiB per text item. Rendering has a 15 s watchdog. |
| Memory | Object count bounds compressed input. The shared Part decoder can inflate up to 512 MiB before local page validation. PDF work can allocate before timeout. Synchronous network work can delay saving and the app keeps touched page history in RAM. Strict pre-inflation limits and real low-memory stress remain open. |
| Dependencies | npm audit found zero reported vulnerabilities. cargo-audit 0.23.0 checked 324 locked dependencies against RustSec revision 9cf119a0f. No reported vulnerabilities, three unmaintained warnings via cosmic-text 0.12.1. Review [rustybuzz 0.14.1](https://rustsec.org/advisories/RUSTSEC-2026-0206) and [ttf-parser 0.20.0 and 0.21.1](https://rustsec.org/advisories/RUSTSEC-2026-0192) with the desktop renderer maintainers. No forced transitive updates. |

## Before release

1. Repeat the browser matrix in [DESIGN](DESIGN.md#input-and-compatibility) on current and previous shipping versions, Windows, Android, iPad, Safari and slow hardware. Measure sustained memory and confirm scroll p95 under 50 ms on the slowest device. Test the physical pen, palm rejection, pinch, tilt, buttons and latency. The owner has no drawing tablet available yet.
2. Test both languages with VoiceOver and NVDA, keyboard and system zoom. Resolve inaccessible content and any critical findings. Test low-memory behavior and the decoder limits.
3. Review the outstanding dependency and memory risks, repeat delivery checks with the intended TLS proxy and run Linux CI before merge. No public release is authorized. The [private trial](ADMIN.md) is.
