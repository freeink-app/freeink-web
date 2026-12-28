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
    xhr.send(body.length ? body : null);
    statusCode = xhr.status;
    return new Uint8Array(xhr.response);
  },
  responseStatus: () => statusCode,
});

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
      reader = new Reader(data.user, data.password);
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
