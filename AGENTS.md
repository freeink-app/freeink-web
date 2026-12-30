# Working on FreeInk Web

Read [DESIGN](docs/DESIGN.md) first. Stop after the approved stage. Use short Vietnamese with the owner and English for code, commits and documentation.

When the owner says "continue" or "next stage", read docs/DESIGN.md. That approves exactly the next unfinished stage. Complete it, stop and report.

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
- Update existing documentation with the code.
- The goal is less unnecessary complexity, not fewer lines of code.

## Clean up from time to time

After a few releases, or when the owner asks, look over the whole repository. Do it as its own work, never inside a feature or a fix.

- **Look first.** List what costs time or causes bugs, worst first, with the file and the reason. No finding is a good result, too. Small safe ones can be fixed at once, the owner decides about larger ones.
- **Remove before you rearrange:** dead code, second copies, options and dependencies that nothing needs, and `shortcut:` comments whose limit is reached. Search the whole repository for uses first, also tests, scripts, workflows and names in text.
- **Simplify** where the code is harder than its job. Split a file only if it does two jobs.
- **Move code between modules or change the architecture** only for a problem that exists now, such as two places that must always change together. Taste, age and length alone are no reasons.
- **Nothing changes for the user.** Notes, protocol, share links and older tabs keep working. If no test covers what you touch, write one first. Measure before and after when it touches the pen, scrolling, opening, saving or the download size.
- One kind of change in each commit, and the documents with it. Say what became simpler. If nothing did, leave it as it was.

## Boundaries

Use only synthetic data and a server you started on loopback, never port 8080 or the public service. Stop only your processes. Never log names, titles, note contents, tokens, keys or credentials. No tracking or external runtime assets.

Treat the desktop and Cloud repositories as read-only. Inspect released revisions, build only in this workspace. Put proposed upstream patches with reasons and tests under ignored `.work/patches/` for review. Never access the owner's test server, drill, sync worktree, installed app or library. Clean large scratch files you create.

Preserve protocol 1, crypto, merge and format. Keep unknown content and warn when incomplete. Never overwrite unreadable data or silently discard pending work. Keep the pen independent of networking, storage and PDF work.

Ask first for upstream changes, a new stage, publication, deployment, another repository, domains, DNS, infrastructure or spending. Work in small commits on a branch. Run `npm run lint && npm test` before each commit. Linux CI must pass before merge. Never force push.

**A Mac for releases.** No job here needs macOS, so do not add one only to use the Mac of the owner. If a release ever needs one, tell the owner first and copy the way of FreeInk desktop (`.github/huys-mac.sh` and "A Mac of our own" in `docs/GITHUB-RELEASES.md` there): start it just before the release, for one job, as the user `freeink-build`, and check afterwards that the runner and the variable `RELEASE_MAC` are gone and the folder of the job in `/private/tmp` is deleted. Never for pull requests, never left running, and nobody approves a pull request of a stranger meanwhile.
