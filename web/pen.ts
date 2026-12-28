import init, { Paper } from "./ink.js";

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
export function pen(
  pages: HTMLElement,
  enabled: () => boolean,
  commit: (card: HTMLElement, command: string) => void,
) {
  let tool = "",
    ready = false,
    ignoreUntil = 0;
  let end: (() => void) | undefined;
  let touch: number | undefined;
  let abandonTouch: (() => void) | undefined;
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-tool]");
  function choose(name: string) {
    tool = name;
    pages.classList.toggle("drawing", !!tool);
    for (const b of buttons)
      b.setAttribute("aria-pressed", String(b.id === tool));
  }
  for (const b of buttons)
    b.onclick = async () => {
      if (!ready) {
        await init();
        ready = true;
      }
      if (enabled()) choose(tool === b.id ? "" : b.id);
    };
  pages.oncontextmenu = (e) => {
    if (tool) e.preventDefault();
  };
  pages.onpointerdown = (e) => {
    const canvas = e.target as HTMLCanvasElement;
    if (!tool || !enabled() || !(canvas instanceof HTMLCanvasElement)) return;
    const isPen = e.pointerType === "pen",
      finger = e.pointerType === "touch";
    if (finger && (performance.now() < ignoreUntil || !e.isPrimary)) {
      if (touch !== undefined) abandonTouch?.();
      return;
    }
    if (isPen && touch !== undefined) abandonTouch?.();
    if (end || (!isPen && e.button !== 0)) return;
    if (isPen) ignoreUntil = performance.now() + 500;
    touch = finger ? e.pointerId : undefined;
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
    const paper = erase
      ? null
      : new Paper(
          canvas.dataset.template!,
          height,
          canvas.width,
          new Uint8Array(
            target.getImageData(0, 0, canvas.width, canvas.height).data.buffer,
          ),
          tool === "highlighter",
        );
    if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
    let frame = 0,
      moved = false,
      discard = false,
      pressure = 0;
    // Defer first contact so a palm or a second finger can yield to the pen or pinch.
    abandonTouch = () => {
      discard = !moved;
      finish();
    };
    function sample(p: PointerEvent) {
      const x = Math.min(816, Math.max(0, (p.clientX - r.left) * scale)),
        y = Math.min(height, Math.max(0, (p.clientY - r.top) * scale));
      if (p.pressure > 0) pressure = p.pressure;
      if (erase) points.push({ x, y });
      else
        paper!.sample(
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
      if (!frame && paper)
        frame = requestAnimationFrame(() => {
          frame = 0;
          paper.draw(false);
        });
    }
    function finish(p?: PointerEvent) {
      if (p && p.pointerId !== e.pointerId) return;
      if (p?.type === "pointerup") sample(p);
      cancelAnimationFrame(frame);
      if (isPen) ignoreUntil = performance.now() + 500;
      touch = undefined;
      end = undefined;
      canvas.onpointermove =
        canvas.onpointercancel =
        canvas.onpointerup =
        canvas.onlostpointercapture =
          null;
      abandonTouch = undefined;
      if (finger && !moved && p?.type === "pointercancel") discard = true;
      const command = discard
        ? undefined
        : paper
          ? paper.draw(true)
          : JSON.stringify({ points, width: 22, even: true });
      paper?.free();
      target = undefined;
      if (command) commit(card, command);
    }
    end = finish;
    canvas.onpointermove = move;
    canvas.onpointercancel =
      canvas.onpointerup =
      canvas.onlostpointercapture =
        finish;
    move(e);
  };
  return { finish: () => end?.(), busy: () => !!end, reset: () => choose("") };
}
