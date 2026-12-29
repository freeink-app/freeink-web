import { take as takeCover } from "./covers.js";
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
  // The page that the worker draws, what for if not to show it, and whether it was written on
  // since.
  active: HTMLElement | undefined,
  aside: "bare" | "way" | undefined,
  spoiled = false;

export type Place = { index: number; page: string };
type Page = {
  bytes?: Uint8Array<ArrayBuffer>;
  // The same without strokes.
  bare?: Uint8Array<ArrayBuffer>;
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
  input = pen(
    pages,
    enabled,
    finished,
    (card, turn, area) =>
      post({ pick: { ...place(card), area: JSON.stringify(area), turn } }),
    request,
  );
  const file = el("image-file") as HTMLInputElement;
  el("image").onclick = () => {
    input.finish();
    file.click();
  };
  file.onchange = () => {
    const [chosen] = file.files!;
    file.value = "";
    insert(chosen);
  };
  const insert = async (chosen?: File) => {
    const card = here(),
      note = selected;
    if (!chosen || !card || !enabled()) return;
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
  // A picture can also be pasted, or dropped on the page.
  const filesOf = (data: DataTransfer | null) => Array.from(data?.files ?? []);
  addEventListener("paste", (e) => {
    const from = e.target as Element;
    if (from.closest("input, textarea, dialog")) return;
    insert(filesOf(e.clipboardData).find((f) => f.type.startsWith("image/")));
  });
  // Anywhere else the browser would leave this page to show the file.
  for (const type of ["dragover", "drop"] as const)
    addEventListener(type, (e) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      if (type === "drop" && !document.querySelector("dialog[open]"))
        insert(filesOf(e.dataTransfer)[0]);
    });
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
  view.scrollTo(0, 0);
  view.focus({ preventScroll: true });
  document
    .querySelector("nav [aria-current]")
    ?.scrollIntoView({ block: "nearest" });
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
export const current = () => (selected ? here()?.dataset.page : undefined);
export function closeNote() {
  select();
  closeNotes();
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

// What is at this point of the window, or in the middle, stays there. The old pictures grow and
// shrink with the pages until the new ones are there.
let redraw = 0;
function resize(x?: number, y?: number) {
  if (!selected || !view.clientWidth) return;
  input.finish();
  const box = view.getBoundingClientRect();
  x ??= box.left + box.width / 2;
  y ??= box.top + box.height / 2;
  const all = cards(),
    card = all.find((c) => c.getBoundingClientRect().bottom > y) ?? all.at(-1),
    before = card?.getBoundingClientRect();
  const width = Math.min(816, view.clientWidth - 32) * zoom;
  pages.style.width = Math.round(width) + "px";
  document.querySelector("output")!.textContent = Math.round(zoom * 100) + "%";
  if (card && before?.width) {
    const now = card.getBoundingClientRect(),
      by = now.width / before.width;
    view.scrollLeft += now.left + (x - before.left) * by - x;
    view.scrollTop += now.top + (y - before.top) * by - y;
  }
  clearTimeout(redraw);
  redraw = setTimeout(() => {
    for (const card of cards())
      if (Number(card.dataset.width) !== card.clientWidth)
        card.removeAttribute("data-ready");
    request();
  }, 120);
}
function zoomTo(value: number, x?: number, y?: number) {
  const next = Math.min(4, Math.max(0.5, value));
  if (next === zoom || input.busy()) return;
  zoom = next;
  resize(x, y);
}
export function request() {
  if (!frame) frame = requestAnimationFrame(load);
}
function load() {
  frame = 0;
  if (paused || !selected || !view.clientWidth) return;
  if (input.busy()) {
    // Under the eraser nothing changes, but it may still need what is below the ink.
    const canvas = input.wiped();
    if (!canvas || active) return;
    const way = input.way();
    if (way) draw(canvas.parentElement!, [], undefined, way);
    else if (input.lacks(canvas)) draw(canvas.parentElement!, [], "only");
    return;
  }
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
    if (!(card instanceof HTMLElement)) continue;
    const canvas = drawn(card),
      isReady = card.dataset.ready !== undefined,
      erasing = visible.includes(card) && input.isErasing();
    if (isReady && !(erasing && canvas && input.lacks(canvas))) continue;
    if (held({ index: selected.index, page: card.dataset.page! })) continue;
    if (!canvas) label(card.firstElementChild as HTMLElement, "wait");
    if (!isReady) card.dataset.width = String(card.clientWidth);
    const next = [...wanted]
      .filter((c) => c instanceof HTMLElement && c !== card)
      .filter((c) => (c as HTMLElement).dataset.ready === undefined)
      .map((c) => (c as HTMLElement).dataset.page!);
    draw(card, next, isReady ? "only" : erasing ? "too" : undefined);
    break;
  }
}
function draw(
  card: HTMLElement,
  next: string[],
  bare?: "too" | "only",
  way?: { way: string; turn: number },
) {
  const place = { index: selected!.index, page: card.dataset.page! };
  if (held(place)) return;
  active = card;
  spoiled = false;
  aside = way ? "way" : bare === "only" ? "bare" : undefined;
  const width = aside
    ? drawn(card)!.width
    : card.clientWidth * devicePixelRatio;
  post({ ...place, next, width, bare, ...way });
}
function picture(bytes: Uint8Array<ArrayBuffer>, width: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = bytes.length / 4 / width;
  const data = new ImageData(new Uint8ClampedArray(bytes.buffer), width);
  canvas.getContext("2d")!.putImageData(data, 0, 0);
  return canvas;
}
export function display(data: Page) {
  const card = active,
    old = card && drawn(card);
  active = undefined;
  if (aside === "way") {
    // The page without what the eraser has struck so far.
    if (data.bytes && old && old === input.wiped() && data.width === old.width)
      old.getContext("2d")!.drawImage(picture(data.bytes, data.width), 0, 0);
    return request();
  }
  if (aside) {
    // Whatever went wrong with it, the page itself is there.
    const fits = data.bare && data.width === old?.width;
    if (old && !spoiled)
      input.bare(old, fits ? picture(data.bare!, data.width) : null);
    return request();
  }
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
    if (data.bytes) {
      const canvas = picture(data.bytes, data.width);
      canvas.dataset.template = data.template;
      canvas.dataset.height = String(data.height);
      if (data.bare) input.bare(canvas, picture(data.bare, data.width));
      card.style.aspectRatio = canvas.width + "/" + canvas.height;
      canvas.setAttribute("role", "img");
      canvas.textContent = data.accessibleText;
      drawn(card)?.remove();
      card.append(canvas);
      if (selected) takeCover(selected.index, card.dataset.page!, canvas);
      describe(card);
    }
  }
  request();
}

el("less").onclick = () => zoomTo(Math.ceil(zoom * 4 - 1.01) / 4);
el("more").onclick = () => zoomTo(Math.floor(zoom * 4 + 1.01) / 4);
el("fit").onclick = () => zoomTo(1);
// Ctrl and the wheel, which is also what two fingers on a touchpad send.
view.addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const by = Math.min(20, Math.max(-20, e.deltaY));
    zoomTo(zoom * Math.exp(-by / 100), e.clientX, e.clientY);
  },
  { passive: false },
);
// Safari on a Mac has events of its own for that.
if (!navigator.maxTouchPoints) {
  let first = 1;
  for (const type of ["gesturestart", "gesturechange"])
    view.addEventListener(type, (e) => {
      const { scale, clientX, clientY } = e as MouseEvent & { scale: number };
      e.preventDefault();
      if (type === "gesturestart") first = zoom;
      else zoomTo(first * scale, clientX, clientY);
    });
}
// Two fingers move and zoom the pages, with every tool. The browser would zoom the tools, too.
let fingers: { x: number; y: number; apart: number } | undefined;
const both = ({ touches: [a, b] }: TouchEvent) => ({
  x: (a.clientX + b.clientX) / 2,
  y: (a.clientY + b.clientY) / 2,
  apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
});
for (const type of ["touchstart", "touchend", "touchcancel"] as const)
  view.addEventListener(
    type,
    (e) => {
      fingers = e.touches.length === 2 ? both(e) : undefined;
    },
    { passive: true },
  );
view.addEventListener(
  "touchmove",
  (e) => {
    if (!fingers || e.touches.length !== 2 || input.busy()) return;
    const now = both(e);
    if (e.cancelable) {
      e.preventDefault();
      view.scrollBy(fingers.x - now.x, fingers.y - now.y);
    }
    zoomTo((zoom * now.apart) / Math.max(1, fingers.apart), now.x, now.y);
    fingers = now;
  },
  { passive: false },
);
// Without a tool, the mouse takes hold of the page.
pages.addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "mouse" || e.button) return;
  if (pages.classList.contains("drawing")) return;
  let { clientX: x, clientY: y } = e;
  pages.setPointerCapture(e.pointerId);
  pages.classList.add("held");
  pages.onpointermove = (e) => {
    view.scrollBy(x - e.clientX, y - e.clientY);
    ({ clientX: x, clientY: y } = e);
  };
  pages.onlostpointercapture = () => {
    pages.onpointermove = pages.onlostpointercapture = null;
    pages.classList.remove("held");
  };
});
view.onscroll = request;
let previousWidth = 0;
new ResizeObserver(() => {
  if (previousWidth !== view.clientWidth) {
    previousWidth = view.clientWidth;
    resize();
  } else request();
}).observe(view);
