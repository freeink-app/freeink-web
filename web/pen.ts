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
  pencil: [1.5, 3, 6],
  highlighter: [2, 4, 8],
  shape: [1.5, 3, 6],
  text: [16, 22, 36],
  eraser: [10, 22, 50],
};
type Sized = keyof typeof widths;
// As on the desktop.
const limits = (tool: Sized) =>
  tool === "text" ? [8, 96] : tool === "eraser" ? [2, 100] : [1, 24];
const inks = {
  pen: { color: "#262e3a", width: 3 },
  pencil: { color: "#262e3a", width: 3 },
  highlighter: { color: "#f0a829", width: 4 },
  shape: { color: "#262e3a", width: 3 },
  text: { color: "#262e3a", width: 22 },
};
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
    shape = "Line",
    dashed = false,
    square = false,
    // Whether the eraser takes whole things, or only what it touches.
    whole = false,
    eraser = 22,
    turn = 0,
    ready = false,
    // Once there is a pen, fingers and palms never draw.
    hasPen = false,
    penIsNear = false,
    penIsDown = false,
    quietUntil = 0;
  let end: (() => void) | undefined;
  // The pictures of the pages without strokes, or null if there is none. The eraser uncovers them.
  const bares = new WeakMap<HTMLCanvasElement, CanvasPattern | null>();
  let wiped: HTMLCanvasElement | undefined,
    wipeOn: (() => void) | undefined,
    nextWay: (() => string | undefined) | undefined;
  let abandonTouch: ((all: boolean) => void) | undefined;
  const all = <T extends HTMLElement>(what: string) =>
    document.querySelectorAll<T>(what);
  const buttons = all<HTMLButtonElement>("[data-tool]");
  function show() {
    pages.classList.toggle("drawing", !!tool);
    for (const b of buttons)
      b.setAttribute("aria-pressed", String(b.id === (tool || "hand")));
    const ink = isInk(tool) ? inks[tool] : undefined;
    const width = sized();
    const is = [tool, tool === "eraser" && !whole ? "part" : ""];
    panel.hidden = !ink && tool !== "eraser" && tool !== "select";
    for (const node of all("[data-for]"))
      node.hidden = !node.dataset.for!.split(" ").some((f) => is.includes(f));
    opener.disabled = panel.hidden;
    opener.style.color = ink?.color ?? "";
    opener.classList.toggle("plain", !ink);
    for (const b of all("[data-shape]"))
      b.setAttribute("aria-pressed", String(b.dataset.shape === shape));
    for (const b of all("[data-color]"))
      b.setAttribute("aria-pressed", String(b.dataset.color === ink?.color));
    const kinds = { whole, part: !whole, free: !square, square, dashed };
    for (const b of all("[data-kind]"))
      b.setAttribute(
        "aria-pressed",
        String(kinds[b.dataset.kind as keyof typeof kinds]),
      );
    if (ink) color.value = ink.color;
    const own = !!ink && !document.querySelector(`[data-color="${ink.color}"]`);
    color.classList.toggle("own", own);
    if (!width) return;
    const presets = widths[tool as Sized];
    for (const b of all("[data-size]"))
      b.setAttribute(
        "aria-pressed",
        String(presets[Number(b.dataset.size)] === width),
      );
    [slider.min, slider.max] = limits(tool as Sized).map(String);
    slider.value = String(width);
    slider.title = width + " px";
  }
  const panel = document.getElementById("ink")!,
    opener = document.getElementById("ink-open") as HTMLButtonElement,
    slider = document.getElementById("width") as HTMLInputElement,
    color = document.getElementById("color") as HTMLInputElement,
    ring = document.getElementById("ring")!;
  const sized = () =>
    isInk(tool)
      ? inks[tool].width
      : tool === "eraser" && !whole
        ? eraser
        : undefined;
  function setWidth(to: number) {
    if (!sized()) return;
    const [least, most] = limits(tool as Sized);
    to = Math.min(most, Math.max(least, to));
    if (isInk(tool)) inks[tool].width = to;
    else eraser = to;
    show();
  }
  slider.oninput = () => setWidth(Number(slider.value));
  color.oninput = () => {
    if (isInk(tool)) inks[tool].color = color.value;
    show();
  };
  // How much the eraser takes.
  const circle = (e: PointerEvent) => {
    const canvas = e.target,
      on =
        tool === "eraser" &&
        !whole &&
        e.type !== "pointerleave" &&
        e.pointerType !== "touch" &&
        canvas instanceof HTMLCanvasElement;
    ring.hidden = !on;
    if (!on) return;
    const size = (eraser * canvas.clientWidth) / 816;
    ring.style.width = ring.style.height = size + "px";
    ring.style.left = e.clientX - size / 2 + "px";
    ring.style.top = e.clientY - size / 2 + "px";
  };
  pages.addEventListener("pointermove", circle);
  pages.addEventListener("pointerleave", circle);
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
      const again = tool === b.id && b.id !== "hand";
      // Beside the page there is room for the choices. Else a second tap shows them, and which
      // shape comes first.
      const isBehind = !!opener.offsetWidth;
      if (!again || !isBehind) choose(b.id === "hand" || again ? "" : b.id);
      if (isBehind && (again || tool === "shape")) panel.showPopover();
    };
  for (const b of all("[data-shape], [data-color], [data-size], [data-kind]"))
    b.onclick = () => {
      const { shape: figure, color, size, kind } = b.dataset;
      if (figure) shape = figure;
      else if (color && isInk(tool)) inks[tool].color = color;
      else if (size) return setWidth(widths[tool as Sized][Number(size)]);
      else if (kind === "dashed") dashed = !dashed;
      else if (kind === "whole" || kind === "part") whole = kind === "whole";
      else if (kind) square = kind === "square";
      show();
      if (tool === "eraser") ask();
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
      const width = isInk(tool) ? look.width : 0;
      const stop = things.down(
        tool,
        e,
        canvas,
        { color: look.color, width, shape, dashed, square },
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
    // The button of the pen always takes only what it touches, as on the desktop.
    const isWhole =
      whole && (tool === "eraser" || !!(e.buttons & 32) || e.button === 5);
    const points: { x: number; y: number }[] = [];
    const way = () =>
      points.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]);
    let paper: Paper | undefined;
    const before = target.getImageData(0, 0, canvas.width, canvas.height);
    if (!erase && isInk(tool)) {
      paper = new Paper(
        canvas.dataset.template!,
        height,
        canvas.width,
        new Uint8Array(before.data.buffer),
        tool,
        inks[tool].color,
        inks[tool].width,
      );
      if (dashed) paper.dash();
    }
    if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
    let frame = 0,
      moved = false,
      discard = false,
      pressure = 0,
      done = 0,
      still: ReturnType<typeof setTimeout> | undefined;
    // Takes the ink off the picture along the way since the last time. Without the picture below
    // it waits, and then does the whole way.
    function wipe() {
      if (isWhole) return ask();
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
      to.lineWidth = eraser * by;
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
      if (isWhole) {
        turn++;
        nextWay = () => {
          if (done === points.length || (finger && !moved)) return;
          done = points.length;
          return JSON.stringify(way());
        };
      } else if (!bares.has(canvas)) ask();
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
      clearTimeout(still);
      // As long as on the desktop.
      if (paper) still = setTimeout(() => paper!.rest() && draw(), 20);
    }
    function finish(p?: PointerEvent) {
      if (p && p.pointerId !== e.pointerId) return;
      if (p?.type === "pointerup") sample(p);
      cancelAnimationFrame(frame);
      clearTimeout(still);
      if (isPen) {
        quietUntil = performance.now() + 500;
        setTimeout(touches, 510);
      }
      penIsDown = false;
      end = wiped = wipeOn = nextWay = undefined;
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
        if (!isWhole) wipe();
        command = JSON.stringify(
          isWhole
            ? { do: "strike", way: way() }
            : { points, width: eraser, even: true },
        );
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
      (canvas === wiped ? !nextWay : tool === "eraser" && !whole) &&
      !bares.has(canvas),
    isErasing: () => tool === "eraser" && !whole,
    wiped: () => wiped,
    // Where the eraser for whole things was, if it went on.
    way() {
      const way = nextWay?.();
      return way ? { way, turn } : undefined;
    },
    resize: (by: number) => {
      const width = sized();
      if (width) setWidth(width + by * Math.max(1, Math.round(width * 0.2)));
    },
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
