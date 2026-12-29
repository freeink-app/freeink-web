import init, { Renderer } from "./ink.js";

const ready = init().then(() => Renderer.create());
const fields = new Set(
  "kind id tool inkVersion points color width cut smoothing dashed erasures shape x y x2 y2 src w h locked text weight font size".split(
    " ",
  ),
);
onmessage = async ({ data }) => {
  try {
    const renderer = await ready;
    if (data.file) renderer.load(data.file);
    const page = JSON.parse(data.doc);
    const height = page.pdf?.height ?? (page.landscape ? 576 : 1056);
    if (
      !(height >= 1 && height <= 8000) ||
      !Array.isArray(page.items) ||
      !page.template
    )
      throw Error();
    const width = Math.max(
      82,
      Math.min(
        3264,
        Math.round(data.width),
        Math.floor(Math.sqrt((4000000 * 816) / height)),
      ),
    );
    const warning =
      Object.keys(page).some(
        (k) => !["id", "template", "pdf", "items", "landscape"].includes(k),
      ) ||
      page.items.some((item: Record<string, unknown>) =>
        Object.keys(item).some((k) => !fields.has(k)),
      );
    const accessibleText = page.items
      .filter(
        (i: { kind: string; erasures?: unknown[] }) =>
          i.kind === "text" && !i.erasures?.length,
      )
      .map((i: { text: string }) => i.text)
      .join("\n");
    // What is left where the eraser goes. It only takes strokes, see cloud/src/write.rs.
    const items = page.items.filter(
      (i: { kind: string }) => i.kind !== "stroke",
    );
    const bare =
      data.bare && renderer.page(JSON.stringify({ ...page, items }), width);
    const bytes =
      data.bare === "only" ? undefined : renderer.page(data.doc, width);
    postMessage(
      {
        bytes,
        bare,
        width,
        warning,
        accessibleText,
        height,
        template: JSON.stringify(page.template),
      },
      { transfer: [bytes, bare].filter((b) => b).map((b) => b.buffer) },
    );
  } catch {
    postMessage({ error: true });
  }
};
