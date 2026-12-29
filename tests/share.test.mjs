// Making, updating, listing and ending share links, as somebody else sees them.
import assert from "node:assert/strict";
import { launch, open, sign, start, menu } from "./start.mjs";

const { url, tell, stop } = await start();
const browser = await launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 800 },
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const links = [];
  let sent = 0;
  page.on("request", (r) => {
    const all = r.url() + JSON.stringify(r.headers()) + r.postData();
    if (links.some((link) => all.includes(link.split(".").at(-1))))
      problems.push("The key was sent");
    if (r.method() === "PUT" && r.url().includes("/v1/objects/")) sent++;
  });
  const share = async (done = "#share-now:enabled") => {
    await page.click("#note-open:enabled");
    await page.click("#share-note");
    await page.waitForSelector(done);
  };
  const make = async () => {
    await page.click("#share-now");
    await page.waitForSelector("#share-copy");
    await page.waitForSelector("#share-now:enabled");
    links.push(await page.inputValue("#share-link"));
    return links.at(-1);
  };
  const guest = await browser.newContext();
  // What somebody without an account sees.
  const visit = async (link) => {
    const other = await guest.newPage();
    other.setDefaultTimeout(12000);
    await other.goto(url + "#" + link.split("#")[1]);
    return other;
  };

  await sign(page, url);
  await open(page, "Note 010");
  await page.waitForSelector("article canvas");
  await share();
  assert.equal(await page.inputValue("#share-days"), "30");
  assert.equal(await page.isVisible("#share-link"), false);
  const first = await make();
  assert.match(first, /^http:\/\/127\.0\.0\.1:\d+\/s#[0-9a-f]{32}\.[\w-]{43}$/);
  assert.match(await page.textContent("#share-until"), /30/);
  assert.equal(sent, 11);
  await page.click("#share-copy");
  await page.waitForSelector("#share-state[data-t=copied]");
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    first,
  );
  await page.click("#share-close");
  let other = await visit(first);
  await other.waitForSelector("article canvas");
  assert.equal(await other.textContent("#note-title"), "Note 010");
  assert.equal(await other.locator("article").count(), 10);
  await other.close();

  // The same link shows a newer copy, and keeps its address. The folder is nobody's business.
  await tell("write Note 010");
  await share();
  assert.equal(await page.inputValue("#share-link"), first);
  assert.equal(await make(), first);
  await page.click("#share-close");
  other = await visit(first);
  await other.waitForSelector("article canvas");
  assert.equal(
    await other.textContent("#note-title"),
    "Note 010 from the desktop",
  );
  await other.close();
  // The library code of the desktop opens it, with everything that is in it.
  const copy = await tell("open-link " + first);
  assert.equal("folder" in copy.manifest, false);
  assert.equal(copy.pages, 10);
  await open(page, "Bài tập");
  await share();
  const large = await make();
  await page.click("#share-close");
  assert.equal((await tell("open-link " + large)).pages, 200);

  // The whole PDF goes along, without being sent again.
  await open(page, "PDF");
  await share();
  sent = 0;
  const pdf = await make();
  assert.equal(sent, 11);
  await page.click("#share-close");
  assert.equal((await tell("open-link " + pdf)).bytes, 50 * 1024 * 1024);

  // Closing the window stops it, and no link is there.
  await open(page, "Note 020");
  await share();
  await page.route("**/v1/objects/*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  const stopped = page.waitForRequest((r) => r.url().includes("/v1/links"));
  await page.click("#share-now");
  await page.click("#share-close");
  // The list comes anyway, after what was on its way.
  assert.equal((await stopped).method(), "GET");
  await page.unrouteAll({ behavior: "wait" });

  // Without a connection it says so, and goes on after it.
  await share();
  assert.equal(await page.isVisible("#share-copy"), false);
  await page.route("**/v1/links/*", (route) => route.abort());
  await page.click("#share-now");
  await page.waitForSelector("#share-state[data-t=unreachable]");
  await page.unroute("**/v1/links/*");
  const last = await make();
  await page.click("#share-end");
  await page.waitForSelector("#share-now[data-t=createLink]:enabled");
  assert.equal(await page.isVisible("#share-link"), false);
  await page.click("#share-close");
  other = await visit(last);
  await other.waitForSelector("#link-state[data-t=linkEnded]");
  await other.close();

  // The list has them all, the newest first.
  await page.click("#links-open");
  await page.waitForSelector("#all-links li");
  const rows = await page.locator("#all-links li > span").allTextContents();
  assert.equal(rows.length, 3);
  assert.match(rows[0], /^PDF/);
  assert.match(rows[1], /^Bài tập/);
  await page.locator("#all-links li .bad").last().click();
  await page.waitForFunction(
    () => document.querySelectorAll("#all-links li").length === 2,
  );
  other = await visit(first);
  await other.waitForSelector("#link-state[data-t=linkEnded]");
  await page.click("#links-close");
  await menu(page, "#logout");
  await page.waitForSelector("#login");
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  stop();
}
