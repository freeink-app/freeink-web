// What other devices and a server in trouble do to an open tab.
import assert from "node:assert/strict";
import { launch, open, sign, start } from "./start.mjs";

const { url, tell, stop } = await start();
const browser = await launch();
try {
  const context = await browser.newContext({
    locale: "en-US",
    viewport: { width: 1280, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const canvas = "article:first-child canvas";
  const says = (id, key) => page.waitForSelector(`#${id}[data-t=${key}]`);
  // How many pixels are dark below a point of the page.
  const ink = (y) =>
    page.locator(canvas).evaluate((c, y) => {
      const { data } = c.getContext("2d").getImageData(400, y - 12, 1, 24);
      return data.filter((v, i) => i % 4 === 1 && v < 150).length;
    }, y);
  const shows = async (y) => {
    await page.waitForSelector(canvas);
    for (let i = 0; i < 150 && !(await ink(y)); i++)
      await page.waitForTimeout(50);
    assert.ok(await ink(y), "ink at " + y);
  };
  const line = async (y, between) => {
    // Only a page with a picture takes ink. A new picture may just take the place of the old one,
    // so this measures the page.
    await page.waitForSelector(canvas);
    const box = await page.locator("article:first-child").boundingBox();
    const at = (x) => [box.x + x, box.y + y];
    await page.mouse.move(...at(100));
    await page.mouse.down();
    await page.mouse.move(...at(560), { steps: 12 });
    await between?.();
    await page.mouse.up();
  };
  const write = async (y) => {
    if ((await page.getAttribute("#pen", "aria-pressed")) !== "true")
      await page.click("#pen");
    await page.waitForSelector("#pen[aria-pressed=true]");
    await line(y);
  };
  const look = () => page.evaluate(() => dispatchEvent(new Event("focus")));
  const make = async (name) => {
    await page.click("#create:enabled");
    await page.fill("#name", name);
    await page.click("#ask .primary");
    // Until then it is still the canvas of the note before.
    await page.waitForSelector(`#note-title >> text="${name}"`);
    await page.waitForSelector(canvas);
    await page.waitForSelector("#append:enabled");
  };
  // Goes back to a working server, and forgets the ink that it refused.
  const giveUp = async (expected) => {
    await page.click("#give-up");
    assert.deepEqual(await page.locator("#lost li").allTextContents(), [
      expected,
    ]);
    await page.click("#lose-now");
  };
  await sign(page, url);

  // The desktop reads what was written here, and this tab shows what the desktop writes.
  await open(page, "Note 007");
  await page.waitForSelector(canvas);
  await page.click("#pen");
  await page.click("[data-name=red]");
  await page.click("[data-name=thick]");
  await write(400);
  await says("message", "saved");
  await page.click("#highlighter");
  await page.click("#pen");
  assert.equal(
    await page.getAttribute("[data-name=red]", "aria-pressed"),
    "true",
  );
  const read = await tell("read Note 007");
  assert.equal(read.pages.length, 10);
  const { items } = read.pages[0];
  assert.deepEqual(
    items.map((item) => item.kind),
    ["text", "shape", "image", "stroke"],
  );
  assert.equal(items[3].color, "#db464c");
  assert.equal(items[3].width, 6);
  await tell("write Note 007");
  assert.equal(await ink(500), 0);
  // Not while somebody writes, and not over what is not saved yet.
  let told = false;
  await page.route("**/v1/changes?*", async (route) => {
    await page.waitForTimeout(500);
    await route.continue();
    told = true;
  });
  await look();
  await line(440, async () => {
    await page.waitForTimeout(1000);
    assert.ok(told);
    assert.ok(await ink(440));
    assert.equal(await ink(500), 0);
    assert.equal(await page.textContent("#note-title"), "Note 007");
  });
  await page.unroute("**/v1/changes?*");
  await shows(500);
  await says("message", "saved");
  await shows(440);
  await page.waitForSelector("text=Note 007 from the desktop >> nth=1");
  assert.equal(
    await page.textContent("#note-title"),
    "Note 007 from the desktop",
  );
  // What neither of them knows is still there.
  await open(page, "Bài tập");
  await page.waitForSelector(canvas);
  await write(600);
  await says("message", "saved");
  const { raw } = await tell("read Bài tập");
  assert.deepEqual(raw.futurePage, { keep: true });
  assert.deepEqual(raw.items[0].futurePen, [1, 2]);
  assert.equal(raw.items.length, 3);

  // A deleted note says so. Ink for it goes into a copy with its name, in its folder.
  await open(page, "Note 008");
  await page.waitForSelector(canvas);
  await tell("delete Note 008");
  await look();
  await says("hint", "deleted");
  assert.equal(await page.locator("article").count(), 0);
  await open(page, "Note 009");
  await page.waitForSelector(canvas);
  await tell("delete Note 009");
  await write(420);
  await says("status", "copy");
  await shows(420);
  const copy = "Note 009 (other version)";
  assert.equal(await page.textContent("#note-title"), copy);
  await page.waitForSelector("nav [aria-current] >> text=Home");
  // A page for a deleted note has nothing to lose.
  await tell("delete " + copy);
  await page.click("#append:enabled");
  await says("status", "gone");
  await page.waitForSelector("#create:enabled");

  // Each failure has words of its own, reading goes on, and giving up asks first.
  await make("Full");
  await tell("full");
  await write(300);
  await says("message", "full");
  await open(page, "Note 011");
  await page.waitForSelector(canvas);
  await open(page, "Full");
  await shows(300);
  await page.click("#give-up");
  assert.ok(await page.locator("#keep").evaluate((b) => b.matches(":focus")));
  await page.keyboard.press("Enter");
  await shows(300);
  await page.click("#retry");
  await says("message", "full");
  await tell("room");
  await page.click("#retry");
  await says("message", "saved");
  const failures = [
    ["large", 413, "too_large"],
    ["refused", 400, "invalid"],
  ];
  for (const [key, status, error] of failures) {
    await page.route(
      "**/v1/push",
      (route) => route.fulfill({ status, json: { error, message: "" } }),
      { times: 1 },
    );
    await write(340);
    await says("message", key);
    await giveUp("Full, Page 1");
    await page.waitForSelector("#append:enabled");
    await page.waitForFunction(
      () => document.querySelector("article[data-ready] canvas") !== null,
    );
    await shows(300);
    assert.equal(await ink(340), 0);
  }

  // A server that came back from a backup gets again what it lost, without a second version.
  await make("Backup");
  await write(200);
  await says("message", "saved");
  await tell("backup");
  await write(260);
  await says("message", "saved");
  await tell("restore");
  await look();
  await says("status", "restored");
  await says("message", "saved");
  await write(320);
  await says("message", "saved");
  const restored = await tell("read Backup");
  assert.deepEqual(
    restored.pages[0].items.map((item) => Math.round(item.points[0].y)),
    [200, 260, 320],
  );

  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
