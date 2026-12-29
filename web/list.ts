import { cover, clear as clearCovers, restart } from "./covers.js";
import { el, t } from "./dom.js";

export type Note = {
  index: number;
  title: string;
  folder: string | null;
  word: boolean;
  // Empty after the note was deleted, or if it cannot be shown.
  pages: string[];
  unreadable: boolean;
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
  const first = !notes.length;
  for (const entry of entries) {
    const known = byIndex(entry.index);
    if (known) Object.assign(known, entry);
    else if (entry.pages.length) notes.unshift(entry);
  }
  if (first) notes.sort((a, b) => a.title.localeCompare(b.title));
  notes = notes.filter((n) => n.pages.length || n === selected);
  listing();
}
export function select(note?: Note) {
  selected = note;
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
  for (const n of notes) {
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
    row.append(small);
    row.prepend(cover(n));
    if (selected === n) row.setAttribute("aria-current", "true");
    nav.append(row);
    if (row.dataset.index === focused) row.focus();
  }
  el("count").textContent = String(nav.childElementCount);
}
search.oninput = folders.onchange = listing;
