import assert from "node:assert/strict";
import { menu } from "./start.mjs";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  cpSync,
  appendFileSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright-core";

const modules = execFileSync("apxs", ["-q", "LIBEXECDIR"], {
  encoding: "utf8",
}).trim();
const root = mkdtempSync(resolve(".work/proxy-"));
let proxy, server, browser;
try {
  mkdirSync(root + "/empty");
  cpSync("dist", root + "/dist", { recursive: true });
  const release = () =>
    execFileSync(process.execPath, [resolve("scripts/release.mjs"), root], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  // The files of an archive, which this build has to equal.
  const archive = process.env.ARCHIVE;
  if (archive) {
    mkdirSync(root + "/public");
    execFileSync("tar", ["-xzf", resolve(archive), "-C", root + "/public"]);
  }
  const first = release();
  if (archive) {
    const files = readdirSync(root + "/public").sort();
    assert.deepEqual(files, [first, "index.html"].sort());
    assert.deepEqual(
      readFileSync(root + "/public/index.html"),
      readFileSync(root + "/" + first + ".html"),
    );
    console.log("Archive", first);
  }
  assert.equal(release(), first);
  appendFileSync(root + "/dist/style.css", "\n/* Test release */\n");
  const second = release();
  assert.notEqual(first, second);
  function activate(id) {
    cpSync(root + "/" + id + ".html", root + "/next");
    renameSync(root + "/next", root + "/public/index.html");
  }
  activate(first);
  const slot = createServer();
  slot.listen(0, "127.0.0.1");
  await once(slot, "listening");
  const port = slot.address().port;
  slot.close();
  assert.notEqual(port, 8080);
  const base = "http://127.0.0.1:" + port;
  const url = base + "/app/";
  server = spawn("target/debug/web-demo", {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const backend = String((await once(server.stdout, "data"))[0]).trim();
  assert.match(backend, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const mods =
    "mpm_event unixd authz_core alias headers mime dir proxy proxy_http"
      .split(" ")
      .map(
        (m) => "LoadModule " + m + '_module "' + modules + "/mod_" + m + '.so"',
      )
      .join("\n");
  const config = root + "/httpd.conf";
  writeFileSync(
    config,
    `ServerRoot "${root}"
ServerName 127.0.0.1
Listen 127.0.0.1:${port}
PidFile "${root}/pid"
ErrorLog /dev/null
${mods}
TypesConfig /dev/null
DocumentRoot "${root}/empty"
<Directory />
 Require all denied
</Directory>
Define FreeInkWeb "${root}/public"
Include "${resolve("docs/apache.conf")}"
ProxyRequests Off
ProxyPass "/v1/" "${backend}v1/" timeout=60
ProxyPassReverse "/v1/" "${backend}v1/"
`,
  );
  execFileSync("httpd", ["-t", "-f", config]);
  proxy = spawn("httpd", ["-X", "-f", config], { stdio: "inherit" });
  for (let i = 0; i < 50; i++) {
    if (
      await fetch(url).then(
        () => true,
        () => false,
      )
    )
      break;
    await wait(100);
  }
  const check = async (path) => {
    const r = await fetch(base + path);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-security-policy"), /worker-src 'self'/);
    assert.equal(
      r.headers.get("cache-control"),
      path === "/app/" ? "no-store" : "public, max-age=31536000, immutable",
    );
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    return r;
  };
  for (const file of [
    "worker.js",
    "render.js",
    "ink_bg.wasm",
    "cloud_bg.wasm",
  ]) {
    const r = await check("/app/" + first + "/" + file);
    if (file.endsWith("wasm"))
      assert.equal(r.headers.get("content-type"), "application/wasm");
    await r.arrayBuffer();
  }
  assert.equal(
    (await fetch(base + "/v1/server")).headers.get("cache-control"),
    "no-store",
  );
  for (const path of ["/", "/nothing.js"]) {
    const r = await fetch(base + "/app/" + first + path);
    assert.equal(r.ok, false);
    assert.equal(r.headers.get("cache-control"), "no-store");
  }
  browser = await chromium.launch({ channel: "chrome" });
  const p = await browser.newPage({
    viewport: { width: 744, height: 1000 },
    deviceScaleFactor: 2,
  });
  if (process.env.AXE) await p.addInitScript({ path: process.env.AXE });
  let errors = 0;
  p.on("pageerror", () => errors++);
  p.on("request", (r) => {
    if (!r.url().startsWith(base + "/")) errors++;
  });
  async function audit() {
    if (!process.env.AXE) return;
    const issues = await p.evaluate(async () => {
      const result = await window.axe.run({
        runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      });
      return result.violations.map((v) => [
        v.id,
        v.impact,
        v.nodes.length,
        v.nodes[0].target,
      ]);
    });
    console.log("Accessibility", JSON.stringify(issues));
    errors += issues.length;
  }
  const secret = "#" + "0".repeat(32) + "." + "A".repeat(43);
  await p.goto(base + "/s" + secret);
  await p.waitForSelector("#link-state[data-t=linkEnded]");
  assert.equal(p.url(), url + secret);
  await audit();
  await p.click("#visit-enter");
  await p.waitForSelector("#login .trial >> text=Trial version");
  await audit();
  await p.fill("#user", "demo");
  await p.keyboard.press("Tab");
  await p.keyboard.type("made-up-password");
  await p.keyboard.press("Enter");
  await p.waitForSelector("#search:focus");
  await p.keyboard.type("bài");
  // Folders, order, direction, cards, list, size, and then the notes.
  for (let i = 0; i < 7; i++) await p.keyboard.press("Tab");
  await p.waitForSelector("nav button:focus");
  activate(second);
  assert.ok((await (await check("/app/")).text()).includes(second));
  await p.keyboard.press("Enter");
  await p.waitForSelector("#scroll:focus");
  await p.waitForSelector("article:nth-child(2) canvas");
  assert.ok(
    (await p.locator("article:nth-child(2)").ariaSnapshot()).includes(
      "Tiếng Việt",
    ),
  );
  assert.ok(
    await p
      .locator("article canvas")
      .first()
      .evaluate((c) => c.width === c.clientWidth * 2),
  );
  await audit();
  await menu(p, "#theme");
  await menu(p, "#language");
  await p.setViewportSize({ width: 320, height: 650 });
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await p.click("#more");
  await p.waitForSelector("article canvas");
  await audit();
  await p.click("#back");
  await p.waitForSelector("nav button:focus");
  await menu(p, "#logout");
  await p.waitForSelector("#login");
  await p.setViewportSize({ width: 1200, height: 800 });
  await p.reload();
  assert.ok(
    await p
      .locator("script")
      .getAttribute("src")
      .then((s) => s.includes(second)),
  );
  await p.fill("#user", "demo");
  await p.fill("#password", "made-up-password");
  await p.click("#enter");
  await p.waitForSelector("#create:enabled");
  await p.locator("nav button").filter({ hasText: "Bài tập" }).click();
  await p.waitForSelector("article canvas");
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const frames = await p.evaluate(async () => {
    const f = [];
    let last = performance.now();
    for (let i = 0; i < 90; i++) {
      await new Promise(requestAnimationFrame);
      document.querySelector("#scroll").scrollTop += 55;
      const now = performance.now();
      f.push(now - last);
      last = now;
    }
    return f.sort((a, b) => a - b)[85];
  });
  console.log("Chrome 4x CPU slowdown scroll p95 ms", Math.round(frames));
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await p.locator("nav button").filter({ hasText: "Note 010" }).click();
  await p.waitForSelector("article canvas");
  await p.click("#pen");
  await p.waitForSelector("#pen[aria-pressed=true]");
  const box = await p.locator("article").first().boundingBox();
  await p.mouse.move(box.x + 100, box.y + 350);
  await p.mouse.down();
  await p.mouse.move(box.x + 260, box.y + 350, { steps: 12 });
  await p.mouse.up();
  await p.waitForSelector("#message[data-t=waiting]");
  activate(first);
  await p.waitForSelector("#message[data-t=saved]");
  await menu(p, "#logout");
  await p.waitForSelector("#login");
  await p.reload();
  assert.ok(
    await p
      .locator("script")
      .getAttribute("src")
      .then((s) => s.includes(first)),
  );
  assert.equal(errors, 0);
  console.log("Proxy, keyboard, upgrade and rollback passed");
} finally {
  await browser?.close();
  if (proxy && proxy.exitCode === null) {
    proxy.kill("SIGTERM");
    await once(proxy, "exit");
  }
  server?.kill("SIGINT");
  rmSync(root, { recursive: true, force: true });
}
