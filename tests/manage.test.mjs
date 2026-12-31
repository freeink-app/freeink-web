// Names, folders, papers, pages and deleted notes, and what the desktop app makes of them.
import assert from "node:assert/strict";
import { launch, open, sign, start, visit } from "./start.mjs";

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
  const saved = async () => {
    await says("message", "saved");
    await page.waitForSelector("#create:enabled");
  };
  const ids = () =>
    page
      .locator("article")
      .evaluateAll((all) => all.map((c) => c.dataset.page));
  const pick = async (menu, item) => {
    await page.click(`#${menu}:enabled`);
    await page.click("#" + item);
  };
  const done = () => page.click("#done");
  const write = async (y, sheet = "article:first-child") => {
    if ((await page.getAttribute("#pen", "aria-pressed")) !== "true")
      await page.click("#pen");
    await page.waitForSelector("#pen[aria-pressed=true]");
    // Only a page with a picture takes ink. A new picture may just take the place of the old one,
    // so this measures the page.
    await page.waitForSelector(sheet + " canvas");
    const box = await page.locator(sheet).boundingBox();
    await page.mouse.move(box.x + 100, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + 560, box.y + y, { steps: 12 });
    await page.mouse.up();
  };
  const template = (name) =>
    page.waitForSelector(`${canvas}[data-template='"${name}"']`);
  await visit(page, url);
  await page.waitForSelector("#login .trial >> text=Trial version");
  await sign(page);
  await page.click("#menu-open");
  await page.waitForSelector("#app-menu .trial >> text=the safer choice");
  await page.keyboard.press("Escape");

  // A new note has the chosen paper, and so has the page that is added.
  await page.click("#create:enabled");
  await page.fill("#name", "   ");
  await done();
  assert.ok(await page.isVisible("#ask"));
  await page.fill("#name", "Physics");
  await page.selectOption("#paper", "graph");
  await page.selectOption("#side", "landscape");
  await page.keyboard.press("Tab");
  await done();
  await template("graph");
  await page.click("#append:enabled");
  await page.waitForSelector("article:nth-child(2) canvas[data-height='576']");
  await saved();

  // Rename and move, also into a folder that is new.
  await pick("note-open", "rename");
  assert.equal(await page.inputValue("#name"), "Physics");
  await page.fill("#name", " Vật lý ");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#note-title >> text=Vật lý");
  await saved();
  await pick("note-open", "move-note");
  await page.selectOption("#folder", "+");
  await page.fill("#folder-name", "Lớp 11");
  await done();
  await page.waitForSelector("nav [aria-current] >> text=Lớp 11");
  await saved();
  let read = await tell("read Vật lý");
  assert.equal(read.folder, "Lớp 11");
  assert.equal(read.pages.length, 2);
  for (const p of read.pages) {
    assert.equal(p.template, "graph");
    assert.equal(p.landscape, true);
  }
  await pick("note-open", "move-note");
  await page.selectOption("#folder", "-");
  await done();
  await saved();
  assert.equal((await tell("read Vật lý")).folder, null);

  // What the web does not know in a page stays, and paper can be undone.
  await open(page, "Bài tập");
  await template("ruled");
  await pick("page-open", "set-paper");
  await page.selectOption("#paper", "dots");
  await page.selectOption("#side", "landscape");
  await done();
  await template("dots");
  await saved();
  read = await tell("read Bài tập");
  assert.equal(read.raw.template, "dots");
  assert.equal(read.raw.landscape, true);
  assert.deepEqual(read.raw.futurePage, { keep: true });
  await page.click("#undo:enabled");
  await template("ruled");
  await saved();
  read = await tell("read Bài tập");
  assert.ok(!("landscape" in read.raw));
  // Ink near the bottom keeps the page upright.
  await write(700);
  await saved();
  await pick("page-open", "set-paper");
  await page.selectOption("#side", "landscape");
  await done();
  await says("status", "tooLow");
  await saved();
  assert.ok(!("landscape" in (await tell("read Bài tập")).raw));
  await open(page, "PDF");
  await page.waitForSelector(canvas);
  await pick("page-open", "set-paper");
  await page.selectOption("#paper", "dots");
  await done();
  await says("status", "paperOfPdf");

  // Pages change their places, and go.
  await open(page, "Note 012");
  await page.waitForSelector(canvas);
  const before = await ids();
  await pick("page-open", "move-page");
  await page.fill("#number", "3");
  await done();
  const moved = [before[1], before[2], before[0], ...before.slice(3)];
  await page.waitForFunction(
    (id) => document.querySelector("article").dataset.page === id,
    moved[0],
  );
  assert.deepEqual(await ids(), moved);
  await saved();
  await page.waitForFunction(() =>
    document.querySelector("#place").textContent.startsWith("3 "),
  );
  await pick("page-open", "remove-page");
  assert.equal(await page.textContent("#ask-title"), "Delete page 3");
  assert.ok(await page.locator("#cancel").evaluate((b) => b.matches(":focus")));
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("article").count(), 10);
  await pick("page-open", "remove-page");
  await done();
  await page.waitForFunction(
    () => document.querySelectorAll("article").length === 9,
  );
  await saved();
  read = await tell("read Note 012");
  const left = moved.filter((id) => id !== before[0]);
  assert.deepEqual(read.manifest.pages, left);
  assert.equal(read.pages.length, 9);

  // Nobody deletes what another device wrote and they have not seen.
  await page.locator(canvas).scrollIntoViewIfNeeded();
  await page.locator("#scroll").evaluate((s) => s.scrollTo(0, 0));
  await tell("write Note 012");
  await pick("page-open", "remove-page");
  await done();
  await says("status", "changed");
  await page.waitForSelector("#note-title >> text=Note 012 from the desktop");
  assert.equal(await page.locator("article").count(), 9);
  await tell("write Note 013");
  await open(page, "Note 014");
  await page.waitForSelector(canvas);
  await tell("write Note 014");
  await pick("note-open", "remove-note");
  await done();
  await says("status", "changed");
  assert.ok((await tell("titles")).includes("Note 014 from the desktop"));

  // A page is deleted on one side while the other writes on it, and neither knows yet. The page
  // stays with what was written, whichever side is first.
  const look = () => page.evaluate(() => dispatchEvent(new Event("focus")));
  const strokes = (page) => page.items.filter((i) => i.kind === "stroke");
  await open(page, "Note 016");
  await page.waitForSelector(canvas);
  let whole = await ids();
  await tell("write-offline Note 016");
  await pick("page-open", "remove-page");
  await done();
  await page.waitForFunction(
    () => document.querySelectorAll("article").length === 9,
  );
  await saved();
  read = await tell("read Note 016 from the desktop");
  assert.deepEqual(read.manifest.pages, whole);
  assert.equal(strokes(read.pages[0]).length, 1);
  await look();
  await page.waitForSelector("#note-title >> text=Note 016 from the desktop");
  assert.deepEqual(await ids(), whole);

  // There the page goes and the next one changes. Here both get ink.
  await open(page, "Note 017");
  await page.waitForSelector(canvas);
  whole = await ids();
  await tell("remove-page-offline Note 017");
  await write(200);
  await saved();
  const second = "article:nth-child(2)";
  await page.waitForSelector(second + " canvas");
  await page.locator(second).evaluate((c) => c.scrollIntoView());
  await write(200, second);
  await saved();
  read = await tell("read Note 017 from the desktop");
  assert.deepEqual(read.manifest.pages, whole);
  assert.equal(strokes(read.pages[0]).length, 1);
  assert.equal(strokes(read.pages[1]).length, 2);
  await look();
  await page.waitForSelector("#note-title >> text=Note 017 from the desktop");
  assert.deepEqual(await ids(), whole);

  // The server has the deletion already. Ink for that page goes into a copy.
  await open(page, "Note 018");
  await page.waitForSelector(canvas);
  whole = await ids();
  await tell("remove-page-offline Note 018");
  await tell("titles");
  await write(200);
  await says("status", "copy");
  await saved();
  read = await tell("read Note 018 from the desktop");
  assert.deepEqual(read.manifest.pages, whole.slice(1));
  assert.equal(strokes(read.pages[0]).length, 1);
  read = await tell("read Note 018 from the desktop (other version)");
  assert.equal(read.pages.length, 1);
  assert.equal(strokes(read.pages[0]).length, 1);

  // A name from here and ink from there go together.
  await open(page, "Note 015");
  await page.waitForSelector(canvas);
  await tell("write Note 015");
  await pick("note-open", "rename");
  await page.fill("#name", "Mine");
  await done();
  await page.waitForSelector("#note-title >> text=Mine");
  assert.equal((await tell("read Mine")).pages[0].items.length, 4);

  // The answer to a deletion gets lost. Trying again is no second deletion.
  await open(page, "Vật lý");
  await page.waitForSelector(canvas);
  await write(200);
  await saved();
  await page.route(
    "**/v1/push",
    async (r) => {
      await r.fetch();
      await r.abort();
    },
    { times: 1 },
  );
  await pick("note-open", "remove-note");
  await done();
  await says("message", "offline");
  await page.click("#retry");
  await says("status", "noteRemoved");
  await page.waitForSelector("section", { state: "hidden" });
  assert.ok(await page.isHidden("#note-open"));
  assert.equal(await page.locator("nav button >> text=Vật lý").count(), 0);
  assert.ok(!(await tell("titles")).includes("Vật lý"));

  // It comes back with its pages, also on the desktop, and one with a large file, too.
  const restore = async (title) => {
    await page.click("#trash-open:enabled");
    await page.click(`#deleted li:has-text("${title}") button`);
    await says("status", "restoredNote");
    await page.waitForSelector(canvas);
    await saved();
    assert.equal(await page.textContent("#note-title"), title);
  };
  await restore("Vật lý");
  read = await tell("read Vật lý");
  assert.equal(read.pages.length, 2);
  assert.equal(read.pages[0].items.length, 1);
  await open(page, "PDF");
  await page.waitForSelector(canvas);
  await pick("note-open", "remove-note");
  await done();
  await says("status", "noteRemoved");
  await restore("PDF");
  assert.equal((await tell("read PDF")).folder, "School");
  // A Word note cannot be shown, but it can be named.
  await open(page, "Word");
  await pick("note-open", "move-note");
  await page.selectOption("#folder", "/Home");
  await done();
  await page.waitForSelector("nav [aria-current] >> text=Word · Home");

  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
