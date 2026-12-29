# Working on FreeInk Web

Read [DESIGN](docs/DESIGN.md) and [PROGRESS](docs/PROGRESS.md) first. Stop after the approved stage. Use short Vietnamese with the owner and English for code, commits and documentation.

When the owner says "continue" or "next stage", read docs/DESIGN.md and docs/PROGRESS.md. That approves exactly the next unfinished stage. Complete it, stop and report.

## Keep the product small

The web version is for reading and writing notes where FreeInk is not installed, and for opening share links. It is a companion: it does not have to match the desktop app.

- Start from a real need in the browser, and say whose. That the desktop has a feature is not a reason. If the app does it better, such as printing or Word files, point there.
- First fix or simplify what is there. Then build the smallest version. Prefer a good default to a new setting.
- It must be easy without a manual, also on a small screen and with a finger. Common actions stay close, rare ones stay out of sight. Use the words of the desktop.
- Count the cost for years: browsers, pens and touch, two languages, download size, tests, and every change of the desktop and Cloud. If the cost is larger than the use, say so and suggest something smaller.
- The owner decides what is added or taken away. Suggest ideas of your own instead of building them.

## Code

- Prefer simplicity over cleverness. Reuse FreeInk crates first. Remove obsolete code as you replace it.
- Avoid unnecessary abstractions, wrappers, dependencies and speculative features. Explain significant increases in code, dependencies or complexity.
- Keep modules focused. Separate input and ink, drawing, storage, sync and interface. The UI knows no encryption and drawing knows no network.
- Aim for files under about 600 lines without splitting one job into many tiny files.
- Fix root causes. Every behavior change needs a regression test. Extend existing tests first and delete redundant ones.
- Measure before optimizing. Give before and after numbers. Mark a known shortcut with `shortcut: <the limit>, <when to change it>`.
- Update existing documentation with the code. Keep PROGRESS short until the end of stage 3, then delete it.
- The goal is less unnecessary complexity, not fewer lines of code.

## Boundaries

Use only synthetic data and a server you started on loopback, never port 8080 or the public service. Stop only your processes. Never log names, titles, note contents, tokens, keys or credentials. No tracking or external runtime assets.

Treat the desktop and Cloud repositories as read-only. Inspect released revisions, build only in this workspace. Put proposed upstream patches with reasons and tests under ignored `.work/patches/` for review. Never access the owner's test server, drill, sync worktree, installed app or library. Clean large scratch files you create.

Preserve protocol 1, crypto, merge and format. Keep unknown content and warn when incomplete. Never overwrite unreadable data or silently discard pending work. Keep the pen independent of networking, storage and PDF work.

Ask first for upstream changes, a new stage, publication, deployment, another repository, domains, DNS, infrastructure or spending. Work in small commits on a branch. Run `npm run lint && npm test` before each commit. Linux CI must pass before merge. Never force push.
