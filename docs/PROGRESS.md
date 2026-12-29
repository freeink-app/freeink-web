# Private trial · 2026-12-29

Stages 2 to 5 are merged into `main`, see [stage 5](DESIGN.md#stage-5--notes-and-pages). The web uses the crates of FreeInk Cloud 0.7.1.

The owner approved a private trial for a few invited people. Ready for it:

- The sign-in page and the library say that this is a trial version and that the app is the safer choice.
- [One archive](ADMIN.md#make-the-archive) for the server, the same for the same commit.
- Tests delete a page on one side while the other writes, both ways round, with the library code of the desktop.

Not deployed from here: the server is prepared separately. The web [opens share links](DESIGN.md#share-links), but does not make, list or end them yet. No physical pen, tablet, screen reader or real HTTPS proxy was tried: see [what is left](AUDIT.md#before-release).
