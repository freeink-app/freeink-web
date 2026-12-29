// A share link: without an account, and nobody hears of its key.
import assert from "node:assert/strict";
import { launch, open, sign, start } from "./start.mjs";

const { url, tell, stop } = await start();
const browser = await launch();
try {
  const link = await tell("share Note 010");
  const address = link.split("#")[1],
    key = link.split(".").at(-1);
  const context = await browser.newContext({
    viewport: { width: 390, height: 800 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const problems = [];
  let asked = 0;
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    const sent = r.url() + JSON.stringify(r.headers()) + r.postData();
    if (sent.includes(key)) problems.push("The key was sent");
    if (r.headers().authorization) problems.push("A token was sent");
    if (!r.url().startsWith(url) || r.method() !== "GET")
      problems.push(r.method() + " " + r.url());
    if (pathname.startsWith("/v1/")) {
      asked++;
      if (!pathname.startsWith("/v1/shared/")) problems.push(pathname);
    }
  });
  const state = (key) => page.waitForSelector(`#link-state[data-t=${key}]`);
  const paste = async (text) => {
    await page.fill("#link", text);
    await page.click("#open-link");
  };
  const first = page.locator("article:first-child canvas");
  const dark = (y) =>
    first.evaluate((c, y) => {
      const g = c.getContext("2d");
      const at = (n) => Math.round((n * c.width) / 816);
      const { data } = g.getImageData(at(300), at(y) - 4, 1, 8);
      return data.some((v, i) => i % 4 === 0 && v < 120);
    }, y);

  // Pasted on the sign-in page. What is no link of this server never leaves the page.
  await page.goto(url);
  await paste("hello");
  await state("linkIncomplete");
  await paste(link.slice(0, -1));
  await state("linkIncomplete");
  await paste("https://notes.example.org/s#" + address);
  await state("linkElsewhere");
  assert.equal(asked, 0);
  await paste("  " + link + "\n");
  await first.waitFor();
  assert.equal(await page.textContent("#note-title"), "Note 010");
  assert.equal(await page.locator("article").count(), 10);
  assert.ok(!(await dark(500)));
  await page.waitForSelector("#message[data-t=visiting]");
  // Only the pages in sight and their neighbors were fetched.
  assert.ok(asked < 9, String(asked));
  for (const id of "tools append page-open note-open back create login visit"
    .split(" ")
    .map((id) => "#" + id))
    assert.equal(await page.isVisible(id), false, id);
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= 390),
  );

  // The owner sends another copy: what is still to be fetched is the new one.
  await tell("write Note 010");
  await tell("share Note 010 from the desktop");
  await page.locator("article:last-child").scrollIntoViewIfNeeded();
  await page.locator("article:last-child canvas").waitFor();
  await page.locator("article:first-child").scrollIntoViewIfNeeded();
  await page.waitForFunction(
    () =>
      document.querySelector("#note-title").textContent ===
      "Note 010 from the desktop",
  );
  await first.waitFor();
  assert.ok(await dark(500));

  // Without a connection it waits, and goes on by itself.
  await context.setOffline(true);
  await page.waitForSelector("#message[data-t=away]");
  await context.setOffline(false);
  await page.waitForSelector("#message[data-t=visiting]");

  // The address of the page is enough, and a closed link is out of it.
  await page.goto("about:blank");
  await page.goto(url + "#" + address);
  await first.waitFor();
  await page.click("#logout");
  await page.waitForSelector("#login");
  assert.equal(page.url(), url);
  assert.equal(await page.locator("article").count(), 0);

  // What strangers send: contents that nobody can show, and nothing from elsewhere is loaded.
  await paste(await tell("share Unknown"));
  await page.waitForSelector("article:first-child[data-ready]");
  for (const i of [2, 3, 4]) {
    const card = page.locator(`article:nth-child(${i})`);
    await card.evaluate((c) => c.scrollIntoView());
    await card.locator("span[data-t=page]").waitFor();
  }
  await page.click("#logout");
  const [word, bomb, twice] = await tell("bad-links");
  await paste(word);
  await page.waitForSelector("#hint[data-t=word]");
  await page.click("#logout");
  await paste(bomb);
  await page.waitForSelector("article span[data-t=page]");
  await page.click("#logout");
  await paste(twice);
  await state("linkBad");

  // Another link in the same tab, then the owner ends it.
  const pdf = await tell("share PDF");
  await page.goto(url + "#" + pdf.split("#")[1]);
  await first.waitFor();
  assert.equal(await page.textContent("#note-title"), "PDF");
  await tell("end PDF");
  await page.locator("article:last-child").scrollIntoViewIfNeeded();
  await state("linkEnded");
  assert.equal(await page.locator("article").count(), 0);
  await page.reload();
  await state("linkEnded");
  assert.ok(
    await page.evaluate(() => !localStorage.length && !sessionStorage.length),
  );
  assert.deepEqual(problems, []);

  // Whoever is signed in keeps the notes that are open.
  const mine = await context.newPage();
  await mine.setViewportSize({ width: 1200, height: 800 });
  await sign(mine, url);
  await open(mine, "Note 020");
  await mine.waitForSelector("article canvas");
  await mine.evaluate((hash) => (location.hash = hash), address);
  await mine.waitForSelector("#status[data-t=linkLater]");
  assert.equal(mine.url(), url);
  assert.equal(await mine.textContent("#note-title"), "Note 020");
  await mine.click("#logout");
  await mine.waitForSelector("#login");
} finally {
  await browser.close();
  stop();
}
