# Administrator guide

The owner approved a private trial on 2026-12-29, under `/app/` on the address of their own FreeInk Cloud, for the owner and a few invited people. It is no public launch, and no website links to it. Whoever runs the server puts the [archive](#make-the-archive) there. This repository deploys nothing. Never expose the test harness. Use only made-up accounts with it. [Open gates](AUDIT.md#before-release) stay open for a public release.

## Reproduce the test

Use the [pinned setup](../README.md). The rehearsal also needs Apache HTTP Server 2.4 with `httpd`, `apxs` and loadable modules for event MPM, unixd, authz_core, alias, headers, mime, dir, proxy and proxy_http. Run as an ordinary user.

```sh
npm run test:proxy
```

The test starts an isolated Apache process and temporary Cloud on random loopback ports. It checks header and MIME types, signs in through the proxy, switches releases before an old tab opens a page, then rolls back while a stroke awaits acknowledgement. It verifies the save and entry selected on reload. It removes its temporary directory. It never reloads the system service.

For an optional accessibility scan, install axe-core 4.14.1 under the ignored test directory and repeat.

```sh
npm install --prefix .work/access --ignore-scripts --no-audit --no-fund axe-core@4.14.1
AXE=.work/access/node_modules/axe-core/axe.min.js npm run test:proxy
```

## Make the archive

Run this in a clean checkout of the commit to publish, after the [setup](../README.md). It refuses local changes.

```sh
sh scripts/archive.sh
ARCHIVE=.work/freeink-web-<id>.tar.gz npm run test:proxy
```

The first command builds, packs `.work/freeink-web-<id>.tar.gz` and prints its SHA-256. The second runs the rehearsal with the files of the archive, and fails if they differ from its own build. The archive holds `index.html` and one folder, named after the hash of its files, with the notice of the font in it (`NotoSans-LICENSE`). The same commit gives the same files in every folder of a computer, and the modules hold no paths of the builder. Another operating system may give other bytes: compare builds from the same kind of computer.

To install it, check the SHA-256 against the one that the owner has, and unpack into an empty folder outside every document root. Move the folder with the hash into the public directory first and `index.html` last, as [below](#switch-or-roll-back).

The builder uses an explicit asset list and a SHA-256 directory name. It rejects changed bytes at an existing asset path. Check the identifier against an independently reviewed build. A digest delivered by the same server cannot authenticate the publisher. Keep the font notice with the assets. Never serve the enclosing directory, source tree, API keys, temporary server or data files.

## Same-origin routing

[apache.conf](apache.conf) is an include for a dedicated virtual host. Define `FreeInkWeb` as the absolute public directory path. Keep it read-only to the web process. Use the trailing slash in `/app/`. In the rehearsal the upstream rule is equivalent to the following, where CloudOrigin ends in a slash.

```apache
ProxyRequests Off
ProxyPass "/v1/" "${CloudOrigin}v1/" timeout=60
ProxyPassReverse "/v1/" "${CloudOrigin}v1/"
```

Keep existing Cloud routes for administration, health and, since Cloud 0.7.0, share links. Send `/s`, and only that path, to `/app/` if this release is there: the browser keeps what is behind the `#`, and the note opens at once. What stands behind the `#` of a share link is the key of the copy: never put it into a request, a log or a redirect. Exclude /app/ before any catch-all proxy rule. Preserve authorization headers and API no-store responses. Disable request, query, header and body logging for private traffic. Do not cache authenticated responses, rewrite scripts, inject analytics or enable CORS. Consult Apache's [routing rules](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html) and [header handling](https://httpd.apache.org/docs/2.4/mod/mod_headers.html).

Before the first real account signs in, require trusted HTTPS, verify the certificate and proxy trust boundary, and repeat the tests on the intended infrastructure. The rehearsal uses HTTP on loopback and does not test TLS. A server or intermediary controlling code delivery can read credentials and notes.

## Switch or roll back

Keep the `index.html` of the release before. Check the configuration and that the complete new folder is there before changing the entry. Put the new entry on the same filesystem but outside the public directory, then replace the old one in one step. Here `$unpacked` is the unpacked archive.

```sh
cp -R "$unpacked/$id" "$public/$id"
cp "$unpacked/index.html" "$public.next" && mv "$public.next" "$public/index.html"
```

To roll back, repeat the last line with the entry of the release before. Keep both folders while tabs are still open. Never force a refresh. Wait for **Saved** before users sign out and reopen. A rollback changes new page loads only. It cannot undo server writes or recover drafts from a closed browser.

Smoke-check the selected entry, no-store policy, Wasm MIME, worker URLs under the same release ID and successful sign-out. If writing pauses, leave the tab open, restore connectivity, retry and sign back into the original account when prompted. If a session cannot be revoked, end it from a trusted client. If delivery is suspect, stop new access and investigate the host before trusting another build.
