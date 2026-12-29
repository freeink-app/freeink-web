// The way to the worker that does all networking, encryption and merging.

// `spare` loads while somebody types a password.
let worker: Worker | undefined, spare: Worker | undefined;
export const isOn = () => !!worker;

export function prepare() {
  if (spare) return;
  spare = new Worker(new URL("./worker.js", import.meta.url), {
    type: "module",
  });
  spare.onerror = () => (spare = undefined);
}
export function connect(receive: (data: any) => void, broken: () => void) {
  prepare();
  worker = spare!;
  spare = undefined;
  worker.onmessage = ({ data }) => receive(data);
  worker.onerror = broken;
}
export const post = (message: object) => worker?.postMessage(message);
export function disconnect() {
  worker?.terminate();
  worker = undefined;
}
