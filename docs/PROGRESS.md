# Stage 0

- Done: reviewed protocol and desktop 1.31.0, tested Wasm, three storage paths and pen rendering. The loopback demo signs in, reads one page and draws only in memory.
- Chrome, Firefox and Playwright WebKit on macOS matched the desktop fixture. TypeScript alone drew different pixels. OPFS won large-file throughput. Browser-only edits cannot survive site data removal.
- Next: owner review of the design, a real tablet test and CI on a private pull request. No stage 1 work without approval.
