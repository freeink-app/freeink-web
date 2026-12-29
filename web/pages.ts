import { el, label, t } from "./dom.js";
import { post } from "./link.js";
import { name, select, selected, type Note } from "./list.js";
import { readPicture, type Picked } from "./objects.js";
import { pen } from "./pen.js";

const pages = el("pages"),
  view = el("scroll"),
  main = document.querySelector("main")!;
let zoom = 1,
  frame = 0,
  paused = false,
  // The page that the worker draws, and whether it was written on since.
  active: HTMLElement | undefined,
  spoiled = false;

export type Place = { index: number; page: string };
type Page = {
  bytes: Uint8Array<ArrayBuffer>;
  width: number;
  warning: boolean;
  accessibleText: string;
  template: string;
  height: number;
  error?: string;
};

const cards = () => Array.from(pages.children) as HTMLElement[];
const cardOf = (page: string) => cards().find((c) => c.dataset.page === page);
const drawn = (card: Element) => card.querySelector("canvas");

export const picked = (data: Picked) => input.picked(data);
// What the worker has drawn by now.
const settled = (card: HTMLElement) =>
  card.querySelectorAll(".late").forEach((layer) => layer.remove());

let held = (_: Place) => false;
export let input: ReturnType<typeof pen>;
// `commit` gets a finished stroke, or nothing if it was given up. While the worker does not know
// all strokes of a page, it is `held` and not drawn anew.
export function write(
  enabled: () => boolean,
  isHeld: (place: Place) => boolean,
  commit: (place: Place, command?: string) => void,
) {
  held = isHeld;
  const place = (card: HTMLElement) => ({
    index: selected!.index,
    page: card.dataset.page!,
  });
  const finished = (card: HTMLElement, command?: string) => {
    if (command && card === active) spoiled = true;
    commit(place(card), command);
    request();
  };
  input = pen(pages, enabled, finished, (card, turn, area) =>
    post({ pick: { ...place(card), area: JSON.stringify(area), turn } }),
  );
  const file = el("image-file") as HTMLInputElement;
  el("image").onclick = () => {
    input.finish();
    file.click();
  };
  file.onchange = async () => {
    const [chosen] = file.files!,
      card = here(),
      note = selected;
    file.value = "";
    if (!chosen || !card) return;
    const box = view.getBoundingClientRect(),
      top = card.getBoundingClientRect().top,
      height = Number(drawn(card)?.dataset.height ?? 1056),
      scale = 816 / card.clientWidth;
    const picture = await readPicture(chosen).catch(() => undefined);
    if (!picture) return label(el("status"), "badPicture");
    if (selected !== note || !card.isConnected || !enabled()) return;
    const by = Math.min(
      1,
      500 / picture.width,
      (height * 0.6) / picture.height,
    );
    const w = picture.width * by,
      h = picture.height * by;
    const middle = (box.top + box.height / 2 - top) * scale;
    const y = Math.min(height - h, Math.max(0, middle - h / 2));
    const { src } = picture;
    const item = { kind: "image", src, x: (816 - w) / 2, y, w, h };
    finished(card, JSON.stringify(item));
    input.select();
  };
}

function describe(card: HTMLElement) {
  card.ariaLabel = t("pageNumber") + " " + card.dataset.number;
  const canvas = drawn(card);
  if (canvas) canvas.ariaLabel = t("graphics") + " " + canvas.textContent;
}
export function describeAll() {
  el("note-title").textContent = selected ? name(selected) : t("notes");
  cards().forEach((card, i) => {
    card.dataset.number = String(i + 1);
    describe(card);
  });
  document.querySelector("footer")!.hidden = !pages.childElementCount;
}

function sheet(page: string) {
  const card = document.createElement("article");
  card.dataset.page = page;
  card.append(document.createElement("span"));
  return card;
}

// Shows the pages that the note has now. Those that stay keep their picture and their place.
export function arrange() {
  const n = selected;
  if (!n) return;
  const top = view.getBoundingClientRect().top;
  const anchor = cards().find(
    (c) =>
      n.pages.includes(c.dataset.page!) &&
      c.getBoundingClientRect().bottom > top,
  );
  const before = anchor?.getBoundingClientRect().top;
  const next = n.word ? [] : n.pages.map((id) => cardOf(id) ?? sheet(id));
  const old = cards();
  if (next.length !== old.length || next.some((card, i) => card !== old[i])) {
    pages.replaceChildren(...next);
    if (anchor) view.scrollTop += anchor.getBoundingClientRect().top - before!;
  }
  label(
    el("hint"),
    n.unreadable
      ? "unreadable"
      : !n.pages.length
        ? "deleted"
        : n.word
          ? "word"
          : undefined,
  );
  describeAll();
  request();
}

export function openNote(n: Note) {
  input.finish();
  input.reset();
  select(n);
  main.classList.add("open");
  pages.replaceChildren();
  view.scrollTo(0, 0);
  arrange();
  resize();
  view.focus({ preventScroll: true });
}
export const pageAt = (number: number) => cards()[number - 1]?.scrollIntoView();
export function showPage(page: string) {
  cardOf(page)?.scrollIntoView();
  request();
}
// The page in the middle of the view.
export function here() {
  const box = view.getBoundingClientRect(),
    middle = box.top + box.height / 2;
  const all = cards();
  return (
    all.find((c) => c.getBoundingClientRect().bottom > middle) ?? all.at(-1)
  );
}
export function closeNote() {
  select();
  closeNotes();
  label(el("hint"), "pick");
  el("search").focus();
}
export function closeNotes() {
  active = undefined;
  input.reset();
  pages.replaceChildren();
  main.classList.remove("open");
  label(el("hint"));
  describeAll();
}

// Without a connection the pictures stay as they are.
export function pause(on: boolean) {
  if (paused === on) return;
  paused = on;
  if (on) return;
  for (const card of pages.querySelectorAll("[data-ready=error]"))
    card.removeAttribute("data-ready");
  request();
}
export function repaint(p: Place) {
  if (selected?.index !== p.index) return;
  cardOf(p.page)?.removeAttribute("data-ready");
  if (active?.dataset.page === p.page) spoiled = true;
  request();
}

function resize() {
  if (!selected || !view.clientWidth || paused) return;
  input.finish();
  const ratio = view.scrollTop / Math.max(1, view.scrollHeight);
  const width = Math.min(816, view.clientWidth - 32) * zoom;
  pages.style.width = Math.round(width) + "px";
  document.querySelector("output")!.textContent = Math.round(zoom * 100) + "%";
  for (const card of cards()) {
    drawn(card)?.remove();
    card.removeAttribute("data-ready");
  }
  view.scrollTop = ratio * view.scrollHeight;
  request();
}
export function request() {
  if (!frame) frame = requestAnimationFrame(load);
}
function load() {
  frame = 0;
  if (paused || input.busy() || !selected || !view.clientWidth) return;
  const bounds = view.getBoundingClientRect();
  const all = cards();
  const visible = all.filter((c) => {
    const r = c.getBoundingClientRect();
    return r.bottom > bounds.top && r.top < bounds.bottom;
  });
  if (!visible.length) return;
  el("place").textContent = here()!.dataset.number + " / " + all.length;
  const wanted = new Set([
    ...visible,
    visible[0].previousElementSibling,
    visible.at(-1)!.nextElementSibling,
  ]);
  for (const card of all)
    if (
      !wanted.has(card) &&
      (card.dataset.ready !== undefined || drawn(card))
    ) {
      card.removeAttribute("data-ready");
      settled(card);
      drawn(card)?.remove();
      label(card.firstElementChild as HTMLElement);
    }
  if (active) return;
  for (const card of wanted) {
    if (!(card instanceof HTMLElement) || card.dataset.ready !== undefined)
      continue;
    const place = { index: selected.index, page: card.dataset.page! };
    if (held(place)) continue;
    active = card;
    spoiled = false;
    if (!drawn(card)) label(card.firstElementChild as HTMLElement, "wait");
    card.dataset.width = String(card.clientWidth);
    const next = [...wanted]
      .filter((c) => c instanceof HTMLElement && c !== card)
      .filter((c) => (c as HTMLElement).dataset.ready === undefined)
      .map((c) => (c as HTMLElement).dataset.page!);
    post({ ...place, next, width: card.clientWidth * devicePixelRatio });
    break;
  }
}
export function display(data: Page) {
  const card = active;
  active = undefined;
  // Ink that is not in this picture must not vanish, so it is drawn again later.
  const late = spoiled || input.busy();
  if (
    card?.isConnected &&
    !late &&
    Number(card.dataset.width) === card.clientWidth
  ) {
    card.dataset.ready = data.error ? "error" : "";
    settled(card);
    label(
      card.firstElementChild as HTMLElement,
      data.error ? "page" : data.warning ? "warning" : undefined,
    );
    if (!data.error) {
      const canvas = document.createElement("canvas");
      canvas.dataset.template = data.template;
      canvas.dataset.height = String(data.height);
      canvas.width = data.width;
      canvas.height = data.bytes.length / 4 / data.width;
      card.style.aspectRatio = canvas.width + "/" + canvas.height;
      const picture = new Uint8ClampedArray(data.bytes.buffer);
      canvas
        .getContext("2d")!
        .putImageData(new ImageData(picture, canvas.width), 0, 0);
      canvas.setAttribute("role", "img");
      canvas.textContent = data.accessibleText;
      drawn(card)?.remove();
      card.append(canvas);
      describe(card);
    }
  }
  request();
}

el("less").onclick = () => {
  zoom = Math.max(0.5, zoom - 0.25);
  resize();
};
el("more").onclick = () => {
  zoom = Math.min(4, zoom + 0.25);
  resize();
};
view.onscroll = request;
let previousWidth = 0;
new ResizeObserver(() => {
  if (previousWidth !== view.clientWidth) {
    previousWidth = view.clientWidth;
    resize();
  } else request();
}).observe(view);
