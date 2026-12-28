import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { chromium, firefox, webkit } from "playwright-core";

const binary = "target/debug/web-demo";
const reference = execFileSync(binary, ["--reference"], {
  maxBuffer: 4_000_000,
});
assert.equal(reference.length, 816 * 1056 * 4);
const server = spawn(binary, { stdio: ["ignore", "pipe", "inherit"] });
try {
  const url = (await once(server.stdout, "data"))[0].toString().trim();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  const info = await fetch(url + "v1/server");
  assert.equal(info.headers.get("access-control-allow-origin"), null);
  assert.equal(info.headers.get("cache-control"), "no-store");
  assert.ok((await info.json()).protocol.includes(1));
  const engines = process.env.PLAYWRIGHT_BROWSERS_PATH
    ? [chromium, firefox, webkit]
    : [chromium];
  for (const engine of engines) {
    const browser = await engine.launch(
      engine === chromium && !process.env.GITHUB_ACTIONS
        ? { channel: "chrome" }
        : {},
    );
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      const problems = [];
      page.on("pageerror", () => problems.push("Page error"));
      page.on("request", (r) => {
        const path = new URL(r.url()).pathname;
        if (
          !r.url().startsWith(url) ||
          !(
            r.method() === "GET" ||
            (r.method() === "POST" &&
              ["/v1/kdf", "/v1/sessions"].includes(path))
          )
        )
          problems.push("Unexpected request");
      });
      await page.addInitScript(() => {
        window.Worker = class extends Worker {
          constructor(...args) {
            super(...args);
            this.addEventListener("message", (e) => {
              if (e.data.page) window.fixture = JSON.parse(e.data.page);
            });
          }
        };
      });
      async function open() {
        const response = await page.goto(url);
        assert.match(
          response.headers()["content-security-policy"],
          /frame-ancestors .none./,
        );
        await page.getByRole("button", { name: "Sign in to the demo" }).click();
        await page.getByRole("button", { name: "Bài tập" }).click();
        await page.locator("canvas").waitFor();
        return page.evaluate(() => window.fixture);
      }
      const original = await open();
      assert.equal(original.futurePage.keep, true);
      assert.deepEqual(original.items[0].futurePen, [1, 2]);
      const diff = await page.evaluate((base64) => {
        const ctx = document.querySelector("canvas").getContext("2d");
        const bytes = ctx.getImageData(0, 0, 816, 1056).data;
        const expected = atob(base64);
        let count = 0,
          max = 0;
        for (let i = 0; i < bytes.length; i++) {
          const delta = Math.abs(bytes[i] - expected.charCodeAt(i));
          if (delta) {
            count++;
            max = Math.max(max, delta);
          }
        }
        return { count, max };
      }, reference.toString("base64"));
      console.log(engine.name(), browser.version(), "RGBA difference", diff);
      assert.deepEqual(diff, { count: 0, max: 0 });
      const widths = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const box = canvas.getBoundingClientRect();
        const ctx = canvas.getContext("2d");
        function draw(y, pressure) {
          for (let i = 0; i <= 60; i++) {
            const type =
              i === 0 ? "pointerdown" : i === 60 ? "pointerup" : "pointermove";
            canvas.dispatchEvent(
              new PointerEvent(type, {
                pointerId: 7,
                pointerType: "pen",
                buttons: i === 60 ? 0 : 1,
                clientX: box.left + ((120 + i * 5) * box.width) / 816,
                clientY: box.top + (y * box.height) / 1056,
                pressure: i === 60 ? 0 : pressure,
                tiltX: 12,
              }),
            );
          }
          const col = ctx.getImageData(240, y - 10, 1, 20).data;
          return col.filter((v, i) => i % 4 === 0 && v < 140).length;
        }
        return [draw(240, 0.1), draw(300, 0.95)];
      });
      assert.ok(widths[0] > 0 && widths[1] > widths[0], String(widths));
      assert.ok(
        isDeepStrictEqual(await open(), original),
        "The source page changed",
      );
      assert.deepEqual(problems, []);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.kill("SIGINT");
}
