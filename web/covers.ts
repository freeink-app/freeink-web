// The first page of each note, for the cards of all notes. One is drawn after the other, and only
// what is in sight, so an open note never waits for more than one of them.
import { post } from "./link.js";
import type { Note } from "./list.js";

type Cover = {
  page: string;
  state: "old" | "asked" | "drawn" | "failed";
  canvas: HTMLCanvasElement;
  // A large PDF gets its picture when somebody opens it.
  large?: boolean;
};
const MOST = 80,
  WIDTH = 260;
const covers = new Map<number, Cover>(),
  seen = new Set<number>();
let busy = false;

const observer = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    const index = Number((target as HTMLElement).dataset.cover);
    if (isIntersecting) seen.add(index);
    else {
      seen.delete(index);
      const cover = covers.get(index);
      if (cover?.state === "failed") cover.state = "old"; // another try, next time
    }
  }
  ask();
});
function ask() {
  if (busy) return;
  for (const index of seen) {
    const cover = covers.get(index);
    if (cover?.state !== "old") continue;
    cover.state = "asked";
    busy = true;
    const width = Math.round(WIDTH * Math.min(2, devicePixelRatio));
    post({ cover: { index, page: cover.page, width } });
    return;
  }
}

// The list is made anew. Pictures stay.
export function restart() {
  observer.disconnect();
  seen.clear();
}
export function cover(note: Note) {
  const box = document.createElement("span");
  box.className = "cover";
  box.ariaHidden = "true";
  if (note.word || note.unreadable) {
    box.textContent = note.word ? "Word" : "";
    return box;
  }
  const page = note.pages[0];
  let it = covers.get(note.index);
  if (!it) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 0;
    covers.set(note.index, (it = { page, state: "old", canvas }));
  } else if (it.page !== page) Object.assign(it, { page, state: "old" });
  box.append(it.canvas);
  sign(it);
  box.dataset.cover = String(note.index);
  observer.observe(box);
  return box;
}
function sign({ canvas, large }: Cover) {
  const box = canvas.parentElement;
  if (large && !canvas.width) box?.setAttribute("data-label", "PDF");
  else box?.removeAttribute("data-label");
}
// The page is on the screen anyway.
export function take(index: number, page: string, from: HTMLCanvasElement) {
  const it = covers.get(index);
  if (it?.page !== page) return;
  const { canvas } = it,
    width = Math.round(WIDTH * Math.min(2, devicePixelRatio)),
    by = width / from.width;
  canvas.width = width;
  canvas.height = Math.min(
    Math.round(from.height * by),
    Math.round(width * 0.9),
  );
  const to = canvas.getContext("2d")!;
  to.imageSmoothingQuality = "high";
  to.drawImage(from, 0, 0, width, from.height * by);
  it.state = "drawn";
  sign(it);
}
export function changed(place: { index: number; page: string }) {
  const it = covers.get(place.index);
  if (it?.page === place.page) it.state = "old";
  ask();
}
export function show(data: {
  index: number;
  page: string;
  width: number;
  bytes?: Uint8Array<ArrayBuffer>;
  large?: boolean;
}) {
  busy = false;
  const it = covers.get(data.index);
  if (it?.page === data.page) {
    // Written on in the meantime: this picture is only for now.
    if (it.state === "asked") it.state = data.bytes ? "drawn" : "failed";
    if (data.large) it.large = true;
    if (data.bytes) {
      const { canvas } = it,
        whole = data.bytes.length / 4 / data.width;
      canvas.width = data.width;
      // The card shows only the top of the page.
      canvas.height = Math.min(whole, Math.round(data.width * 0.9));
      const picture = new Uint8ClampedArray(data.bytes.buffer);
      canvas
        .getContext("2d")!
        .putImageData(new ImageData(picture, data.width), 0, 0);
      // The last ones drawn are at the end.
      covers.delete(data.index);
      covers.set(data.index, it);
      const drawn = [...covers].filter(([, c]) => c.canvas.width);
      for (const [index, old] of drawn.slice(0, -MOST))
        if (!seen.has(index)) {
          old.canvas.width = old.canvas.height = 0;
          old.state = "old";
        }
    }
    sign(it);
  }
  ask();
}
export function clear() {
  restart();
  covers.clear();
  busy = false;
}
