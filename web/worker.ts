import init, { Reader } from "./cloud.js";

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
    if (token) xhr.setRequestHeader("Authorization", "Bearer " + token);
    if (body.length && method === "POST")
      xhr.setRequestHeader("Content-Type", "application/json");
    try {
      xhr.send(body.length ? body : null);
    } catch (error) {
      postMessage({ disconnected: true });
      throw error;
    }
    statusCode = xhr.status;
    if (token && statusCode === 401) postMessage({ expired: true });
    return new Uint8Array(xhr.response);
  },
  responseStatus: () => statusCode,
});

let username = "";
let reader: Reader | undefined;
let decoder: Worker | undefined;
let current: string | undefined;
let currentNote: number | undefined;
let watchdog: number;

function broken() {
  clearTimeout(watchdog);
  decoder?.terminate();
  decoder = undefined;
  current = undefined;
  postMessage({ error: "page" });
}

onmessage = async ({ data }) => {
  if (data.logout) {
    decoder?.terminate();
    clearTimeout(watchdog);
    try {
      reader?.logout();
      postMessage({ ended: true });
    } catch {
      postMessage({ ended: false });
    }
    return;
  }
  if (!reader) {
    try {
      await init();
      username = data.user;
      reader = new Reader(username, data.password);
      data.password = "";
      postMessage({ notes: JSON.parse(reader.list()) });
    } catch {
      const error = reader ? "list" : "login";
      try {
        reader?.logout();
      } catch {
        /* The session may already be unavailable. */
      }
      postMessage({ error });
    }
    return;
  }
  if (data.renew) {
    try {
      if (data.user !== username) throw Error();
      reader.renew(username, data.password);
      postMessage({ renewed: true });
    } catch {
      postMessage({ renewed: false });
    } finally {
      data.password = "";
    }
    return;
  }
  if (data.save) {
    const { index, page, create } = data.save;
    try {
      const saved = JSON.parse(reader.save(index, page, create, Date.now()));
      postMessage({ saved });
    } catch {
      postMessage({ failed: true });
    }
    return;
  }
  if (data.edit) {
    const { index, page, command } = data.edit;
    try {
      const history = reader.edit(index, page, command);
      postMessage({
        edited: true,
        index,
        page,
        history,
        refresh: !command.includes('"kind":"stroke"'),
      });
    } catch {
      postMessage({ editFailed: true });
    }
    return;
  }
  try {
    if (current && currentNote !== data.index) {
      decoder?.terminate();
      decoder = undefined;
      current = undefined;
    }
    currentNote = data.index;
    const doc = reader.open(data.index, data.page);
    const id = reader.pdf_id();
    const file = id && current !== id ? reader.pdf_bytes() : undefined;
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
  } catch {
    broken();
  }
};
