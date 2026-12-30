// Pen, palm and fingers, and what a tab leaves behind.
import assert from "node:assert/strict";
import { launch, open, sign, start, menu } from "./start.mjs";

const { url, tell, stop } = await start();
const browser = await launch();
try {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 1180, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const canvas = "article:first-child canvas";
  const saved = () => page.waitForSelector("#message[data-t=saved]");
  const strokes = async () =>
    (await tell("read Note 005")).pages[0].items.filter(
      (item) => item.kind === "stroke",
    ).length;
  await sign(page, url);
  await open(page, "Note 005");
  await page.waitForSelector(canvas);
  await page.click("#pen");
  await page.waitForSelector("#pen[aria-pressed=true]");

  // Real touches of the browser, so that `touch-action` counts.
  const cdp = await context.newCDPSession(page);
  const drag = async (dx, dy) => {
    const box = await page.locator("#scroll").boundingBox();
    const [x, y] = [box.x + 300, box.y + 500];
    const touch = (type, points) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    await touch("touchStart", [{ x, y }]);
    for (let i = 1; i <= 12; i++) {
      await touch("touchMove", [
        { x: x + (dx * i) / 12, y: y + (dy * i) / 12 },
      ]);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd", []);
  };
  const top = () => page.locator("#scroll").evaluate((e) => e.scrollTop);
  // Without a pen, a finger draws.
  await drag(200, -200);
  await saved();
  assert.equal(await top(), 0);
  assert.equal(await strokes(), 1);

  // A finger begins, then the pen lands: only the ink of the pen stays, and no trace of the other.
  const event = (type, pointerType, pointerId, x, y) =>
    page.locator(canvas).evaluate(
      (c, [type, pointerType, pointerId, x, y]) => {
        const box = c.getBoundingClientRect();
        c.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId,
            pointerType,
            isPrimary: true,
            buttons: type === "pointerup" ? 0 : 1,
            pressure: type === "pointerup" ? 0 : 0.6,
            clientX: box.left + x,
            clientY: box.top + y,
          }),
        );
      },
      [type, pointerType, pointerId, x, y],
    );
  const frame = () => page.evaluate(() => new Promise(requestAnimationFrame));
  const dark = (y) =>
    page.locator(canvas).evaluate((c, y) => {
      const { data } = c.getContext("2d").getImageData(300, y - 8, 1, 16);
      return data.filter((v, i) => i % 4 === 0 && v < 120).length;
    }, y);
  const stroke = async (type, id, y) => {
    await event("pointerdown", type, id, 100, y);
    for (let x = 140; x <= 500; x += 40)
      await event("pointermove", type, id, x, y);
    await frame();
    await frame();
  };
  await stroke("touch", 21, 700);
  assert.ok(await dark(700));
  await stroke("pen", 22, 760);
  assert.equal(await dark(700), 0);
  assert.ok(await dark(760));
  await event("pointerup", "pen", 22, 500, 760);
  await saved();
  assert.equal(await strokes(), 2);

  // From now on a finger only moves the page.
  await page.waitForTimeout(600);
  await drag(20, -300);
  await page.waitForTimeout(1500); // the page glides on
  assert.ok((await top()) > 150);
  assert.equal(await page.getAttribute("#message", "data-t"), "saved");
  assert.equal(await strokes(), 2);
  await page.locator("#scroll").evaluate((e) => (e.scrollTop = 0));
  // The palm beside the pen does not even do that.
  await page.waitForSelector(canvas);
  await event("pointerdown", "pen", 23, 100, 800);
  await drag(20, -300);
  assert.equal(await top(), 0);
  await event("pointerup", "pen", 23, 100, 800);
  await saved();

  // While the pen moves fast, the ink runs a little ahead. When it stops, that goes away without a
  // lift, and it is never saved.
  await page.waitForTimeout(600);
  await page.waitForSelector(canvas);
  const { sent, ahead, after, rested } = await page
    .locator(canvas)
    .evaluate(async (c) => {
      const box = c.getBoundingClientRect(),
        by = 816 / box.width,
        sent = [];
      const send = (type, x, time) => {
        const e = new PointerEvent(type, {
          bubbles: true,
          pointerId: 24,
          pointerType: "pen",
          isPrimary: true,
          buttons: type === "pointerup" ? 0 : 1,
          pressure: type === "pointerup" ? 0 : 0.6,
          clientX: box.left + x,
          clientY: box.top + 640,
        });
        Object.defineProperty(e, "timeStamp", { value: time });
        if (type !== "pointerup") sent.push([x * by, 640 * by]);
        c.dispatchEvent(e);
      };
      // How far the ink goes past the last point, without half the width of the line.
      const past = () => {
        const from = Math.ceil((300 * by + 4) * (c.width / 816));
        const y = Math.round((640 * c.width) / box.width);
        const { data } = c.getContext("2d").getImageData(from, y, 60, 1);
        return data.filter((v, i) => i % 4 === 0 && v < 120).length;
      };
      const next = () => new Promise(requestAnimationFrame);
      for (let i = 0; i <= 20; i++)
        send(i ? "pointermove" : "pointerdown", 100 + 10 * i, 1000 + 8 * i);
      const stopped = performance.now();
      await next();
      const ahead = past();
      while (past() && performance.now() - stopped < 2000) await next();
      const rested = performance.now() - stopped;
      const after = past();
      send("pointerup", 300, 2000);
      return { sent, ahead, after, rested };
    });
  console.log("guessed tip gone after ms", Math.round(rested));
  assert.ok(ahead > 3);
  assert.equal(after, 0);
  await saved();
  const { points } = (await tell("read Note 005")).pages[0].items.at(-1);
  assert.equal(points.length, sent.length);
  for (const [i, [x, y]] of sent.entries())
    assert.ok(Math.hypot(points[i].x - x, points[i].y - y) < 0.01);

  // The session of a closed tab ends with the next one, but a tab with something that is not saved
  // only closes after a question.
  assert.equal(await tell("sessions"), 1);
  await page.close();

  // A server that never answers is like no connection.
  const slow = await context.newPage();
  slow.setDefaultTimeout(12000);
  await slow.route("**/worker.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("60_000", "1_500");
    assert.ok(body.includes("TIME = 1_500"));
    await route.fulfill({ response, body });
  });
  await sign(slow, url);
  for (let i = 0; i < 50 && (await tell("sessions")) > 1; i++)
    await slow.waitForTimeout(100);
  assert.equal(await tell("sessions"), 1);
  await open(slow, "Note 006");
  await slow.waitForSelector(canvas);
  await slow.click("#pen");
  await slow.waitForSelector("#pen[aria-pressed=true]");
  let answer;
  await slow.route("**/v1/push", (route) => (answer = route), { times: 1 });
  const box = await slow.locator(canvas).boundingBox();
  await slow.mouse.move(box.x + 100, box.y + 400);
  await slow.mouse.down();
  await slow.mouse.move(box.x + 300, box.y + 400, { steps: 6 });
  await slow.mouse.up();
  await slow.waitForSelector("#message[data-t=offline]");
  assert.ok(answer);
  let asked = false;
  slow.on("dialog", (dialog) => {
    asked ||= dialog.type() === "beforeunload";
    dialog.dismiss();
  });
  await slow.close({ runBeforeUnload: true });
  await slow.waitForTimeout(500);
  assert.ok(asked && !slow.isClosed());
  // The next look tries again by itself.
  await slow.evaluate(() => dispatchEvent(new Event("focus")));
  await slow.waitForSelector("#message[data-t=saved]");

  // Signing out does not wait for ever when the last changes cannot be saved.
  await tell("full");
  await slow.mouse.move(box.x + 100, box.y + 440);
  await slow.mouse.down();
  await slow.mouse.move(box.x + 300, box.y + 440, { steps: 6 });
  await slow.mouse.up();
  await menu(slow, "#logout");
  await slow.waitForSelector("#message[data-t=full]");
  assert.ok(await slow.isHidden("main"));
  await slow.click("#give-up");
  assert.equal(await slow.locator("#lost li").count(), 1);
  await slow.click("#lose-now");
  await slow.waitForSelector("#enter:enabled");
  assert.equal(await slow.textContent("#login-state"), "");
  assert.equal(await tell("sessions"), 0);
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
