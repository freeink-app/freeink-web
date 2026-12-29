import { createHash } from "node:crypto";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  renameSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
if (!root) throw Error("Supply a private staging directory");
const files = [
  "app.js",
  "dom.js",
  "link.js",
  "list.js",
  "manage.js",
  "pages.js",
  "pen.js",
  "saving.js",
  "words.js",
  "worker.js",
  "render.js",
  "style.css",
  "cloud.js",
  "cloud_bg.wasm",
  "ink.js",
  "ink_bg.wasm",
  "NotoSans-LICENSE",
];
const read = (file) => readFileSync(join("dist", file));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const assets = files.map((f) => [f, read(f)]);
const html = read("index.html").toString();
const id = hash(html + assets.map(([f, data]) => f + hash(data)).join(""));
const dir = join(root, "public", id);
mkdirSync(dir, { recursive: true });
for (const [name, data] of assets) {
  const path = join(dir, name);
  if (existsSync(path)) {
    if (!readFileSync(path).equals(data))
      throw Error("Published asset mismatch");
  } else writeFileSync(path, data, { flag: "wx" });
}
const entry = html
  .replace('href="style.css"', `href="/app/${id}/style.css"`)
  .replace('src="app.js"', `src="/app/${id}/app.js"`);
if (entry.split(id).length !== 3) throw Error("Check entry points");
const file = join(root, id + ".html");
writeFileSync(file + ".tmp", entry);
renameSync(file + ".tmp", file);
console.log(id);
