import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright-core";

// A server of its own for each test file, so that they can run at the same time.
export async function start() {
  const server = spawn("target/debug/web-demo", ["--test"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const line = async () => String((await once(server.stdout, "data"))[0]);
  const url = (await line()).trim();
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  return {
    url,
    // What happens elsewhere: see `seed` in demo/src/main.rs.
    async tell(command) {
      const answer = line();
      server.stdin.write(command + "\n");
      assert.equal((await answer).trim(), "ready");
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

export async function sign(page, url) {
  if (url) await page.goto(url);
  await page.fill("#user", "demo");
  await page.fill("#password", "made-up-password");
  await page.click("#enter");
  await page.waitForSelector("nav button");
}

export const open = (page, name) =>
  page.locator("nav button").filter({ hasText: name }).click();
