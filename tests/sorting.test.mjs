import assert from "node:assert/strict";
import test from "node:test";
import { launch, open, sign, start } from "./start.mjs";

test("the notes come in the order and the size that somebody wants", async (t) => {
  const server = await start();
  const browser = await launch();
  t.after(async () => {
    await browser.close();
    server.stop();
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await sign(page, server.url);
  const titles = () => page.locator("nav .title").allTextContents();
  const first = async (n = 1) => (await titles()).slice(0, n);
  const by = (order) => page.selectOption("#order", order);
  const until = (name) =>
    page.waitForFunction(
      (name) => document.querySelector("nav .title")?.textContent === name,
      name,
    );

  await by("name");
  assert.deepEqual(await first(2), ["Bài tập", "Note 004"]);
  await page.click("#turn");
  assert.deepEqual(await first(2), ["Word", "Unknown"]);
  await page.click("#turn");
  await by("created");
  assert.deepEqual(await first(2), ["Note 199", "Note 198"]);
  await by("size");
  assert.deepEqual(await first(), ["Bài tập"]);

  // What was opened, and what was written on, here or on another device.
  await open(page, "Note 050");
  await page.locator("article canvas").first().waitFor();
  await page.click("#back");
  await by("opened");
  assert.deepEqual(await first(), ["Note 050"]);
  await by("modified");
  await page.waitForTimeout(1100); // the server counts seconds
  await server.tell("write Note 120");
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await until("Note 120 from the desktop");
  await page.waitForTimeout(1100);
  await open(page, "Note 060");
  await page.locator("article canvas").first().waitFor();
  await page.click("#pen");
  await page.waitForSelector("#pen[aria-pressed=true]");
  const { x, y } = await page.locator("article canvas").first().boundingBox();
  await page.mouse.move(x + 100, y + 330);
  await page.mouse.down();
  await page.mouse.move(x + 600, y + 340, { steps: 9 });
  await page.mouse.up();
  await page.waitForSelector("#message[data-t=saved]");
  await page.click("#back");
  assert.deepEqual(await first(2), ["Note 060", "Note 120 from the desktop"]);

  // Smaller cards, and more in a list.
  const shown = () =>
    page.locator("nav").evaluate((nav) => {
      const { bottom } = nav.getBoundingClientRect();
      const rows = Array.from(nav.children);
      return rows.filter((r) => r.getBoundingClientRect().bottom <= bottom)
        .length;
    });
  await page.locator("nav").evaluate((nav) => (nav.scrollTop = 0));
  const normal = await shown();
  await page.fill("#size", "0");
  assert.ok((await shown()) > normal);
  await page.fill("#size", "3");
  assert.ok((await shown()) < normal);
  await page.click("#as-rows");
  await page.waitForSelector("#as-rows[aria-pressed=true]");
  assert.match(await page.locator("nav .date").first().textContent(), /\d{4}/);
  const large = await shown();
  await page.fill("#size", "0");
  assert.ok((await shown()) > large);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const wide = () =>
      page.evaluate(() =>
        Math.max(
          ...["html", "aside", "nav"].map((what) => {
            const node = document.querySelector(what);
            return node.scrollWidth - node.clientWidth;
          }),
        ),
      );
    assert.ok((await wide()) <= 0, "rows at " + width);
    await page.click("#as-cards");
    assert.ok((await wide()) <= 0, "cards at " + width);
    const box = await page.locator("#size").boundingBox();
    assert.ok(box.x + box.width <= width);
    await page.click("#as-rows");
  }
  // Nothing of this stays on the computer, only the number of the session.
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), [
    "freeink-sessions",
  ]);
});
