import { cover, clear as clearCovers, restart } from "./covers.js";
import { button, el, root, t } from "./dom.js";

export type Note = {
  index: number;
  title: string;
  folder: string | null;
  word: boolean;
  // Empty after the note was deleted, or if it cannot be shown.
  pages: string[];
  unreadable: boolean;
  // Milliseconds, or 0 if nobody knows.
  created: number;
  modified: number;
  // Only since somebody signed in: nothing is kept on this computer.
  opened?: number;
};
export let notes: Note[] = [];
export let selected: Note | undefined;

const nav = document.querySelector("nav")!,
  search = el("search") as HTMLInputElement,
  folders = el("folders") as HTMLSelectElement;

export const name = (n: Note) => n.title || t("untitled");
export const byIndex = (index?: number) => notes.find((n) => n.index === index);
export const count = (n: number) =>
  n + " " + t(n === 1 ? "onePage" : "manyPages");

// Notes keep their object, so `selected` stays the same one.
export function take(entries: Note[]) {
  for (const entry of entries) {
    const known = byIndex(entry.index);
    // The worker does not know the time of what was saved from here.
    if (known)
      Object.assign(known, entry, {
        modified: Math.max(known.modified, entry.modified),
      });
    else if (entry.pages.length) notes.push(entry);
  }
  notes = notes.filter((n) => n.pages.length || n === selected);
  listing();
}
export function select(note?: Note) {
  selected = note;
  if (note) note.opened = Date.now();
  listing();
}
export const folderNames = () => {
  const names = new Set(notes.map((n) => n.folder).filter((f) => !!f));
  return ([...names] as string[]).sort((a, b) => a.localeCompare(b));
};
export function showAll() {
  folders.value = "*";
  search.value = "";
  listing();
}
export function clear() {
  notes = [];
  selected = undefined;
  search.value = "";
  folders.replaceChildren();
  nav.replaceChildren();
  clearCovers();
  el("count").textContent = "";
}

// Up is what somebody expects first: A before Z, but the newest before the oldest.
const orders: Record<string, (a: Note, b: Note) => number> = {
  name: () => 0,
  modified: (a, b) => b.modified - a.modified,
  created: (a, b) => b.created - a.created,
  opened: (a, b) => (b.opened ?? 0) - (a.opened ?? 0),
  size: (a, b) => b.pages.length - a.pages.length,
};
const order = el("order") as HTMLSelectElement,
  size = el("size") as HTMLInputElement;
let turned = false;
function sorted() {
  const by = orders[order.value];
  const words = new Intl.Collator(root.lang, { numeric: true });
  const all = [...notes].sort(
    (a, b) => by(a, b) || words.compare(name(a), name(b)),
  );
  return turned ? all.reverse() : all;
}
export function touch(index?: number) {
  const note = byIndex(index);
  if (note) note.modified = Date.now();
}

export function listing() {
  const folder = folders.value || "*";
  folders.replaceChildren(
    new Option(t("folders"), "*"),
    new Option(t("none"), "-"),
  );
  for (const name of folderNames()) folders.add(new Option(name, "/" + name));
  folders.value = folder;
  if (folders.value !== folder) folders.value = "*";

  search.placeholder = t("search");
  const query = search.value.trim().normalize().toLowerCase();
  const focused = nav.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).dataset.index
    : undefined;
  nav.replaceChildren();
  restart();
  const day = new Intl.DateTimeFormat(root.lang, { dateStyle: "medium" });
  for (const n of sorted()) {
    if (!n.pages.length) continue;
    const place = n.folder ? "/" + n.folder : "-";
    if (folders.value !== "*" && folders.value !== place) continue;
    const texts = [n.title, n.folder ?? ""];
    if (!texts.some((x) => x.normalize().toLowerCase().includes(query)))
      continue;
    const row = document.createElement("button");
    row.dataset.index = String(n.index);
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = name(n);
    row.append(title);
    const small = document.createElement("small");
    small.textContent =
      (n.word ? "Word" : count(n.pages.length)) +
      (n.folder ? " · " + n.folder : "");
    const date = document.createElement("small"),
      time = order.value === "created" ? n.created : n.modified;
    date.className = "date";
    if (time) date.textContent = day.format(time);
    row.append(small, date);
    row.prepend(cover(n));
    if (selected === n) row.setAttribute("aria-current", "true");
    nav.append(row);
    if (row.dataset.index === focused) row.focus();
  }
  el("count").textContent = String(nav.childElementCount);
}
search.oninput = folders.onchange = order.onchange = listing;
button("turn").onclick = () => {
  turned = !turned;
  button("turn").ariaPressed = String(turned);
  listing();
};
const views = ["as-cards", "as-rows"];
for (const id of views)
  button(id).onclick = () => {
    nav.classList.toggle("rows-view", id === "as-rows");
    for (const other of views) button(other).ariaPressed = String(other === id);
  };
size.oninput = () => (nav.dataset.size = size.value);
