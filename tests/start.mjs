import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

// A server of its own for each test file, so that they can run at the same time.
export async function start() {
  const server = spawn("target/debug/web-demo", ["--test"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: server.stdout });
  const ended = new AbortController();
  lines.once("close", () => ended.abort());
  const line = async () => {
    const signal = AbortSignal.any([ended.signal, AbortSignal.timeout(60000)]);
    return String((await once(lines, "line", { signal }))[0]);
  };
  const url = await line();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  return {
    url,
    // What happens elsewhere: see demo/src/elsewhere.rs.
    async tell(command) {
      const answer = line();
      server.stdin.write(command + "\n");
      return JSON.parse(await answer);
    },
    stop: () => server.kill("SIGINT"),
  };
}

export const launch = (engine = chromium) =>
  engine.launch(
    engine === chromium && !process.env.GITHUB_ACTIONS
      ? { channel: process.env.EDGE ? "msedge" : "chrome" }
      : {},
  );

// The page asks for news every minute. In a slow run that came in the middle of a test, so here it
// happens only when a test calls `aMinuteLater`.
export async function visit(page, url) {
  await page.addInitScript(() => {
    globalThis.setInterval = (work) => (globalThis.aMinuteLater = work);
  });
  await page.goto(url);
}

export async function sign(page, url) {
  if (url) await visit(page, url);
  await page.fill("#user", "demo");
  await page.fill("#password", "made-up-password");
  await page.click("#enter");
  await page.waitForSelector("nav button");
}

export const open = (page, name) =>
  page.locator("nav button").filter({ hasText: name }).click();

// The buttons of the menu stand in the bar itself while there are only a few.
export async function menu(page, id) {
  if (await page.isVisible("#menu-open")) await page.click("#menu-open");
  await page.click(id);
}
