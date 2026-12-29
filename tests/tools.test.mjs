// The tools that the desktop has as well: erasing whole things, a square lasso, pencil, dashes,
// all shapes, own colors and widths, and a copy of what is selected.
import assert from "node:assert/strict";
import { launch, open, sign, start } from "./start.mjs";

const { url, tell, stop } = await start();
const browser = await launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1300, height: 1000 },
  });
  page.setDefaultTimeout(12000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const canvas = page.locator("article:first-child canvas");
  await sign(page, url);
  await page.waitForSelector("#create:enabled");
  await page.click("#create");
  await page.fill("#name", "Tools");
  await page.selectOption("#paper", "blank");
  await page.keyboard.press("Enter");
  await canvas.waitFor();
  const at = async (x, y) => {
    // In one step, because a new picture of the page can take the place of the canvas.
    const box = await page.evaluate(() => {
      const c = document.querySelector("article:first-child canvas");
      const { x, y, width } = c.getBoundingClientRect();
      return { x, y, width };
    });
    return [box.x + (x * box.width) / 816, box.y + (y * box.width) / 816];
  };
  const press = async (...points) => {
    await page.mouse.move(...(await at(...points[0])));
    await page.mouse.down();
    for (const p of points.slice(1))
      await page.mouse.move(...(await at(...p)), { steps: 8 });
  };
  const drag = async (...points) => {
    await press(...points);
    await page.mouse.up();
  };
  const saved = async () => {
    await page.waitForSelector("#message[data-t=saved]");
    await page.waitForFunction(() => !document.querySelector(".late"));
  };
  const tool = async (id) => {
    await page.click("#" + id);
    await page.waitForSelector(`#${id}[aria-pressed=true]`);
  };
  const items = async () => (await tell("read Tools")).pages[0].items;
  const set = (id, value) =>
    page.$eval(
      id,
      (input, value) => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      },
      value,
    );
  const inked = (x, y, w, h) =>
    canvas.evaluate(
      (c, area) => {
        const [x, y, w, h] = area.map((v) => Math.round((v * c.width) / 816));
        const { data } = c.getContext("2d").getImageData(x, y, w, h);
        return data.some((v, i) => i % 4 < 3 && v < 160);
      },
      [x, y, w, h],
    );
  const until = async (is, ...area) => {
    for (let i = 0; i < 60 && (await inked(...area)) !== is; i++)
      await page.waitForTimeout(50);
    assert.equal(await inked(...area), is);
  };

  // Pencil, dashes, an own color and an own width.
  await page.keyboard.press("k");
  await page.waitForSelector("#pencil[aria-pressed=true]");
  await drag([100, 100], [400, 100]);
  await tool("pen");
  await page.keyboard.press("d");
  await page.waitForSelector("#dashed[aria-pressed=true]");
  await set("#color", "#123456");
  await set("#width", "10");
  await page.keyboard.press("]");
  await drag([100, 160], [400, 160]);
  await saved();
  let all = await items();
  assert.deepEqual(
    all.map((i) => [i.tool, !!i.dashed, i.color, i.width]),
    [
      ["pencil", false, "#262e3a", 3],
      ["pen", true, "#123456", 12],
    ],
  );

  // Every shape is drawn and saved. The first is a dashed one.
  await tool("shape");
  const shapes = await page
    .locator("[data-shape]")
    .evaluateAll((all) => all.map((b) => b.dataset.shape));
  assert.equal(shapes.length, 15);
  for (const [n, name] of shapes.entries()) {
    await page.click(`[data-shape="${name}"]`);
    const x = 60 + (n % 5) * 140,
      y = 240 + Math.floor(n / 5) * 110;
    await drag([x, y], [x + 90, y + 70]);
    if (!n) await page.keyboard.press("d");
  }
  await saved();
  for (let n = 0; n < 15; n++)
    await until(true, 55 + (n % 5) * 140, 235 + ((n / 5) | 0) * 110, 100, 80);
  all = await items();
  assert.equal(all.length, 17);
  assert.deepEqual(
    all.slice(2).map((i) => !!i.dashed),
    shapes.map((_, n) => !n),
  );
  assert.equal(all[2 + shapes.indexOf("Rectangle")].shape, "rect");

  // The eraser for whole things takes a line while it is still pressed, and one step brings it back.
  await tool("eraser");
  await page.click("[data-kind=whole]");
  assert.ok(await page.isHidden("#sizes"));
  await press([250, 60], [250, 130]);
  await until(false, 100, 90, 300, 20);
  assert.ok(await inked(100, 150, 300, 20));
  await page.mouse.up();
  await saved();
  assert.deepEqual(
    (await items()).map((i) => i.id),
    all.slice(1).map((i) => i.id),
  );
  await page.click("#undo:enabled");
  await saved();
  assert.deepEqual(await items(), all);
  // Shapes go as well, and nothing goes where there is nothing.
  await drag([700, 700], [760, 760]);
  await drag([60 + 45, 340], [60 + 45, 360]);
  await saved();
  all = await items();
  assert.equal(all.length, 16);

  // What the other eraser cut in two is taken one piece at a time.
  await page.click("[data-kind=part]");
  await set("#width", "40");
  await drag([250, 70], [250, 130]);
  await saved();
  await until(false, 238, 95, 24, 10);
  assert.equal((await items())[0].erasures[0].width, 40);
  await page.click("[data-kind=whole]");
  await drag([150, 85], [150, 115]);
  await saved();
  await until(false, 95, 95, 130, 10);
  assert.ok(await inked(300, 95, 80, 10));
  await page.click("#undo:enabled");
  await until(true, 100, 95, 100, 10);
  await saved();

  // Two corners are enough for the square lasso. The copy lies beside it and is selected.
  await tool("select");
  await page.click("[data-kind=square]");
  await drag([80, 80], [430, 190]);
  await page.waitForSelector(".selection");
  const before = await items();
  await page.click("[data-t=duplicate]");
  await saved();
  all = await items();
  assert.equal(all.length, before.length + 2);
  const copy = all.at(-1);
  assert.equal(new Set(all.map((i) => i.id)).size, all.length);
  assert.equal(copy.color, "#123456");
  assert.ok(
    Math.abs(copy.points[0].y - before[1].points[0].y - 18) < 0.01,
    "beside it",
  );
  await page.waitForSelector(".selection");
  await page.keyboard.press("Delete");
  await saved();
  assert.deepEqual(await items(), before);
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
