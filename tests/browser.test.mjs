import { launch, sign, start, menu } from "./start.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium, firefox, webkit } from "playwright-core";

const binary = "target/debug/web-demo";
const reference = execFileSync(binary, ["--reference"], {
  maxBuffer: 4_000_000,
});
assert.equal(reference.length, 816 * 1056 * 4);
const { url, stop } = await start();
try {
  const info = await fetch(url + "v1/server");
  assert.equal(info.headers.get("access-control-allow-origin"), null);
  assert.equal(info.headers.get("cache-control"), "no-store");
  assert.ok((await info.json()).protocol.includes(1));
  const engines = process.env.PLAYWRIGHT_BROWSERS_PATH
    ? [chromium, firefox, webkit]
    : [chromium];
  for (const engine of engines.reverse()) {
    const browser = await launch(engine);
    try {
      const page = await (await browser.newContext()).newPage();
      page.setDefaultTimeout(12000);
      let writer = false;
      let changes = 0,
        ended = false;
      const problems = [];
      page.on("pageerror", () => problems.push("Page error"));
      page.on("request", (r) => {
        const path = new URL(r.url()).pathname;
        if (path === "/v1/changes") changes++;
        if (r.method() === "DELETE" && /^\/v1\/sessions\/\d+$/.test(path))
          ended = true;
        if (
          !r.url().startsWith(url) ||
          !(
            r.method() === "GET" ||
            (writer &&
              ((r.method() === "POST" && path === "/v1/push") ||
                (r.method() === "PUT" && path.startsWith("/v1/objects/")))) ||
            (r.method() === "DELETE" && /^\/v1\/sessions\/\d+$/.test(path)) ||
            (r.method() === "POST" &&
              ["/v1/kdf", "/v1/sessions"].includes(path))
          )
        )
          problems.push("Unexpected request");
      });

      await page.goto(url);
      const click = (sel) => page.locator(sel).click();
      const note = (name) =>
        page.locator("nav button").filter({ hasText: name }).click();
      const first = page.locator("article:first-child canvas");
      const begin = performance.now();
      await sign(page);
      const signed = performance.now();
      assert.equal(await page.locator("nav button").count(), 200);
      assert.equal(await page.inputValue("#password"), "");
      await page.selectOption("#folders", "/School");
      assert.equal(await page.locator("nav button").count(), 4);
      await page.fill("#search", "bài");
      assert.equal(await page.locator("nav button").count(), 1);
      const opened = performance.now();
      await note("Bài tập");
      await first.waitFor();
      console.log(
        "list / first page ms",
        Math.round(signed - begin),
        Math.round(performance.now() - opened),
      );
      assert.equal(await page.locator("article").count(), 200);
      assert.ok(await page.locator("article:first-child span").textContent());
      const diff = await page.evaluate((base64) => {
        const ctx = document.querySelector("article canvas").getContext("2d");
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

      const second = page.locator("article:nth-child(2) canvas");
      await second.waitFor();
      assert.deepEqual(
        await second.evaluate((c) => {
          const g = c.getContext("2d");
          const ink = (x, y, w, h) =>
            g
              .getImageData(x, y, w, h)
              .data.some((v, i) => i % 4 === 0 && v < 100);
          return [
            c.height,
            ink(80, 80, 340, 50),
            ink(100, 190, 220, 130),
            ink(350, 200, 64, 64),
          ];
        }),
        [576, true, true, true],
      );
      await click("#more");
      await page.waitForFunction(
        () => document.querySelector("article canvas")?.width === 1020,
      );
      await click("#less");
      const scroll = await page.evaluate(async () => {
        const box = document.querySelector("#scroll"),
          times = [];
        let last = performance.now();
        for (let i = 0; i < 90; i++) {
          await new Promise(requestAnimationFrame);
          box.scrollTop += 55;
          const now = performance.now();
          times.push(now - last);
          last = now;
        }
        box.scrollTop = box.scrollHeight;
        return times.sort((a, b) => a - b)[85];
      });
      const end = performance.now();
      await page.waitForSelector("article:last-child canvas");
      console.log(
        "scroll p95 / seek ms",
        Math.round(scroll),
        Math.round(performance.now() - end),
      );
      assert.ok((await page.locator("article canvas").count()) <= 5);
      for (let n = 2; n <= 13; n++) {
        const card = page.locator(`article:nth-child(${n})`);
        await card.evaluate((c) => c.scrollIntoView());
        await card.locator("canvas").waitFor();
        assert.equal(await card.locator("span").textContent(), "");
      }
      await page.fill("#search", "");
      await note("Unknown");
      await page.waitForSelector("article:first-child[data-ready]");
      assert.equal(await first.count(), 0);
      assert.ok(await page.locator("article:first-child span").textContent());
      for (const i of [2, 3, 4]) {
        const card = page.locator("article:nth-child(" + i + ")");
        await card.evaluate((c) => c.scrollIntoView());
        await card.locator("span[data-t=page]").waitFor();
        assert.equal(await card.locator("canvas").count(), 0);
      }
      await note("Word");
      assert.match(await page.textContent("#hint"), /Word/);
      const pdf = performance.now();
      await note("PDF");
      await first.waitFor();
      console.log("PDF ms", Math.round(performance.now() - pdf));
      assert.ok(
        await first.evaluate((c) => {
          const g = c.getContext("2d");
          const red = (y) => {
            const [r, b] = g.getImageData(180, y, 1, 1).data;
            return r > 240 && b < 20;
          };
          return red(430) && red(500) && red(600) && !red(660);
        }),
      );
      await menu(page, "#language");
      await menu(page, "#theme");
      assert.equal(await page.locator("html").getAttribute("lang"), "vi");
      if (engine !== chromium) {
        writer = true;
        await page.selectOption("#folders", "*");
        await note(engine === firefox ? "Note 005" : "Note 006");
        await first.waitFor();
        await click("#pen");
        await page.waitForSelector("#pen[aria-pressed=true]");
        const bounds = await first.boundingBox();
        await page.mouse.move(bounds.x + 100, bounds.y + 250);
        await page.mouse.down();
        await page.mouse.move(bounds.x + 300, bounds.y + 270, { steps: 20 });
        await page.mouse.up();
        await page.waitForSelector("#message[data-t=saved]");
      }
      if (engine === firefox) {
        await page.evaluate(() => {
          const now = Date.now();
          Date.now = () => now + 1800001;
          document.dispatchEvent(new Event("visibilitychange"));
        });
      } else await menu(page, "#logout");
      await page.waitForSelector("#enter:enabled");
      assert.equal(await page.textContent("#login-state"), "");
      assert.equal(await page.locator("article,nav button").count(), 0);
      assert.ok(
        await page.evaluate(
          () => !localStorage.length && !sessionStorage.length,
        ),
      );
      if (engine === chromium) {
        assert.ok(ended);
        assert.ok(changes >= 2);
        await page.route("**/v1/changes?*", async (route) => {
          const response = await route.fetch();
          const body = await response.json();
          body.digest = "00000000-0000-0000-0000-000000000000";
          await route.fulfill({ response, json: body });
        });
        await page.fill("#user", "demo");
        await page.fill("#password", "made-up-password");
        // The titles come together, and what was typed stays until the notes are there.
        let now = 0,
          most = 0;
        await page.route("**/v1/objects/*", async (route) => {
          most = Math.max(most, ++now);
          await new Promise((resolve) => setTimeout(resolve, 20));
          now--;
          await route.continue();
        });
        await click("#enter");
        assert.equal(await page.inputValue("#user"), "demo");
        assert.equal(await page.inputValue("#password"), "made-up-password");
        await page.waitForFunction(
          () => document.querySelector("#enter").disabled === false,
        );
        assert.equal(await page.locator("nav button").count(), 0);
        assert.ok(await page.textContent("#login-state"));
        assert.equal(await page.inputValue("#user"), "demo");
        await page.unroute("**/v1/changes?*");
        await click("#enter");
        await page.waitForSelector("nav button");
        assert.ok(most > 3, String(most));
        for (const field of ["#user", "#password"])
          assert.equal(await page.inputValue(field), "");
      }
      assert.deepEqual(problems, []);
    } finally {
      await browser.close();
    }
  }
} finally {
  stop();
}
