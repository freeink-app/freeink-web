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

try {
  await init();
  const reader = new Reader();
  postMessage({ titles: reader.titles() });
  onmessage = ({ data }) => {
    try {
      postMessage({ page: reader.open(data) });
    } catch {
      postMessage({ error: true });
    }
  };
} catch {
  postMessage({ error: true });
}
