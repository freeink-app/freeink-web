import { chromium } from "playwright-core";
import { menu } from "./start.mjs";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

const rounds = Number(process.argv[2] ?? 30);
assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 30);
// The server allows 10 sign-ins in a few minutes, and the last check needs one more.
const tabs = rounds < 10 ? 9 : 10;
const server = spawn("target/debug/web-demo", {
  stdio: ["ignore", "pipe", "inherit"],
});
let host,
  monitor,
  peak = 0,
  serverPeak = 0,
  failures = 0,
  crashes = 0,
  saves = 0;
const samples = { login: [], open: [], frame: [], pdf: [], save: [] };
function sample() {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss="], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const size = (id) =>
    rows.reduce(
      (sum, [pid, parent, rss]) =>
        sum + (pid === id ? rss : parent === id ? size(pid) : 0),
      0,
    );
  peak = Math.max(peak, size(host.process().pid));
  serverPeak = Math.max(serverPeak, size(server.pid));
}
function summary() {
  const stats = {};
  for (const [name, list] of Object.entries(samples)) {
    const sorted = [...list].sort((a, b) => a - b);
    stats[name] = [0.5, 0.95].map((q) =>
      Math.round(sorted[Math.ceil(sorted.length * q) - 1] ?? 0),
    );
  }
  console.log({
    saves,
    failures,
    crashes,
    browserMiB: Math.round(peak / 1024),
    serverMiB: Math.round(serverPeak / 1024),
    msP50P95: stats,
  });
}
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  host = await chromium.launchServer({ channel: "chrome" });
  const browser = await chromium.connect(host.wsEndpoint());
  console.log("Chrome", browser.version());
  monitor = setInterval(sample, 5000);
  async function login() {
    const p = await browser.newPage({ viewport: { width: 1280, height: 960 } });
    p.on("crash", () => crashes++);
    p.on("pageerror", () => failures++);
    p.on("response", (r) => {
      if (r.status() >= 400) failures++;
    });
    await p.goto(url);
    await p.fill("#user", "demo");
    await p.fill("#password", "made-up-password");
    const start = performance.now();
    await p.click("#enter");
    await p.waitForSelector("#create:enabled");
    assert.equal(await p.locator("nav button").count(), 200);
    samples.login.push(performance.now() - start);
    return p;
  }
  const pages = await Promise.all(Array.from({ length: tabs }, login));
  const begin = performance.now();
  async function open(p, name, metric) {
    const start = performance.now();
    await p.locator("nav button").filter({ hasText: name }).click();
    await p.waitForSelector("article:first-child canvas");
    samples[metric].push(performance.now() - start);
  }
  const title = (i) => "Note " + (10 + i).toString().padStart(3, "0");
  const run = async (p, i) => {
    for (let n = 0; n < rounds; n++) {
      await wait(Math.max(0, begin + n * 60000 + 3000 * i - performance.now()));
      await open(p, "Bài tập", "open");
      assert.equal(await p.locator("article").count(), 200);
      samples.frame.push(
        ...(await p.evaluate(async () => {
          const times = [],
            box = document.querySelector("#scroll");
          let last = performance.now();
          for (let k = 0; k < 90; k++) {
            await new Promise(requestAnimationFrame);
            box.scrollTop += 55;
            const now = performance.now();
            times.push(now - last);
            last = now;
          }
          box.scrollTop = box.scrollHeight;
          return times;
        })),
      );
      await p.waitForSelector("article:last-child canvas");
      if (n % 5 === 0) await open(p, "PDF", "pdf");
      await open(p, title(i), "open");
      await p.click("#pen");
      await p.waitForSelector("#pen[aria-pressed=true]");
      const box = await p.locator("article:first-child canvas").boundingBox();
      const y = box.y + 350 + n * 8;
      assert.ok(y < p.viewportSize().height);
      await p.mouse.move(box.x + 100, y);
      await p.mouse.down();
      await p.mouse.move(box.x + 280, y, { steps: 16 });
      await p.mouse.up();
      const lifted = performance.now();
      await p.waitForSelector("#message[data-t=waiting]");
      await p.waitForSelector("#message[data-t=saved]");
      samples.save.push(performance.now() - lifted);
      saves++;
      if (i === tabs - 1 && n % 5 === 0) summary();
    }
  };
  await Promise.all(pages.map(run));
  await wait(Math.max(0, begin + rounds * 60000 - performance.now()));
  for (const p of pages) {
    await menu(p, "#logout");
    await p.waitForSelector("#login");
    await p.close();
  }
  const verify = await login();
  for (let i = 0; i < tabs; i++) {
    await open(verify, title(i), "open");
    const count = await verify
      .locator("article:first-child canvas")
      .evaluate((c, n) => {
        const g = c.getContext("2d");
        let hits = 0;
        for (let k = 0; k < n; k++) {
          const data = g.getImageData(190, 348 + 8 * k, 1, 5).data;
          if (data.some((v, j) => j % 4 === 0 && v < 100)) hits++;
        }
        return hits;
      }, rounds);
    assert.equal(count, rounds);
  }
  await menu(verify, "#logout");
  await verify.waitForSelector("#login");
  console.log(
    "verified",
    tabs * rounds,
    "elapsed seconds",
    Math.round((performance.now() - begin) / 1000),
  );
  assert.equal(crashes + failures, 0);
} finally {
  clearInterval(monitor);
  summary();
  await host?.close();
  server.kill("SIGINT");
}
