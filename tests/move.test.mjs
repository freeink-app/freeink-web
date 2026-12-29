import assert from "node:assert/strict";
import test from "node:test";
import { launch, open, sign, start } from "./start.mjs";

test("the pages follow the mouse and the fingers", async (t) => {
  const server = await start();
  const browser = await launch();
  t.after(async () => {
    await browser.close();
    server.stop();
  });
  const begin = async (options) => {
    const page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(10000);
    await sign(page, server.url);
    // All notes first, and nothing else.
    assert.ok(await page.isHidden("section"));
    await open(page, "Note 010");
    await page.locator("article canvas").first().waitFor();
    return page;
  };
  const first = (page) => page.locator("article").first();
  const settled = (page) =>
    page.waitForFunction(() => {
      const card = document.querySelector("article");
      return (
        card.dataset.ready === "" &&
        Number(card.dataset.width) === card.clientWidth
      );
    });
  // The place on the page that is at this point of the window.
  const under = async (page, x, y) => {
    const box = await first(page).boundingBox();
    return [(x - box.x) / box.width, (y - box.y) / box.width];
  };
  const near = (a, b) =>
    a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) < 0.01, a + " " + b));

  const page = await begin({ viewport: { width: 1280, height: 800 } });
  await page.mouse.move(700, 500);
  const before = await under(page, 700, 500);
  // The old picture stays until the new one is there.
  await page.evaluate(() => {
    window.empty = 0;
    new MutationObserver(() => {
      if (!document.querySelector("article canvas")) window.empty++;
    }).observe(document.querySelector("article"), { childList: true });
  });
  await page.keyboard.down("Control");
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -20);
  await page.keyboard.up("Control");
  await page.waitForFunction(
    () => document.querySelector("output").textContent === "223%",
  );
  near(await under(page, 700, 500), before);
  await settled(page);
  assert.equal(await page.evaluate(() => window.empty), 0);
  // The buttons go to round steps.
  await page.click("#less");
  assert.equal(await page.textContent("output"), "200%");

  const at = async () =>
    page.locator("#scroll").evaluate((e) => [e.scrollLeft, e.scrollTop]);
  const [left, top] = await at();
  await page.mouse.move(700, 500);
  await page.mouse.down();
  await page.mouse.move(600, 380, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(500, 200);
  assert.deepEqual((await at()).map(Math.round), [
    Math.round(left + 100),
    Math.round(top + 120),
  ]);
  await page.click("#fit");
  assert.equal(await page.textContent("output"), "100%");

  // A picture from the clipboard, and one that is dropped.
  const pictures = async () =>
    (await server.tell("read Note 010")).pages
      .flatMap((p) => p.items)
      .filter((item) => item.kind === "image").length;
  const old = await pictures();
  for (const type of ["paste", "drop"]) {
    await page.evaluate(async (type) => {
      const canvas = new OffscreenCanvas(60, 40);
      canvas.getContext("2d").fillRect(0, 0, 60, 40);
      const data = new DataTransfer();
      const blob = await canvas.convertToBlob();
      data.items.add(new File([blob], "a.png", { type: "image/png" }));
      const options = { bubbles: true, cancelable: true };
      const event =
        type === "paste"
          ? new ClipboardEvent(type, options)
          : new DragEvent(type, { ...options, dataTransfer: data });
      // Firefox leaves the files out of a paste that a script makes.
      if (type === "paste")
        Object.defineProperty(event, "clipboardData", { value: data });
      document.getElementById("scroll").dispatchEvent(event);
    }, type);
    await page.waitForSelector("#select[aria-pressed=true]");
    await page.waitForSelector("#message[data-t=saved]");
    await page.click("#hand");
  }
  assert.equal(await pictures(), old + 2);
  await page.click("#note-title");
  await page.waitForSelector("#name:visible");
  await page.click("#cancel");
  await page.click("#back");
  await page.waitForSelector("nav [aria-current]:focus");
  assert.ok(await page.isHidden("section"));

  // Only Chrome lets a test touch with two fingers.
  if (browser.browserType().name() !== "chromium") return;
  // Two fingers zoom only the pages, also while a finger draws.
  const phone = await begin({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  await phone.click("#pen");
  await phone.waitForSelector("#pen[aria-pressed=true]");
  const cdp = await phone.context().newCDPSession(phone);
  const touch = (type, ...points) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  const middle = await under(phone, 200, 400);
  await touch("touchStart", [150, 400], [250, 400]);
  for (let i = 1; i <= 10; i++) {
    await touch("touchMove", [150 - i * 5, 400], [250 + i * 5, 400]);
    await phone.waitForTimeout(16);
  }
  await touch("touchEnd");
  assert.equal(await phone.textContent("output"), "200%");
  assert.equal(await phone.evaluate(() => visualViewport.scale), 1);
  near(await under(phone, 200, 400), middle);
  await settled(phone);
  assert.ok(await phone.isDisabled("#undo"));
});
