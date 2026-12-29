// The way to the worker that does all networking, encryption and merging.

let worker: Worker | undefined;
export const isOn = () => !!worker;

export function connect(receive: (data: any) => void, broken: () => void) {
  worker = new Worker(new URL("./worker.js", import.meta.url), {
    type: "module",
  });
  worker.onmessage = ({ data }) => receive(data);
  worker.onerror = broken;
}
export const post = (message: object) => worker?.postMessage(message);
export function disconnect() {
  worker?.terminate();
  worker = undefined;
}
