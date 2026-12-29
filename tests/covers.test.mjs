import assert from "node:assert/strict";
import test from "node:test";
import { launch, menu, open, sign, start } from "./start.mjs";

test("the cards show the first page of each note", async (t) => {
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
  const problems = [];
  let objects = 0;
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => (objects += r.url().includes("/v1/objects/")));
  const card = (name) =>
    page.locator("nav button").filter({ hasText: name }).locator("canvas");
  // How many points are not white.
  const ink = (name) =>
    card(name).evaluate((c) => {
      if (c.width < 100) return 0;
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      return data.filter((v, i) => i % 4 === 1 && v < 200).length;
    });
  const until = async (what) => {
    for (let i = 0; i < 100; i++) {
      if (await what()) return;
      await page.waitForTimeout(100);
    }
    assert.fail(String(what));
  };

  await sign(page, server.url);
  await page.selectOption("#order", "name");
  objects = 0;
  await until(() => ink("Note 010"));
  // Only what is in sight is fetched.
  await page.waitForTimeout(500);
  assert.ok(objects < 40, String(objects));
  const empty = await page
    .locator("nav button")
    .evaluateAll((rows) =>
      rows
        .filter((row) => row.querySelector("canvas")?.width === 0)
        .map((row) => row.querySelector(".title").textContent),
    );
  assert.ok(empty.length > 100, String(empty.length));
  const far = empty.findLast((title) => title.startsWith("Note"));
  await card(far).scrollIntoViewIfNeeded();
  await until(() => ink(far));
  // A search makes the list anew, but does not lose the pictures.
  const before = await ink("Note 010");
  await page.fill("#search", "Note 010");
  assert.equal(await ink("Note 010"), before);
  await page.fill("#search", "PDF");
  // A large PDF is only fetched when somebody opens it.
  await page.waitForSelector("nav [data-label=PDF]");
  await open(page, "PDF");
  await page.locator("article canvas").first().waitFor();
  await page.click("#back");
  await until(() => ink("PDF"));
  assert.equal(await page.locator("nav [data-label]").count(), 0);
  await page.fill("#search", "");

  // What was written is on the card.
  await open(page, "Note 010");
  const canvas = page.locator("article canvas").first();
  await canvas.waitFor();
  await page.click("#pen");
  await page.waitForSelector("#pen[aria-pressed=true]");
  const { x, y } = await canvas.boundingBox();
  await page.mouse.move(x + 100, y + 330);
  await page.mouse.down();
  await page.mouse.move(x + 600, y + 340, { steps: 9 });
  await page.mouse.up();
  await page.waitForSelector("#message[data-t=saved]");
  await page.click("#back");
  await until(async () => (await ink("Note 010")) > before + 20);
  // Also what comes from elsewhere.
  const old = await ink("Note 005");
  await server.tell("write Note 005");
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await until(async () => (await ink("Note 005")) !== old);

  await page.click("#guide-open");
  assert.equal(
    await page.getAttribute("#guide a", "href"),
    "https://freeink.huythedev.com/",
  );
  await page.click("#guide-close");
  await menu(page, "#logout");
  await page.waitForSelector("#enter:enabled");
  assert.equal(await page.locator("nav canvas").count(), 0);
  assert.deepEqual(problems, []);
});
