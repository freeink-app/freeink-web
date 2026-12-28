import init, { Paper } from "./ink.js";

const login = document.querySelector("button")!;
const notes = document.querySelector("#notes")!;
const message = document.querySelector('[role="status"]')!;
const section = document.querySelector("section")!;
const output = document.querySelector("output")!;
const canvas = document.querySelector("canvas")!;
const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true })!;
let paper: Paper;
Object.assign(globalThis, {
  paint(
    x: number,
    y: number,
    w: number,
    h: number,
    bytes: Uint8Array<ArrayBuffer>,
  ) {
    const rgba = new Uint8ClampedArray(
      bytes.buffer,
      bytes.byteOffset,
      bytes.length,
    );
    ctx.putImageData(new ImageData(rgba, w, h), x, y);
  },
});

login.onclick = () => {
  login.disabled = true;
  message.textContent = "Signing in…";
  const worker = new Worker("./worker.js", { type: "module" });
  function failed() {
    worker.terminate();
    message.textContent = "Could not open the demo. Reload to try again.";
  }
  worker.onerror = failed;
  worker.onmessage = async ({ data }) => {
    if (data.error) return failed();
    if (data.titles) {
      login.hidden = true;
      message.textContent = "Choose a note.";
      data.titles.forEach((title: string, index: number) => {
        const button = document.createElement("button");
        button.textContent = title;
        button.onclick = () => {
          notes.replaceChildren();
          section.querySelector("h2")!.textContent = title;
          message.textContent = "Opening…";
          worker.postMessage(index);
        };
        notes.append(button);
      });
      return;
    }
    worker.terminate();
    try {
      await init();
      paper = new Paper(data.page);
      section.hidden = false;
      message.textContent =
        "Sample page · New strokes will disappear on reload.";
      output.textContent = "Move the pen over the page.";
    } catch {
      failed();
    }
  };
};

let active: number | undefined;
let frame = 0;
let count = 0,
  raw = 0,
  grouped = 0,
  predicted = 0,
  low = 1,
  high = 0;
let lastPen = -Infinity;
canvas.oncontextmenu = (e) => e.preventDefault();
canvas.addEventListener("pointerrawupdate", () => raw++);
function sample(e: PointerEvent, rect: DOMRect) {
  const x = ((e.clientX - rect.left) * canvas.width) / rect.width;
  const y = ((e.clientY - rect.top) * canvas.height) / rect.height;
  paper.sample(e.pointerType === "pen", e.type === "pointerup", [
    x,
    y,
    e.pressure,
    e.tiltX,
    e.tiltY,
    e.twist,
    e.timeStamp,
  ]);
  if (e.pressure > 0) {
    low = Math.min(low, e.pressure);
    high = Math.max(high, e.pressure);
  }
  count++;
}
function report(e: PointerEvent) {
  const range = high ? low.toFixed(2) + "–" + high.toFixed(2) : "—";
  output.textContent = [
    e.pointerType,
    e.type,
    "pressure " + range,
    "tilt " + e.tiltX + "/" + e.tiltY,
    "buttons " + e.buttons,
    "samples " + count,
    "coalesced " + grouped,
    "raw " + raw,
    "predicted " + predicted,
  ].join(" · ");
}
canvas.onpointerdown = (e) => {
  if (e.pointerType === "pen") lastPen = e.timeStamp;
  if (
    active !== undefined ||
    e.button !== 0 ||
    (e.pointerType !== "pen" && e.timeStamp - lastPen < 500)
  ) {
    report(e);
    return;
  }
  active = e.pointerId;
  if (e.isTrusted) canvas.setPointerCapture(active);
  count = raw = grouped = predicted = high = 0;
  low = 1;
  sample(e, canvas.getBoundingClientRect());
  paper.draw(false);
  report(e);
};
canvas.onpointermove = (e) => {
  if (e.pointerType === "pen") lastPen = e.timeStamp;
  if (active === undefined) {
    report(e);
    return;
  }
  if (e.pointerId !== active) return;
  const rect = canvas.getBoundingClientRect();
  const batch = e.getCoalescedEvents?.() ?? [];
  grouped += batch.length;
  predicted += e.getPredictedEvents?.().length ?? 0;
  for (const point of batch.length ? batch : [e]) sample(point, rect);
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0;
      paper.draw(false);
      report(e);
    });
};
function finish(e: PointerEvent) {
  if (e.pointerId !== active) return;
  active = undefined;
  if (e.pointerType === "pen") lastPen = e.timeStamp;
  cancelAnimationFrame(frame);
  frame = 0;
  if (e.type === "pointerup") sample(e, canvas.getBoundingClientRect());
  paper.draw(true);
  report(e);
}
canvas.onpointerup =
  canvas.onpointercancel =
  canvas.onlostpointercapture =
    finish;
