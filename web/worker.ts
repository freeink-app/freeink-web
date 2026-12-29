import init, { Reader } from "./cloud.js";

// An object has at most 8 MB, which takes 5 minutes at 28 KB/s. A larger file has several.
const OBJECT_TIME = 300_000,
  TIME = 60_000;
let statusCode = 0;
Object.assign(globalThis, {
  request(
    method: string,
    path: string,
    token: string,
    body: Uint8Array<ArrayBuffer>,
  ) {
    const xhr = new XMLHttpRequest();
    xhr.open(method, path, false);
    xhr.responseType = "arraybuffer";
    const isObject = /^\/v1\/(objects|shared\/[^/]+)\//.test(path);
    xhr.timeout = isObject ? OBJECT_TIME : TIME;
    if (token) xhr.setRequestHeader("Authorization", "Bearer " + token);
    if (body.length && method === "POST")
      xhr.setRequestHeader("Content-Type", "application/json");
    xhr.send(body.length ? body : null);
    statusCode = xhr.status;
    if (token && statusCode === 401) postMessage({ expired: true });
    return new Uint8Array(xhr.response);
  },
  responseStatus: () => statusCode,
});

let username = "";
let reader: Reader | undefined;
let visiting = false;
let decoder: Worker | undefined;
let current: string | undefined;
let currentNote: number | undefined;
let watchdog: number;

const reason = (error: unknown) =>
  error instanceof Error ? error.message : "refused";
function broken() {
  clearTimeout(watchdog);
  decoder?.terminate();
  decoder = undefined;
  current = undefined;
  postMessage({ error: "page" });
}
const news = () => postMessage({ news: JSON.parse(reader!.refresh()) });

async function signIn(data: { user: string; password: string }) {
  try {
    await init();
    username = data.user;
    reader = new Reader(username, data.password);
    data.password = "";
    postMessage({ session: JSON.parse(reader.session()) });
    news();
  } catch (error) {
    const signedOut = reader ? "list" : reason(error);
    try {
      reader?.logout();
    } catch {
      /* The session may already be unavailable. */
    }
    postMessage({ signedOut });
  }
}

async function visit(link: string) {
  try {
    await init();
    reader = Reader.visit(link);
    visiting = true;
    news();
  } catch (error) {
    postMessage({ signedOut: reason(error) });
  }
}

function draw(data: { index: number; page: string; width: number }) {
  try {
    if (current && currentNote !== data.index) {
      decoder?.terminate();
      decoder = undefined;
      current = undefined;
    }
    currentNote = data.index;
    const doc = reader!.open(data.index, data.page);
    const id = reader!.pdf_id();
    const file = id && current !== id ? reader!.pdf_bytes() : undefined;
    if (!decoder) {
      decoder = new Worker("./render.js", { type: "module" });
      decoder.onerror = broken;
      decoder.onmessage = ({ data }) => {
        clearTimeout(watchdog);
        if (data.error) {
          broken();
          return;
        }
        postMessage(data, { transfer: [data.bytes.buffer] });
      };
    }
    if (id) current = id;
    watchdog = setTimeout(broken, 15000);
    decoder.postMessage(
      { doc, file, width: data.width },
      file ? [file.buffer] : [],
    );
  } catch (error) {
    const why = reason(error);
    if (why === "offline" || (visiting && why === "busy"))
      postMessage({ failed: why });
    // The owner ended the link, or sent another copy.
    if (visiting && why === "missing")
      try {
        news();
      } catch (error) {
        postMessage({ signedOut: reason(error) });
      }
    broken();
  }
}

onmessage = async ({ data }) => {
  if (data.logout) {
    decoder?.terminate();
    clearTimeout(watchdog);
    let ended = true;
    try {
      reader?.logout();
    } catch {
      ended = false;
    }
    postMessage({ ended });
  } else if (data.link) await visit(data.link);
  else if (!reader) await signIn(data);
  else if (data.renew) {
    try {
      if (data.user !== username) throw Error("wrong");
      reader.renew(username, data.password);
      postMessage({ session: JSON.parse(reader.session()), renewed: true });
    } catch (error) {
      postMessage({ refused: reason(error) });
    }
    data.password = "";
  } else if (data.refresh) {
    try {
      news();
    } catch (error) {
      postMessage({ stale: reason(error) });
    }
  } else if (data.save) {
    const { index, page, task } = data.save;
    try {
      const now = Date.now();
      const saved = JSON.parse(
        reader.save(index, page, task && JSON.stringify(task), data.other, now),
      );
      postMessage({ saved });
      if (saved.news) news();
    } catch (error) {
      postMessage({ failed: reason(error) });
    }
  } else if (data.edit) {
    const { index, page, command } = data.edit;
    try {
      const history = reader.edit(index, page, command);
      const refresh = !command.includes('"kind":"stroke"');
      postMessage({ edited: { index, page, history, refresh } });
    } catch (error) {
      postMessage({ failed: reason(error) });
    }
  } else if (data.listDeleted) {
    try {
      postMessage({ deleted: JSON.parse(reader.deleted()) });
    } catch {
      postMessage({ deleted: null });
    }
  } else if (data.giveUp) reader.give_up(data.giveUp.index, data.giveUp.page);
  else draw(data);
};
