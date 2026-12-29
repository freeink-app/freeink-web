// Shapes, texts, pictures and what is selected, and what the desktop makes of them.
import assert from "node:assert/strict";
import { launch, open, sign, start, menu } from "./start.mjs";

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
  const canvas = page.locator("article:first-child canvas");
  const layers = page.locator(".layer");
  await sign(page, url);
  await page.waitForSelector("#create:enabled");
  await page.click("#create");
  await page.fill("#name", "Objects");
  await page.selectOption("#paper", "blank");
  await page.keyboard.press("Enter");
  await canvas.waitFor();
  const at = async (x, y) => {
    const box = await canvas.boundingBox();
    const scale = box.width / 816;
    return [box.x + x * scale, box.y + y * scale];
  };
  const drag = async (...points) => {
    await page.mouse.move(...(await at(...points[0])));
    await page.mouse.down();
    for (const p of points.slice(1))
      await page.mouse.move(...(await at(...p)), { steps: 5 });
    await page.mouse.up();
  };
  const tap = async (x, y) => page.mouse.click(...(await at(x, y)));
  // Some browsers give the mouse whole pixels only.
  const near = (is, wanted) =>
    is.forEach((n, i) => assert.ok(Math.abs(n - wanted[i]) < 2, String(is)));
  const saved = async () => {
    await page.waitForSelector("#message[data-t=saved]");
    await page.waitForFunction(() => !document.querySelector(".late"));
  };
  const tool = async (id) => {
    await page.click("#" + id);
    await page.waitForSelector(`#${id}[aria-pressed=true]`);
  };
  const items = async () => (await tell("read Objects")).pages[0].items;
  // Whether there is something dark or colored in this part of the page.
  const inked = (x, y, w, h) =>
    canvas.evaluate(
      (c, [x, y, w, h]) => {
        const n = c.width / 816;
        const { data } = c
          .getContext("2d")
          .getImageData(x * n, y * n, w * n, h * n);
        return data.some((v, i) => i % 4 < 3 && v < 160);
      },
      [x, y, w, h],
    );

  await tool("shape");
  await page.selectOption("#shape-kind", "rect");
  await drag([100, 100], [250, 200]);
  await saved();
  assert.ok(await inked(90, 140, 20, 20));
  await tool("text");
  await tap(100, 300);
  await page.keyboard.type("Tiếng Việt");
  // Another tool finishes the text.
  await tool("select");
  await saved();
  let all = await items();
  assert.deepEqual(
    all.map((i) => i.kind),
    ["shape", "text"],
  );
  assert.equal(all[0].shape, "rect");
  near([all[0].x, all[0].y2], [100, 200]);
  assert.equal(all[1].text, "Tiếng Việt");
  assert.ok(await inked(100, 285, 100, 40));

  // A tap on the text opens it again.
  await tool("text");
  await tap(130, 300);
  await page.waitForFunction(
    () => document.querySelector(".layer textarea")?.value === "Tiếng Việt",
  );
  await page.fill(".layer textarea", "Bài 1\nBài 2");
  await page.keyboard.press("Escape");
  await saved();
  all = await items();
  assert.equal(all.length, 2);
  assert.equal(all[1].text, "Bài 1\nBài 2");

  // A line around the rectangle takes it, and nothing else.
  await tool("select");
  await drag([60, 60], [300, 60], [300, 240], [60, 240], [60, 70]);
  await page.waitForSelector(".selection");
  await drag([170, 150], [370, 550]);
  await saved();
  assert.ok(await inked(290, 540, 20, 20));
  assert.equal(await inked(90, 140, 20, 20), false);
  await page.keyboard.press("ArrowRight");
  await saved();
  all = await items();
  near([all[0].x, all[0].y, all[0].x2], [308, 500, 458]);
  assert.equal(all[1].text, "Bài 1\nBài 2");
  await page.keyboard.press("Delete");
  await saved();
  assert.equal((await items()).length, 1);
  assert.equal(await inked(290, 540, 40, 20), false);
  for (const [button, count] of [
    ["undo", 2],
    ["redo", 1],
    ["undo", 2],
  ]) {
    await page.click(`#${button}:enabled`);
    await saved();
    await page.waitForSelector("#undo:enabled");
    all = await items();
    assert.equal(all.length, count);
  }
  assert.equal(all[0].kind, "shape");

  // A picture is a file of its own, so a line beside it sends little.
  const png = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 400;
      const g = c.getContext("2d");
      const noise = g.createImageData(400, 400);
      for (let i = 0; i < noise.data.length; i++)
        noise.data[i] = i % 4 === 3 ? 255 : Math.random() * 120;
      g.putImageData(noise, 0, 0);
      return c.toDataURL("image/png").split(",")[1];
    }),
    "base64",
  );
  assert.ok(png.length > 100_000);
  const pushed = page.waitForResponse((r) => r.url().endsWith("/v1/push"));
  await page.setInputFiles("#image-file", {
    name: "photo.png",
    mimeType: "image/png",
    buffer: png,
  });
  await pushed;
  await saved();
  await page.waitForSelector("#select[aria-pressed=true]");
  let read = await tell("read Objects");
  let picture = read.pages[0].items.at(-1);
  assert.match(picture.src, /^data:image\/png;base64,/);
  assert.match(read.raw.items.at(-1).src, /^data:image\/png;base64,@picture-/);
  assert.deepEqual([picture.w, picture.h], [400, 400]);
  assert.ok(await inked(400, picture.y + 200, 20, 20));
  let most = 0;
  const bodies = [];
  page.on("request", (r) => {
    if (r.method() === "PUT")
      most = Math.max(most, r.postDataBuffer()?.length ?? 0);
  });
  page.on("response", (r) => {
    if (r.request().method() === "GET" && r.url().includes("/v1/objects/"))
      bodies.push(r.body());
  });
  await tap(408, picture.y + 200);
  await page.waitForSelector(".selection i");
  await drag(
    [picture.x + 400, picture.y + 400],
    [picture.x + 200, picture.y + 200],
  );
  await saved();
  ({ pages: read } = await tell("read Objects"));
  picture = read[0].items.at(-1);
  assert.ok(Math.abs(picture.w - 200) < 4 && picture.w === picture.h);
  assert.ok(most > 0 && most < 20_000, String(most));
  // Only the small manifest came back, not the picture.
  for (const body of await Promise.all(bodies))
    assert.ok(body.length < 20_000, String(body.length));

  await page.setInputFiles("#image-file", {
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from("nothing"),
  });
  await page.waitForSelector("#status[data-t=badPicture]");

  // What is typed when the note is closed is not lost, and nothing stays over the page.
  await tool("text");
  await page.click("#dismiss");
  await tap(60, 700);
  await page.waitForSelector(".layer textarea:focus");
  await page.keyboard.type("Last");
  await open(page, "Note 010");
  await canvas.waitFor();
  assert.equal(await layers.count(), 0);
  await page.waitForSelector("#message[data-t=saved]");
  assert.equal((await items()).at(-1).text, "Last");

  // What a newer program wrote beside a line stays when the line is moved.
  await open(page, "Bài tập");
  await canvas.waitFor();
  await tool("select");
  await drag([60, 40], [340, 40], [340, 180], [60, 180], [60, 50]);
  await page.waitForSelector(".selection");
  // A line above the page tells that something is missing, and moves the canvas down.
  const frame = await page.locator(".selection").boundingBox();
  assert.ok(Math.abs(frame.y - (await at(0, 53))[1]) < 12);
  await page.keyboard.press("ArrowDown");
  await page.waitForSelector("#message[data-t=saved]");
  const { raw } = await tell("read Bài tập");
  assert.deepEqual(raw.futurePage, { keep: true });
  assert.deepEqual(raw.items[0].futurePen, [1, 2]);
  assert.equal(raw.items[0].points[0].y, 120);
  await menu(page, "#logout");
  await page.waitForSelector("#login");
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
