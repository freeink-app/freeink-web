// Shapes, texts, pictures, and what is selected on a page. All of it lies in a layer over the
// canvas until the worker has drawn it.
import { label, t } from "./dom.js";
import { Drawing } from "./ink.js";

type Point = [number, number];
type Box = [number, number, number, number];
// See `Do` in cloud/src/objects.rs.
type Command =
  | { do: "remove"; ids: string[] }
  | { do: "move"; ids: string[]; dx: number; dy: number }
  | { do: "copy"; ids: string[]; to: string[]; dx: number; dy: number }
  | { do: "add"; item: object }
  | { do: "text"; id: string; to: string }
  | { do: "fit"; id: string; to: Box };
type Words = {
  text: string;
  x: number;
  y: number;
  w: number;
  size: number;
  color: string;
};
export type Picked = {
  turn: number;
  ids: string[];
  box: Box;
  only: Words | { image: true } | null;
};
export type Look = {
  color: string;
  width: number;
  shape: string;
  dashed: boolean;
  square: boolean;
};
export type Tool = "select" | "text" | "shape";
export const isObject = (tool: string): tool is Tool =>
  ["select", "text", "shape"].includes(tool);

const PAGE = 816;
const near = (n: number, low: number, high: number) =>
  Math.min(Math.max(low, high), Math.max(low, n));
const svg = (name: string, values: Record<string, string | number>) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const key in values) node.setAttribute(key, String(values[key]));
  return node;
};

function outline(line: Float64Array) {
  let d = "";
  for (let i = 0; i < line.length; i += 2)
    d += (i ? "L" : "M") + line[i] + " " + line[i + 1];
  return d;
}

export function objects(
  commit: (card: HTMLElement, command?: string) => void,
  pick: (card: HTMLElement, turn: number, area: Point[]) => void,
) {
  let turn = 0,
    asked: HTMLElement | undefined,
    selected: { layer: HTMLElement; remove: () => void } | undefined,
    editor: (() => void) | undefined,
    // A new text, until something is typed.
    fresh = false;
  const send = (card: HTMLElement, command: Command) =>
    commit(card, JSON.stringify(command));
  const heightOf = (card: HTMLElement) =>
    Number(card.querySelector("canvas")?.dataset.height ?? 1056);

  function layer(card: HTMLElement) {
    const node = document.createElement("div");
    node.className = "layer";
    // There may be a line above the canvas.
    node.style.top = card.querySelector("canvas")!.offsetTop + "px";
    card.append(node);
    return node;
  }
  function drawing(card: HTMLElement) {
    const over = layer(card),
      path = svg("path", { fill: "none" }),
      frame = svg("svg", { viewBox: `0 0 ${PAGE} ${heightOf(card)}` });
    frame.append(path);
    over.append(frame);
    return { over, path };
  }

  // One gesture on the canvas. Returns how to end it from outside.
  function drag(
    e: PointerEvent,
    node: HTMLElement,
    card: HTMLElement,
    move: (at: Point) => void,
    done: (at: Point, moved: boolean, given: boolean) => void,
  ) {
    const r = card.querySelector("canvas")!.getBoundingClientRect(),
      scale = PAGE / r.width,
      height = heightOf(card);
    const place = (p: PointerEvent): Point => [
      near((p.clientX - r.left) * scale, 0, PAGE),
      near((p.clientY - r.top) * scale, 0, height),
    ];
    let moved = false,
      over = false,
      last = place(e);
    const finish = (given: boolean) => {
      if (over) return;
      over = true;
      for (const name of names) node.removeEventListener(name, on as any);
      done(last, moved, given);
    };
    const names = [
      "pointermove",
      "pointerup",
      "pointercancel",
      "lostpointercapture",
    ];
    function on(p: PointerEvent) {
      if (p.pointerId !== e.pointerId) return;
      if (p.type === "pointermove" || p.type === "pointerup") last = place(p);
      if (Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) >= 6)
        moved = true;
      if (p.type !== "pointermove") finish(p.type !== "pointercancel");
      else if (moved) move(last);
    }
    for (const name of names) node.addEventListener(name, on as any);
    if (e.isTrusted) node.setPointerCapture(e.pointerId);
    return { from: last, finish };
  }

  function unselect() {
    turn++;
    asked = undefined;
    selected?.layer.remove();
    selected = undefined;
  }
  function finish() {
    editor?.();
    unselect();
  }

  function down(
    tool: Tool,
    e: PointerEvent,
    canvas: HTMLCanvasElement,
    look: Look,
    over: () => void,
  ) {
    e.preventDefault();
    finish();
    const card = canvas.parentElement!;
    if (tool === "text") {
      const it = drag(
        e,
        canvas,
        card,
        () => {},
        ([x, y], moved, given) => {
          over();
          if (!given || moved) return;
          const left = near(x, 8, PAGE - 120);
          // At once, or a tablet shows no keyboard. Perhaps there is a text to open instead.
          write(card, {
            text: "",
            x: left,
            y: near(y - look.width * 0.72, 0, heightOf(card) - look.width * 2),
            w: Math.min(500, PAGE - 16 - left),
            size: look.width,
            color: look.color,
          });
          fresh = true;
          asked = card;
          pick(card, turn, [[x, y]]);
        },
      );
      return it.finish;
    }
    const { over: above, path } = drawing(card);
    const isShape = tool === "shape";
    if (isShape) {
      path.setAttribute("stroke", look.color);
      path.setAttribute("stroke-width", String(look.width));
      // The same as `dashes` in freeink-ink.
      const dash = String(look.width * 2 + 4);
      if (look.dashed) path.setAttribute("stroke-dasharray", dash);
    } else path.setAttribute("class", "lasso");
    let area: Point[] = [];
    const figure = ([x, y]: Point, [x2, y2]: Point) =>
      new Drawing(look.shape, x, y, x2, y2, look.width);
    const it = drag(
      e,
      canvas,
      card,
      (at) => {
        if (isShape) {
          const drawing = figure(it.from, at);
          path.setAttribute("d", outline(drawing.line()));
          return drawing.free();
        }
        const [x, y] = it.from;
        if (look.square) area = [[at[0], y], at, [x, at[1]], it.from];
        else area.push(at);
        const line = [it.from, ...area].map((p) => p.join(" ")).join("L");
        path.setAttribute("d", "M" + line);
      },
      (at, moved, given) => {
        over();
        if (!isShape) {
          above.remove();
          if (!given) return;
          asked = card;
          pick(card, turn, moved ? [it.from, ...area] : [it.from]);
        } else if (!given || !moved) above.remove();
        else {
          above.classList.add("late");
          const drawing = figure(it.from, at);
          const item = JSON.parse(drawing.item(look.color, look.dashed));
          drawing.free();
          send(card, { do: "add", item });
        }
      },
    );
    return it.finish;
  }

  function write(card: HTMLElement, words: Words, id?: string) {
    const over = layer(card),
      area = document.createElement("textarea"),
      canvas = card.querySelector("canvas")!,
      scale = canvas.clientWidth / PAGE;
    area.rows = 1;
    area.value = words.text;
    area.ariaLabel = t("text");
    area.maxLength = 50000;
    const dot = canvas.width / PAGE;
    const [r, g, b] = canvas
      .getContext("2d")!
      .getImageData(
        Math.max(0, Math.round((words.x - 4) * dot)),
        Math.max(0, Math.round((words.y - 4) * dot)),
        1,
        1,
      ).data;
    Object.assign(area.style, {
      left: words.x * scale + "px",
      top: words.y * scale + "px",
      width: words.w * scale + "px",
      fontSize: words.size * scale + "px",
      color: words.color,
      background: `rgb(${r} ${g} ${b})`,
    });
    const grow = () => {
      area.style.height = "auto";
      area.style.height = area.scrollHeight + "px";
    };
    fresh = false;
    area.oninput = () => {
      fresh = false;
      grow();
    };
    area.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey)))
        finish();
    };
    editor = () => {
      editor = undefined;
      const text = area.value.trimEnd();
      if (text === words.text) return over.remove();
      area.readOnly = true;
      over.classList.add("late");
      if (!id)
        commit(
          card,
          JSON.stringify({ kind: "text", ...words, text, weight: 400 }),
        );
      else if (text) send(card, { do: "text", id, to: text });
      else send(card, { do: "remove", ids: [id] });
    };
    over.append(area);
    grow();
    area.focus();
  }

  function select(card: HTMLElement, { ids, box, only }: Picked) {
    let [x, y, w, h] = box;
    const over = layer(card),
      frame = document.createElement("div"),
      bar = document.createElement("div"),
      height = heightOf(card);
    frame.className = "selection";
    frame.tabIndex = 0;
    frame.role = "group";
    frame.ariaLabel = t("selection");
    const show = () => {
      Object.assign(frame.style, {
        left: (x / PAGE) * 100 + "%",
        top: (y / height) * 100 + "%",
        width: (w / PAGE) * 100 + "%",
        height: (h / height) * 100 + "%",
      });
      bar.classList.toggle("below", y < 60);
    };
    const move = (dx: number, dy: number) => {
      dx = near(x + dx, 0, PAGE - w) - x;
      dy = near(y + dy, 0, height - h) - y;
      x += dx;
      y += dy;
      show();
      return [dx, dy];
    };
    const put = (dx: number, dy: number) => {
      if (dx || dy) send(card, { do: "move", ids, dx, dy });
    };
    const remove = () => {
      unselect();
      send(card, { do: "remove", ids });
    };
    // A copy a little beside it, which is selected then.
    const copy = () => {
      const by = (end: number, limit: number) => (end + 18 > limit ? -18 : 18),
        dx = by(x + w, PAGE),
        dy = by(y + h, height),
        to = ids.map(() => crypto.randomUUID());
      unselect();
      send(card, { do: "copy", ids, to, dx, dy });
      const words = only && "text" in only;
      select(card, {
        turn,
        ids: to,
        box: [x + dx, y + dy, w, h],
        only: words ? { ...only, x: only.x + dx, y: only.y + dy } : only,
      });
    };
    const act = (key: "edit" | "duplicate" | "remove", work: () => void) => {
      const b = document.createElement("button");
      label(b, key);
      if (key === "remove") b.className = "bad";
      b.onpointerdown = (e) => e.stopPropagation();
      b.onclick = work;
      bar.append(b);
    };
    if (only && "text" in only)
      act("edit", () => {
        unselect();
        write(card, only, ids[0]);
      });
    act("duplicate", copy);
    act("remove", remove);
    // What is moved goes along as a picture.
    const lift = () => {
      const from = card.querySelector("canvas")!,
        picture = document.createElement("canvas"),
        dot = from.width / PAGE;
      picture.width = Math.max(1, Math.round(w * dot));
      picture.height = Math.max(1, Math.round(h * dot));
      picture.getContext("2d")!.drawImage(from, -x * dot, -y * dot);
      picture.className = "lifted";
      frame.prepend(picture);
      return picture;
    };
    frame.onpointerdown = (e) => {
      if (e.button) return;
      e.preventDefault();
      e.stopPropagation();
      frame.focus({ preventScroll: true });
      const start: Point = [x, y];
      let picture: HTMLElement | undefined;
      const it = drag(
        e,
        frame,
        card,
        (at) => {
          picture ??= lift();
          move(
            start[0] + at[0] - it.from[0] - x,
            start[1] + at[1] - it.from[1] - y,
          );
        },
        (_, moved, given) => {
          picture?.remove();
          if (!given) [x, y] = start;
          show();
          if (given && moved) put(x - start[0], y - start[1]);
        },
      );
    };
    frame.onkeydown = (e) => {
      if (e.target !== frame) return;
      const step = {
        ArrowLeft: [-8, 0],
        ArrowRight: [8, 0],
        ArrowUp: [0, -8],
        ArrowDown: [0, 8],
      }[e.key];
      if (step) {
        const [dx, dy] = move(step[0], step[1]);
        put(dx, dy);
      } else if (e.key === "Delete" || e.key === "Backspace") remove();
      else if (e.key === "Escape") unselect();
      else if (e.key.toLowerCase() === "d" && (e.ctrlKey || e.metaKey)) copy();
      else return;
      e.preventDefault();
    };
    if (only && "image" in only) {
      const corner = document.createElement("i");
      corner.onpointerdown = (e) => {
        if (e.button) return;
        e.preventDefault();
        e.stopPropagation();
        const [w0, h0] = [w, h];
        drag(
          e,
          corner,
          card,
          (at) => {
            const most = Math.min((PAGE - x) / w0, (height - y) / h0);
            const by = near((at[0] - x) / w0, 24 / Math.min(w0, h0), most);
            [w, h] = [w0 * by, h0 * by];
            show();
          },
          (_, moved, given) => {
            if (!given) [w, h] = [w0, h0];
            show();
            if (given && moved)
              send(card, { do: "fit", id: ids[0], to: [x, y, w, h] });
          },
        );
      };
      frame.append(corner);
    }
    bar.className = "bar";
    frame.append(bar);
    over.append(frame);
    show();
    frame.focus({ preventScroll: true });
    selected = { layer: over, remove };
  }

  function picked(data: Picked) {
    const card = asked;
    if (data.turn !== turn || !card?.isConnected) return;
    asked = undefined;
    if (!editor) {
      if (data.ids.length) select(card, data);
    } else if (fresh && data.only && "text" in data.only) {
      editor();
      write(card, data.only, data.ids[0]);
    }
  }

  return { down, finish, picked, isWriting: () => !!editor };
}

// Drawn anew, so nothing of its place or camera is left in it.
export async function readPicture(file: File) {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const by = Math.min(
    1,
    4096 / Math.max(width, height),
    Math.sqrt(4e6 / (width * height)),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(width * by));
  canvas.height = Math.max(1, Math.floor(height * by));
  const to = canvas.getContext("2d")!;
  const read = async (kind: string) => {
    if (kind === "image/jpeg") {
      to.fillStyle = "#fff";
      to.fillRect(0, 0, canvas.width, canvas.height);
    }
    to.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject()), kind, 0.9),
    );
  };
  let blob = await read(file.type === "image/jpeg" ? file.type : "image/png");
  if (blob.size > 6e6) blob = await read("image/jpeg");
  bitmap.close();
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  return { src, width: canvas.width, height: canvas.height };
}
