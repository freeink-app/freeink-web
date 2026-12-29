# Administrator rehearsal

Private evaluation only. Use the disposable loopback service. Do not expose the test harness or use real credentials. [Review open gates](AUDIT.md) before planning a release.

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

## Stage static files locally

Run these commands in a clean, reviewed checkout. Use an empty, private directory outside every document root. Only its public subdirectory belongs behind the alias.

```sh
npm run build
root="$PWD/.work/rehearsal"
id=$(node scripts/release.mjs "$root")
test -f "$root/$id.html" && test -d "$root/public/$id"
```

The builder uses an explicit asset list and a SHA-256 directory name. It rejects changed bytes at an existing asset path. Check the identifier against an independently reviewed build. A digest delivered by the same server cannot authenticate the publisher. Keep the font notice with the assets. Never serve the enclosing directory, source tree, API keys, temporary server or data files.

## Same-origin routing

[apache.conf](apache.conf) is an include for a dedicated virtual host. Define `FreeInkWeb` as the absolute public directory path. Keep it read-only to the web process. Use the trailing slash in `/app/`. In the rehearsal the upstream rule is equivalent to the following, where CloudOrigin ends in a slash.

```apache
ProxyRequests Off
ProxyPass "/v1/" "${CloudOrigin}v1/" timeout=60
ProxyPassReverse "/v1/" "${CloudOrigin}v1/"
```

Keep existing Cloud routes for administration, health and, since Cloud 0.7.0, share links (`/s` and below). What stands behind the `#` of a share link is the key of the copy: never put it into a request, a log or a redirect. Exclude /app/ before any catch-all proxy rule. Preserve authorization headers and API no-store responses. Disable request, query, header and body logging for private traffic. Do not cache authenticated responses, rewrite scripts, inject analytics or enable CORS. Consult Apache's [routing rules](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html) and [header handling](https://httpd.apache.org/docs/2.4/mod/mod_headers.html).

Before any separately approved use outside loopback, require trusted HTTPS, verify the certificate and proxy trust boundary, and repeat the tests on the intended infrastructure. The rehearsal uses HTTP on loopback and does not test TLS. A server or intermediary controlling code delivery can read credentials and notes.

## Switch or roll back in the rehearsal

Keep the previous release ID. Validate configuration and ensure the complete new directory exists before changing the entry. Stage the pointer outside the public directory on the same filesystem, then atomically replace it.

```sh
cp "$root/$id.html" "$root/next" && mv "$root/next" "$root/public/index.html"
```

To roll back, set `id` to the previous reviewed ID and repeat the switch. Keep both asset directories while tabs are still open. Never force a refresh. Wait for **Saved** before users sign out and reopen. A rollback changes new page loads only. It cannot undo server writes or recover drafts from a closed browser.

Smoke-check the selected entry, no-store policy, Wasm MIME, worker URLs under the same release ID and successful sign-out. If writing pauses, leave the tab open, restore connectivity, retry and sign back into the original account when prompted. If a session cannot be revoked, end it from a trusted client. If delivery is suspect, stop new access and investigate the host before trusting another build.
