// The eraser takes ink off the page while it moves, and nothing else.
import assert from "node:assert/strict";
import { launch, open, sign, start } from "./start.mjs";

const { url, tell, stop } = await start();
const browser = await launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  // Lets a test hold back the picture without strokes.
  await page.addInitScript(() => {
    globalThis.asked = [];
    const { postMessage } = Worker.prototype;
    Worker.prototype.postMessage = function (data, ...rest) {
      if (data.bare) asked.push(data.bare);
      const send = () => postMessage.call(this, data, ...rest);
      if (data.bare && globalThis.held) held.push(send);
      else send();
    };
  });
  const canvas = page.locator("article:first-child canvas");
  const frame = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
  const saved = () => page.waitForSelector("#message[data-t=saved]");
  const tool = async (id) => {
    await page.click("#" + id);
    await page.waitForSelector(`#${id}[aria-pressed=true]`);
  };
  // In the points of the page, whose width is 816.
  const event = (type, x, y, more = {}) =>
    canvas.evaluate(
      (c, [type, x, y, more]) => {
        const box = c.getBoundingClientRect(),
          by = box.width / 816;
        const at = ([x, y]) => ({
          bubbles: true,
          pointerId: 31,
          pointerType: "pen",
          isPrimary: true,
          buttons: type === "pointerup" ? 0 : 1,
          pressure: type === "pointerup" ? 0 : 0.6,
          ...more,
          clientX: box.left + x * by,
          clientY: box.top + y * by,
        });
        const e = new PointerEvent(type, at([x, y]));
        if (more.between) {
          const all = [...more.between, [x, y]];
          e.getCoalescedEvents = () =>
            all.map((p) => new PointerEvent(type, at(p)));
        }
        c.dispatchEvent(e);
      },
      [type, x, y, more],
    );
  const stroke = async (points, more) => {
    await event("pointerdown", ...points[0], more);
    for (const p of points.slice(1)) await event("pointermove", ...p, more);
    await frame();
  };
  const lift = (x, y, more) => event("pointerup", x, y, more);
  // How much is not white in a part of the page.
  const ink = (x, y, w, h) =>
    canvas.evaluate(
      (c, area) => {
        const [x, y, w, h] = area.map((v) => Math.round((v * c.width) / 816));
        const { data } = c.getContext("2d").getImageData(x, y, w, h);
        return data.filter((v, i) => i % 4 === 0 && v < 200).length;
      },
      [x, y, w, h],
    );
  const picture = () =>
    canvas.evaluate(async (c) => {
      const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
      const hash = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(hash)).join();
    });
  // The page was drawn anew.
  const renewed = async (what) => {
    await canvas.evaluate((c) => (c.dataset.old = "1"));
    await what();
    await page.waitForSelector("article:first-child canvas:not([data-old])");
  };
  const marks = async () =>
    (await tell("read Note 005")).pages[0].items
      .filter((i) => i.kind === "stroke")
      .map((i) => i.erasures?.length ?? 0);

  await sign(page, url);
  await open(page, "Note 005");
  await canvas.waitFor();
  await tool("pen");
  // Across the text, the frame and the picture of the page, and one below them.
  await stroke([
    [60, 255],
    [250, 255],
    [500, 255],
  ]);
  await lift(500, 255);
  await stroke([
    [100, 600],
    [300, 600],
    [600, 600],
  ]);
  await lift(600, 600);
  await saved();

  await tool("eraser");
  await renewed(() => page.click("#more"));
  await page.waitForFunction(() => asked.length > 0);
  await page.waitForTimeout(300);
  const whole = await picture();
  const under = [await ink(80, 80, 300, 40), await ink(350, 200, 64, 40)];
  assert.ok(under.every((n) => n > 0));
  assert.ok(await ink(200, 590, 100, 20));

  // Fast: one event with two others in between, and nothing is left on the way.
  await event("pointerdown", 80, 95);
  await event("pointermove", 380, 225, {
    between: [
      [380, 95],
      [380, 160],
    ],
  });
  await event("pointermove", 380, 600);
  await event("pointermove", 150, 600);
  await frame();
  assert.equal(await ink(160, 590, 210, 20), 0, "gone before the pen is up");
  assert.ok(await ink(450, 590, 100, 20), "the rest of the line stays");
  assert.deepEqual(
    [await ink(80, 80, 300, 40), await ink(350, 200, 64, 40)],
    under,
    "text and picture stay",
  );
  assert.ok(await ink(296, 205, 8, 40), "the frame stays");
  assert.deepEqual(await marks(), [0, 0], "nothing is sent yet");
  await renewed(() => lift(150, 600));
  await saved();
  assert.deepEqual(await marks(), [1, 1]);
  assert.equal(await ink(160, 590, 210, 20), 0);
  await renewed(() => page.click("#undo"));
  assert.equal(await picture(), whole, "one undo brings everything back");
  await saved();

  // Given up halfway: by the pen for a palm, by a second finger, and by the browser.
  const finger = { pointerType: "touch", pointerId: 41 };
  // Until now there was a pen, so fingers do not count. A new tab does not know that.
  await page.reload();
  await sign(page);
  await open(page, "Note 005");
  await canvas.waitFor();
  await page.waitForSelector("#create:enabled");
  await tool("eraser");
  await page.waitForFunction(() => asked.length > 0);
  await page.waitForTimeout(300);
  const again = await picture();
  const wipe = async () => {
    await stroke(
      [
        [150, 600],
        [300, 600],
        [400, 600],
      ],
      finger,
    );
    assert.equal(await ink(160, 590, 210, 20), 0);
  };
  await wipe();
  await event("pointercancel", 400, 600, finger);
  assert.equal(await picture(), again);
  await wipe();
  await event("pointerdown", 500, 700, {
    ...finger,
    pointerId: 42,
    isPrimary: false,
  });
  assert.equal(await picture(), again);
  await wipe();
  await event("pointerdown", 500, 800);
  assert.equal(await picture(), again);
  await lift(500, 800);
  await page.waitForTimeout(600);
  await saved().catch(() => {});
  assert.deepEqual(await marks(), [0, 0]);

  // The other end of the pen, and its button, with another tool. What is below comes late.
  await tool("pen");
  for (const more of [{ buttons: 32 }, { button: 2, buttons: 2 }]) {
    await renewed(async () => {
      await page.click("#more");
      await page.click("#fit");
      await page.waitForTimeout(200);
      await page.click("#more");
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      globalThis.held = [];
      asked.length = 0;
    });
    await stroke(
      [
        [150, 600],
        [300, 600],
        [400, 600],
      ],
      more,
    );
    await page.waitForFunction(() => held.length === 1);
    assert.ok(await ink(160, 590, 210, 20));
    await page.evaluate(() => {
      held.forEach((send) => send());
      globalThis.held = undefined;
    });
    for (let i = 0; i < 60 && (await ink(160, 590, 210, 20)); i++)
      await page.waitForTimeout(50);
    assert.equal(await ink(160, 590, 210, 20), 0, "the whole way");
    assert.deepEqual(await page.evaluate(() => asked), ["only"]);
    await renewed(() => lift(400, 600, more));
    await saved();
    assert.deepEqual(await marks(), [0, 1]);
    await renewed(() => page.click("#undo"));
    assert.ok(await ink(160, 590, 210, 20));
    await page.waitForTimeout(1200);
    await saved();
  }

  // The lines of a PDF page are not ink.
  await page.click("#back");
  await open(page, "PDF");
  await canvas.waitFor();
  await tool("eraser");
  await page.waitForFunction(() => asked.includes("only"));
  await page.waitForTimeout(1000);
  const pdf = await picture();
  await stroke([
    [20, 20],
    [790, 500],
    [20, 1000],
  ]);
  assert.equal(await picture(), pdf);
  await lift(20, 1000);
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
