import assert from "node:assert/strict";
import test from "node:test";
import { launch, menu, open, sign, start } from "./start.mjs";

test("the page keeps its place and everything is in reach", async (t) => {
  const server = await start();
  const browser = await launch();
  t.after(async () => {
    await browser.close();
    server.stop();
  });
  const visit = async (width, height, hasTouch = false) => {
    const context = await browser.newContext({
      viewport: { width, height },
      hasTouch,
      locale: "vi-VN",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await sign(page, server.url);
    await open(page, "Note 010");
    await page.locator("article canvas").first().waitFor();
    return page;
  };
  const pressed = (page, id) =>
    page.waitForSelector(`#${id}[aria-pressed=true]`);

  for (const [width, height] of [
    [1280, 800],
    [1024, 768],
    [820, 1180],
    [390, 844],
    [320, 650],
  ]) {
    const page = await visit(width, height, width < 1000);
    const top = async () =>
      (await page.locator("article").first().boundingBox()).y;
    const before = await top();
    for (const id of [
      "pen",
      "pencil",
      "eraser",
      "shape",
      "text",
      "select",
      "hand",
    ]) {
      await page.click("#" + id);
      await pressed(page, id);
      assert.equal(await top(), before, `${id} at ${width}`);
      const wide = await page.evaluate(() => {
        const tools = document.getElementById("tools");
        return [
          document.documentElement.scrollWidth - innerWidth,
          innerWidth > 380 ? tools.scrollWidth - tools.clientWidth : 0,
        ];
      });
      assert.ok(Math.max(...wide) <= 0, `${id} at ${width}: ${wide}`);
    }
    // The colors are beside the tools, or one tap away.
    await page.click("#pen");
    await pressed(page, "pen");
    if (await page.isVisible("#ink-open")) await page.click("#ink-open");
    const red = page.locator("[data-color='#db464c']");
    await red.click();
    assert.equal(await red.getAttribute("aria-pressed"), "true");
    const box = await page.locator("#ink").boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, String(width));
    await page.keyboard.press("Escape");
    await menu(page, "#theme");
    await page.waitForSelector("html.dark");
    assert.ok(await page.isHidden("#app-menu"));
    await page.context().close();
  }

  const page = await visit(1280, 800);
  await page.keyboard.press("p");
  await pressed(page, "pen");
  await page.keyboard.press("p");
  await pressed(page, "pen");
  const { x, y } = await page.locator("article canvas").first().boundingBox();
  await page.mouse.move(x + 100, y + 300);
  await page.mouse.down();
  await page.mouse.move(x + 300, y + 320, { steps: 8 });
  await page.mouse.up();
  await page.waitForSelector("#undo:enabled");
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForSelector("#redo:enabled");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.waitForSelector("#undo:enabled");
  await page.waitForSelector("#message[data-t=saved]");
  await page.keyboard.press("v");
  await pressed(page, "hand");
  // Letters in a field are only letters.
  await page.fill("#search", "");
  await page.type("#search", "p");
  await pressed(page, "hand");
  assert.equal(await page.inputValue("#search"), "p");

  await page.click("#place");
  await page.waitForSelector("#number:focus");
  await page.fill("#number", "7");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    /^[78] \/ 10$/.test(document.getElementById("place").textContent),
  );

  await page.click("#sidebar");
  await page.waitForSelector("aside", { state: "hidden" });
  assert.equal(await page.getAttribute("#sidebar", "aria-expanded"), "false");
  await page.click("#sidebar");
  await page.waitForSelector("aside", { state: "visible" });
  await menu(page, "#logout");
  await page.waitForSelector("#enter:enabled");
  // Without notes, the few buttons are not behind a menu.
  assert.ok(await page.isVisible("#language"));
  await page.setViewportSize({ width: 390, height: 844 });
  for (const id of ["language", "theme"]) {
    const box = await page.locator("#" + id).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, id);
  }
  assert.ok(await page.isHidden("#menu-open"));
  assert.ok(await page.isHidden("#logout"));
});
