import assert from "node:assert/strict";
import { launch, open as note, sign, start, menu } from "./start.mjs";

const { url, tell, stop } = await start();
const browser = await launch();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.setDefaultTimeout(12000);
  await sign(page, url);
  const other = await context.newPage();
  await sign(other, url);
  await other.waitForSelector("#message[data-t=readonly]");
  assert.ok(await other.isDisabled("#create"));
  const canvas = "article:first-child canvas";
  const tool = async (id) => {
    await page.click("#" + id);
    await page.waitForSelector("#" + id + "[aria-pressed=true]");
  };
  const done = async () => page.waitForSelector("#message[data-t=saved]");
  const stroke = async (p, y, cancel = false, pace = false) =>
    p.locator(canvas).evaluate(
      async (c, [y, cancel, pace]) => {
        const rect = c.getBoundingClientRect(),
          s = rect.width / 816,
          frames = [];
        let last = performance.now();
        for (let i = 0; i < 120; i++) {
          if (pace && i % 4 === 0) {
            await new Promise(requestAnimationFrame);
            const now = performance.now();
            frames.push(now - last);
            last = now;
          }
          const type =
            i === 0
              ? "pointerdown"
              : i === 119
                ? cancel
                  ? "pointercancel"
                  : "pointerup"
                : "pointermove";
          c.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              pointerId: 4,
              pointerType: "pen",
              isPrimary: true,
              button: 0,
              buttons: i === 119 ? 0 : 1,
              pressure:
                i === 119
                  ? 0
                  : pace
                    ? 0.5 + 0.4 * Math.sin(0.035 * i)
                    : i < 60
                      ? 0.1
                      : 0.95,
              clientX: rect.left + (100 + 4 * i) * s,
              clientY:
                rect.top + (y + (pace ? 36 * Math.sin(0.12 * i) : 0)) * s,
              tiltX: 20,
            }),
          );
        }
        return frames.sort((a, b) => a - b)[28];
      },
      [y, cancel, pace],
    );
  const width = async (x, y) =>
    page.locator(canvas).evaluate(
      (c, [x, y]) => {
        const pixels = c.getContext("2d").getImageData(x, y - 12, 1, 24).data;
        return Array.from(pixels).filter((v, i) => i % 4 === 0 && v < 150)
          .length;
      },
      [x, y],
    );
  const shows = async (x, y, ink = true) => {
    await page.waitForSelector(canvas);
    for (let i = 0; i < 100 && (await width(x, y)) > 0 !== ink; i++)
      await page.waitForTimeout(50);
    assert.equal((await width(x, y)) > 0, ink, `ink at ${x}, ${y}`);
  };
  await note(page, "Bài tập");
  await page.waitForSelector(canvas);
  await tool("pen");
  await tell("change");
  let pushTime = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/v1/push")) pushTime = performance.now();
  });
  await stroke(page, 300, true);
  const lifted = performance.now();
  assert.ok((await width(480, 300)) > (await width(190, 300)));
  await done();
  const delay = pushTime - lifted;
  console.log("rest to push ms", Math.round(delay));
  assert.ok(delay > 750 && delay < 3000);
  await page.waitForSelector("#status[data-t=merged]");
  await shows(480, 370);
  assert.ok((await width(480, 300)) > 0);
  assert.ok(await page.locator("article:first-child span").textContent());
  await tool("eraser");
  await stroke(page, 300);
  await page.waitForSelector("#undo:enabled");
  await shows(480, 300, false);
  await page.click("#undo");
  await page.waitForSelector("#redo:enabled");
  await shows(480, 300);
  await page.click("#redo");
  await page.waitForSelector("#undo:enabled");
  await shows(480, 300, false);
  await tool("highlighter");
  await stroke(page, 420);
  assert.ok(
    await page.locator(canvas).evaluate((c) => {
      const [r, g, b] = c.getContext("2d").getImageData(480, 420, 1, 1).data;
      return r > b && g > b;
    }),
  );
  await done();
  await note(page, "Note 004");
  await page.waitForSelector(canvas);
  await tool("pen");
  await tell("change");
  await stroke(page, 300);
  await done();
  await page.waitForSelector("#status[data-t=copy]");
  await shows(480, 300);
  assert.equal(await page.locator("nav button").count(), 201);
  await page.waitForSelector("#create:enabled");
  await page.click("#create");
  await page.fill("#name", "Scratch");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#create:enabled");
  await page.waitForSelector(canvas);
  await page.click("#append");
  await page.waitForSelector("article:nth-child(2) canvas");
  await page.locator(canvas).scrollIntoViewIfNeeded();
  await tool("pen");
  await page.route(
    "**/v1/push",
    async (r) => {
      await r.fetch();
      await r.abort();
    },
    { times: 1 },
  );
  await stroke(page, 230);
  await page.waitForSelector("#retry");
  assert.ok(await page.isDisabled("#pen"));
  await stroke(page, 320);
  assert.equal(await width(480, 320), 0);
  assert.ok(
    await page.evaluate(
      () => !dispatchEvent(new Event("beforeunload", { cancelable: true })),
    ),
  );
  await page.click("#retry");
  await done();
  const pushing = page.waitForRequest((r) => r.url().endsWith("/v1/push"));
  await page.route(
    "**/v1/push",
    async (r) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await r.continue();
    },
    { times: 1 },
  );
  await stroke(page, 260);
  await pushing;
  await note(other, "PDF");
  await page.waitForTimeout(420);
  const p95 = await stroke(page, 390, false, true);
  console.log("pen frame p95 ms during push and PDF", Math.round(p95));
  assert.ok(p95 < 100);
  await other.waitForSelector(canvas);
  await done();
  await menu(other, "#logout");
  await other.waitForSelector("#enter:enabled");
  await other.close();
  await page.route(
    "**/v1/push",
    (route) =>
      route.fulfill({
        status: 401,
        json: { error: "sign_in", message: "Expired" },
      }),
    { times: 1 },
  );
  await stroke(page, 310);
  await page.waitForSelector("#message[data-t=expired]");
  assert.ok(await page.isHidden("main"));
  await page.fill("#user", "someone-else");
  await page.fill("#password", "wrong");
  await page.click("#enter");
  await page.waitForSelector("#login-state[data-t=wrong]");
  assert.equal(await page.inputValue("#user"), "someone-else");
  assert.equal(await page.inputValue("#password"), "wrong");
  await page.fill("#user", "demo");
  await page.fill("#password", "made-up-password");
  await page.click("#enter");
  await done();
  assert.equal(await page.inputValue("#password"), "");
  await stroke(page, 280);
  await context.setOffline(true);
  await page.waitForSelector("#retry");
  assert.ok((await width(480, 280)) > 0);
  await context.setOffline(false);
  await done();
  await menu(page, "#logout");
  await page.waitForSelector("#enter:enabled");
  await sign(page, url);
  await note(page, "Scratch");
  await page.waitForSelector(canvas);
  assert.equal(await page.locator("article").count(), 2);
  assert.ok((await width(480, 230)) > 0 && (await width(480, 280)) > 0);
  assert.ok((await width(480, 310)) > 0);
  await tool("pen");
  await stroke(page, 350);
  await note(page, "Bài tập");
  await page.waitForSelector(canvas);
  await note(page, "Scratch");
  await shows(480, 350);
  await page.waitForSelector("#message[data-t=waiting]");
  await menu(page, "#logout");
  await page.waitForSelector("#enter:enabled");
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
