import init, { Paper } from "./ink.js";
import { isObject, objects, type Picked } from "./objects.js";

let target: CanvasRenderingContext2D | undefined;
Object.assign(globalThis, {
  paint(x: number, y: number, w: number, h: number, bytes: Uint8Array) {
    target!.putImageData(
      new ImageData(new Uint8ClampedArray(bytes), w, h),
      x,
      y,
    );
  },
});
// The medium width is the one that a new desktop app has.
// For a text it is the size of the letters.
const widths = {
  pen: [1.5, 3, 6],
  highlighter: [2, 4, 8],
  shape: [1.5, 3, 6],
  text: [16, 22, 36],
};
const inks = {
  pen: { color: "#262e3a", size: 1 },
  highlighter: { color: "#f0a829", size: 1 },
  shape: { color: "#262e3a", size: 1 },
  text: { color: "#262e3a", size: 1 },
};
const ERASER = 22;
const isInk = (tool: string): tool is keyof typeof inks => tool in inks;

export function pen(
  pages: HTMLElement,
  enabled: () => boolean,
  commit: (card: HTMLElement, command?: string) => void,
  pick: Parameters<typeof objects>[1],
  // Something without strokes is missing, see `lacks`.
  ask: () => void,
) {
  const things = objects(commit, pick);
  let tool = "",
    shape = "line",
    ready = false,
    // Once there is a pen, fingers and palms never draw.
    hasPen = false,
    penIsNear = false,
    penIsDown = false,
    quietUntil = 0;
  let end: (() => void) | undefined;
  // The pictures of the pages without strokes, or null if there is none. The eraser uncovers them.
  const bares = new WeakMap<HTMLCanvasElement, CanvasPattern | null>();
  let wiped: HTMLCanvasElement | undefined, wipeOn: (() => void) | undefined;
  let abandonTouch: ((all: boolean) => void) | undefined;
  const all = <T extends HTMLElement>(what: string) =>
    document.querySelectorAll<T>(what);
  const buttons = all<HTMLButtonElement>("[data-tool]");
  function show() {
    pages.classList.toggle("drawing", !!tool);
    for (const b of buttons)
      b.setAttribute("aria-pressed", String(b.id === (tool || "hand")));
    const ink = isInk(tool) ? inks[tool] : undefined;
    document.getElementById("ink")!.hidden = !ink;
    const opener = document.getElementById("ink-open") as HTMLButtonElement;
    opener.disabled = !ink;
    opener.style.color = ink?.color ?? "";
    document.getElementById("shapes")!.hidden = tool !== "shape";
    for (const b of all("[data-shape]"))
      b.setAttribute("aria-pressed", String(b.dataset.shape === shape));
    for (const b of all("[data-color]"))
      b.setAttribute("aria-pressed", String(b.dataset.color === ink?.color));
    for (const b of all("[data-size]"))
      b.setAttribute(
        "aria-pressed",
        String(Number(b.dataset.size) === ink?.size),
      );
  }
  // `touch-action` cannot tell a pen from a finger, so it changes when a pen comes near.
  function touches() {
    const quiet = penIsNear || penIsDown || performance.now() < quietUntil;
    pages.classList.toggle("fingers-scroll", hasPen && !quiet);
  }
  pages.onpointerenter = pages.onpointerleave = (e) => {
    if (e.pointerType !== "pen") return;
    penIsNear = e.type === "pointerenter";
    touches();
  };
  function choose(name: string) {
    things.finish();
    tool = name;
    show();
    if (tool === "eraser") ask();
  }
  for (const b of buttons)
    b.onclick = async () => {
      if (!ready && b.id !== "hand") {
        await init();
        ready = true;
      }
      if (!enabled()) return;
      choose(b.id === "hand" || tool === b.id ? "" : b.id);
      // Which shape comes first. With enough room it is in the bar already.
      if (tool === "shape" && document.getElementById("ink-open")!.offsetWidth)
        document.getElementById("ink")!.showPopover();
    };
  for (const b of all("[data-shape], [data-color], [data-size]"))
    b.onclick = () => {
      if (!isInk(tool)) return;
      if (b.dataset.shape) shape = b.dataset.shape;
      else if (b.dataset.color) inks[tool].color = b.dataset.color;
      else inks[tool].size = Number(b.dataset.size);
      show();
    };
  // A pen that cannot be felt before it lands, and the palm beside it, must not scroll either.
  pages.addEventListener(
    "touchstart",
    (e) => {
      if (tool && hasPen && (penIsDown || performance.now() < quietUntil))
        e.preventDefault();
    },
    { passive: false },
  );
  pages.oncontextmenu = (e) => {
    if (tool) e.preventDefault();
  };
  pages.onpointerdown = (e) => {
    const canvas = e.target as HTMLCanvasElement;
    if (!tool || !enabled() || !(canvas instanceof HTMLCanvasElement)) return;
    const isPen = e.pointerType === "pen",
      finger = e.pointerType === "touch";
    if (isPen) {
      abandonTouch?.(true);
      hasPen = true;
    } else if (finger && (hasPen || !e.isPrimary)) {
      abandonTouch?.(false);
      return;
    }
    // Some drivers send clicks of a mouse along with the pen.
    if (!isPen && performance.now() < quietUntil) return;
    if (end || (!isPen && e.button !== 0)) return;
    penIsDown = isPen;
    touches();
    if (isObject(tool) && !(e.buttons & 32) && e.button !== 5) {
      const look = isInk(tool) ? inks[tool] : inks.pen;
      const width = isInk(tool) ? widths[tool][look.size] : 0;
      const stop = things.down(
        tool,
        e,
        canvas,
        { color: look.color, width, shape },
        () => {
          if (isPen) {
            quietUntil = performance.now() + 500;
            setTimeout(touches, 510);
          }
          penIsDown = false;
          end = abandonTouch = undefined;
        },
      );
      end = () => stop(true);
      if (finger) abandonTouch = () => stop(false);
      return;
    }
    const card = canvas.parentElement!;
    const r = canvas.getBoundingClientRect(),
      scale = 816 / r.width;
    const height = Number(canvas.dataset.height);
    target = canvas.getContext("2d")!;
    const erase =
      tool === "eraser" ||
      !!(e.buttons & 32) ||
      e.button === 5 ||
      e.button === 2;
    const points: { x: number; y: number }[] = [];
    let paper: Paper | undefined;
    const before = target.getImageData(0, 0, canvas.width, canvas.height);
    if (!erase && isInk(tool)) {
      paper = new Paper(
        canvas.dataset.template!,
        height,
        canvas.width,
        new Uint8Array(before.data.buffer),
        tool === "highlighter",
        inks[tool].color,
        widths[tool][inks[tool].size],
      );
    }
    if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
    let frame = 0,
      moved = false,
      discard = false,
      pressure = 0,
      done = 0;
    // Takes the ink off the picture along the way since the last time. Without the picture below
    // it waits, and then does the whole way.
    function wipe() {
      const bare = bares.get(canvas);
      if (!bare || done === points.length) return;
      const to = target!,
        by = canvas.width / 816,
        from = points[Math.max(0, done - 1)];
      to.beginPath();
      to.moveTo(from.x * by, from.y * by);
      // A line without a length would not be drawn.
      for (const p of points.slice(done)) to.lineTo(p.x * by + 0.01, p.y * by);
      to.strokeStyle = bare;
      to.lineWidth = ERASER * by;
      to.lineCap = to.lineJoin = "round";
      to.stroke();
      done = points.length;
    }
    function draw() {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (paper) paper.draw(false);
        else wipe();
      });
    }
    if (erase) {
      wiped = canvas;
      wipeOn = () => (!finger || moved) && draw();
      if (!bares.has(canvas)) ask();
    }
    // Defer first contact so a palm or a second finger can yield to the pen or pinch.
    if (finger)
      abandonTouch = (all) => {
        // An eraser that stops halfway has not erased anything.
        discard = all || erase || !moved;
        finish();
      };
    function sample(p: PointerEvent) {
      const x = Math.min(816, Math.max(0, (p.clientX - r.left) * scale)),
        y = Math.min(height, Math.max(0, (p.clientY - r.top) * scale));
      if (p.pressure > 0) pressure = p.pressure;
      if (!paper) points.push({ x, y });
      else
        paper.sample(
          isPen,
          p.type === "pointerup",
          new Float64Array([
            x,
            y,
            p.type === "pointerup" ? pressure : p.pressure,
            p.tiltX,
            p.tiltY,
            p.twist,
            p.timeStamp,
          ]),
        );
    }
    function move(p: PointerEvent) {
      if (p.pointerId !== e.pointerId) return;
      const batch = p.getCoalescedEvents?.();
      if (batch?.length) batch.forEach(sample);
      else sample(p);
      if (finger && !moved) {
        if (Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) < 8)
          return;
        moved = true;
      }
      draw();
    }
    function finish(p?: PointerEvent) {
      if (p && p.pointerId !== e.pointerId) return;
      if (p?.type === "pointerup") sample(p);
      cancelAnimationFrame(frame);
      if (isPen) {
        quietUntil = performance.now() + 500;
        setTimeout(touches, 510);
      }
      penIsDown = false;
      end = wiped = wipeOn = undefined;
      canvas.onpointermove =
        canvas.onpointercancel =
        canvas.onpointerup =
        canvas.onlostpointercapture =
          null;
      abandonTouch = undefined;
      if (finger && (erase || !moved) && p?.type === "pointercancel")
        discard = true;
      let command: string | undefined;
      if (discard) {
        target!.putImageData(before, 0, 0);
      } else if (paper) command = paper.draw(true);
      else {
        wipe();
        command = JSON.stringify({ points, width: ERASER, even: true });
      }
      paper?.free();
      target = undefined;
      commit(card, command);
    }
    end = finish;
    canvas.onpointermove = move;
    canvas.onpointercancel =
      canvas.onpointerup =
      canvas.onlostpointercapture =
        finish;
    move(e);
  };
  return {
    finish: () => {
      end?.();
      things.finish();
    },
    busy: () => !!end,
    // Whether the eraser needs the picture of this page without strokes.
    lacks: (canvas: HTMLCanvasElement) =>
      (canvas === wiped || tool === "eraser") && !bares.has(canvas),
    isErasing: () => tool === "eraser",
    wiped: () => wiped,
    bare(canvas: HTMLCanvasElement, picture: HTMLCanvasElement | null) {
      const to = canvas.getContext("2d")!;
      bares.set(canvas, picture && to.createPattern(picture, "no-repeat"));
      if (canvas === wiped) wipeOn!();
    },
    // A text that is not on the page yet.
    isWriting: things.isWriting,
    picked: (data: Picked) => things.picked(data),
    select: () => choose("select"),
    reset: () => choose(""),
  };
}
