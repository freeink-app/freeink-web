# Security

## Report a hole

**[Report it privately on GitHub](https://github.com/freeink-app/freeink-web/security/advisories/new).** Please do not write about it in an issue or a pull request before there is a fix.

Say which browser and system you use, what somebody could do with it, and the steps to see it. If a note, picture, PDF or share link is needed, make one for this. Never send your own notes, a password, or a link to a real note.

There is no reward in money.

## Where to try things

Only on the temporary server of `npm start`, see [README](README.md), or on a server that you set up yourself. **Never on FreeInk's public server**: other people's notes are there.

## Which versions get fixes

Only the newest one, which is the `main` branch. Whoever runs a server has to put the new version there.

## What counts

Above all:

- a note, picture, PDF or share link that runs a script in the page
- keys, passwords or the content of notes that get out of the browser unencrypted. That includes the part of a share link behind the `#`
- notes that are lost or overwritten without a warning

A hole in the server belongs in [freeink-cloud](https://github.com/freeink-app/freeink-cloud/security/advisories/new), one in the desktop app in [freeink](https://github.com/freeink-app/freeink/security/advisories/new).

## Known limits

You have to trust the server that sends you this page: whoever controls it can change the page. This and the other limits are in the [design](docs/DESIGN.md#safety-and-sessions) and the [audit](docs/AUDIT.md#safety-and-recovery). A way around a protection that is described there does count.
