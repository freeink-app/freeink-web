// Loading the page again does not sign out, but a closed tab and half an hour do.
import assert from "node:assert/strict";
import { launch, menu, open, sign, start } from "./start.mjs";

const { url, tell, stop } = await start();
const browser = await launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const canWrite = () => page.waitForSelector("#create:enabled");
  const kept = () =>
    page.evaluate(() => [localStorage.length, sessionStorage.length]);
  await sign(page, url);
  await canWrite();

  // The list, and more than once, because the tab has to write again each time.
  for (let i = 0; i < 3; i++) {
    await page.reload();
    await page.waitForSelector("nav button");
    assert.ok(await page.isHidden("#login"));
    await canWrite();
  }
  assert.equal(await tell("sessions"), 1);
  // A note opens where it was, and can be written on.
  await open(page, "Note 012");
  await page.locator("article:nth-child(6)").scrollIntoViewIfNeeded();
  await page.evaluate(() =>
    document.querySelector("article:nth-child(6)").scrollIntoView(),
  );
  await page.waitForSelector("article:nth-child(6) canvas");
  await page.reload();
  const sheet = page.locator("article:nth-child(6) canvas");
  await sheet.waitFor();
  assert.equal(await page.textContent("#note-title"), "Note 012");
  await page.click("#pen:enabled");
  await page.waitForSelector("#pen[aria-pressed=true]");
  const box = await sheet.boundingBox();
  await page.mouse.move(box.x + 100, box.y + 350);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 350, { steps: 6 });
  await page.mouse.up();
  await page.waitForSelector("#message[data-t=saved]");
  const ink = () =>
    sheet.evaluate((c) => {
      const by = c.width / c.clientWidth;
      const { data } = c
        .getContext("2d")
        .getImageData(200 * by, 340 * by, 1, 20 * by);
      return data.some((v, i) => i % 4 === 0 && v < 120);
    });
  assert.ok(await ink());
  await page.reload();
  await sheet.waitFor();
  assert.ok(await ink(), "saved");

  // Another tab is another sign-in, and does not end the first.
  const other = await context.newPage();
  await other.goto(url);
  await other.waitForSelector("#enter:enabled");
  await sign(other);
  await other.waitForTimeout(500);
  assert.equal(await tell("sessions"), 2);
  await other.close();

  // Without a connection it says so, and the next time it works again.
  await page.route("**/v1/**", (route) => route.abort());
  await page.reload();
  await page.waitForSelector("#login-state[data-t=unreachable]");
  assert.ok(await page.isVisible("#user"));
  await page.unroute("**/v1/**");
  await page.reload();
  await page.waitForSelector("article canvas");
  await canWrite();

  // After signing out nothing is left, also when the page is loaded again.
  await menu(page, "#logout");
  await page.waitForSelector("#enter:enabled");
  assert.equal((await kept())[1], 0);
  await page.reload();
  await page.waitForSelector("#enter:enabled");
  assert.ok(await page.isVisible("#user"));

  // The tab that was closed is ended now. This one is left alone for half an hour.
  await sign(page);
  for (let i = 0; i < 50 && (await tell("sessions")) > 1; i++)
    await page.waitForTimeout(100);
  assert.equal(await tell("sessions"), 1);
  await page.addInitScript(() => {
    const now = Date.now;
    Date.now = () => now() + 1800001;
  });
  await page.reload();
  await page.waitForSelector("#login-state[data-t=ended]");
  for (let i = 0; i < 50 && (await tell("sessions")); i++)
    await page.waitForTimeout(100);
  assert.equal(await tell("sessions"), 0);
  assert.deepEqual(await kept(), [0, 0]);
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
