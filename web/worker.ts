import init, { Reader } from "./cloud.js";

// An object has at most 8 MB, which takes 5 minutes at 28 KB/s. A larger file has several.
const OBJECT_TIME = 300_000,
  TIME = 60_000;
// The server allows 40 for one account, and there may be other devices.
const AT_ONCE = 12;
let statusCode = 0,
  token = "";
// Rust asks for one object after the other. Each takes a while to come, so they are brought together
// before. What is not here `request` gets itself, and it also deals with what went wrong.
const brought = new Map<string, { done: Promise<void>; bytes?: Uint8Array }>();
function bring(path: string) {
  let object = brought.get(path);
  if (object) return object.done;
  object = { done: Promise.resolve() };
  const get = async (it: typeof object) => {
    try {
      const answer = await fetch(path, {
        headers: token ? { Authorization: "Bearer " + token } : {},
        signal: AbortSignal.timeout(OBJECT_TIME),
      });
      if (!answer.ok) throw Error();
      it.bytes = new Uint8Array(await answer.arrayBuffer());
    } catch {
      if (brought.get(path) === it) brought.delete(path);
    }
  };
  brought.set(path, object);
  return (object.done = get(object));
}
// While a note is shared, what Rust sends is sent together, too.
let uploads: Promise<void>[] | undefined;
const problems: Record<string, string> = {
  quota_exceeded: "full",
  too_large: "large",
  too_many_requests: "busy",
};
async function put(path: string, body: Uint8Array<ArrayBuffer>) {
  const answer = await fetch(path, {
    method: "PUT",
    body,
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(OBJECT_TIME),
  }).catch(() => {
    throw Error("offline");
  });
  if (answer.ok) return;
  if (answer.status === 401) postMessage({ expired: true });
  const failure = await answer.json().catch(() => ({}));
  throw Error(problems[failure.error] ?? "refused");
}
async function bringAll(paths: string[]) {
  const left = paths.values();
  const some = async () => {
    for (const path of left) await bring(path);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, some));
}

Object.assign(globalThis, {
  request(
    method: string,
    path: string,
    token: string,
    body: Uint8Array<ArrayBuffer>,
  ) {
    const bytes = brought.get(path)?.bytes;
    if (bytes && method === "GET") {
      brought.delete(path);
      statusCode = 200;
      return bytes;
    }
    if (uploads && method === "PUT" && path.startsWith("/v1/objects/")) {
      // `body` is a piece of the memory of Rust.
      uploads.push(put(path, body.slice()));
      statusCode = 204;
      return new Uint8Array();
    }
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

// Begins before anybody signs in.
let ready: Promise<unknown> | undefined;
const load = () =>
  (ready ??= init().catch((error) => {
    ready = undefined;
    throw error;
  }));
load().catch(() => {});

let username = "";
let reader: Reader | undefined;
let visiting = false;
let decoder: Worker | undefined;
let current: string | undefined;
let currentNote: number | undefined;
let turn: number | undefined;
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
function renderer() {
  if (decoder) return decoder;
  decoder = new Worker("./render.js", { type: "module" });
  decoder.onerror = broken;
  decoder.onmessage = ({ data }) => {
    clearTimeout(watchdog);
    if (data.error) {
      broken();
      return;
    }
    const pictures = [data.bytes, data.bare].filter((b) => b);
    postMessage(data, { transfer: pictures.map((b) => b.buffer) });
  };
  return decoder;
}
function entered(renewed?: boolean) {
  const session = JSON.parse(reader!.session());
  token = session.token;
  session.user = username;
  postMessage({ session, renewed });
}
const news = () => postMessage({ news: JSON.parse(reader!.refresh()) });

async function signIn(data: {
  user: string;
  password: string;
  resume?: { id: number; token: string; key: string };
}) {
  const { resume } = data;
  try {
    await load();
    username = data.user;
    reader = resume
      ? Reader.resume(resume.token, resume.key, resume.id)
      : new Reader(username, data.password);
    data.password = "";
    entered();
    await bringAll(reader.ahead());
    news();
    renderer();
  } catch (error) {
    const signedOut = reader && !resume ? "list" : reason(error);
    try {
      if (!resume) reader?.logout();
    } catch {
      /* The session may already be unavailable. */
    }
    postMessage({ signedOut });
  }
}

async function visit(link: string) {
  try {
    await load();
    reader = Reader.visit(link);
    visiting = true;
    renderer();
    news();
  } catch (error) {
    postMessage({ signedOut: reason(error) });
  }
}

async function draw(data: {
  index: number;
  page: string;
  width: number;
  next: string[];
  bare?: "too" | "only";
  // The way of the eraser for whole things so far. `turn` tells one swipe from another.
  way?: string;
  turn?: number;
}) {
  try {
    if (current && currentNote !== data.index) {
      decoder?.terminate();
      decoder = undefined;
      current = undefined;
    }
    currentNote = data.index;
    const paths = (page: string) => reader!.page_paths(data.index, page);
    const mine = paths(data.page),
      soon = data.next.flatMap(paths);
    for (const path of brought.keys())
      if (!mine.includes(path) && !soon.includes(path)) brought.delete(path);
    const here = bringAll(mine);
    bringAll(soon);
    await here;
    let doc: string | undefined;
    if (data.way) {
      const isNew = turn !== data.turn;
      turn = data.turn;
      doc = reader!.strike(data.index, data.page, data.way, isNew);
      if (!doc) return postMessage({ same: true });
    } else doc = reader!.open(data.index, data.page);
    const id = reader!.pdf_id();
    const isNew = id && current !== id;
    if (isNew) await bringAll(reader!.pdf_paths());
    const file = isNew ? reader!.pdf_bytes() : undefined;
    const to = renderer();
    if (id) current = id;
    watchdog = setTimeout(broken, 15000);
    const { width, bare } = data;
    to.postMessage({ doc, file, width, bare }, file ? [file.buffer] : []);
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

// The top of a page for the list of notes. It has a renderer of its own, so that nothing here can
// mix with the note that is open.
let small: Worker | undefined, smallWatchdog: number;
// Pieces of 8 MB. The list would load too much with larger PDF files.
const SMALL_PDF = 1;
async function cover(data: { index: number; page: string; width: number }) {
  const { index, page } = data;
  const failed = () => {
    clearTimeout(smallWatchdog);
    small?.terminate();
    small = undefined;
    postMessage({ cover: data });
  };
  try {
    await bringAll(reader!.page_paths(index, page));
    const doc = reader!.open(index, page);
    const paths = reader!.pdf_paths();
    if (paths.length > SMALL_PDF)
      return postMessage({ cover: { ...data, large: true } });
    await bringAll(paths);
    const file = paths.length ? reader!.pdf_bytes() : undefined;
    small ??= new Worker("./render.js", { type: "module" });
    small.onerror = failed;
    small.onmessage = ({ data: { error, bytes, width } }) => {
      if (error) return failed();
      clearTimeout(smallWatchdog);
      postMessage(
        { cover: { index, page, width, bytes } },
        { transfer: [bytes.buffer] },
      );
    };
    smallWatchdog = setTimeout(failed, 15000);
    small.postMessage(
      { doc, file, width: data.width },
      file ? [file.buffer] : [],
    );
  } catch {
    postMessage({ cover: data });
  }
}

// The note as the server has it now, after its last news.
let stopped = 0;
async function share(data: {
  index: number;
  link?: string;
  days: number;
  turn: number;
}) {
  const isOver = () => data.turn <= stopped;
  if (isOver()) return;
  news();
  const count = reader!.share(data.index, data.link);
  for (let done = 0; done < count;) {
    postMessage({ sharing: [done, count] });
    const some = Math.min(AT_ONCE, count - done);
    await bringAll(reader!.share_paths(some));
    if (isOver()) return;
    uploads = [];
    const sent = uploads;
    try {
      for (let n = 0; n < some; n++) reader!.share_part();
    } finally {
      uploads = undefined;
      await Promise.all(sent);
    }
    done += some;
  }
  if (!isOver()) reader!.share_done(data.days);
}
async function links(before?: () => unknown) {
  try {
    await before?.();
    postMessage({ links: JSON.parse(reader!.links(location.origin)) });
  } catch (error) {
    postMessage({ linksFailed: reason(error) });
  }
}

async function handle(data: any) {
  if (data.logout) {
    decoder?.terminate();
    small?.terminate();
    clearTimeout(watchdog);
    clearTimeout(smallWatchdog);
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
      entered(true);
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
      // Ink of a pen is on the screen already.
      const refresh = !command.startsWith('{"kind":"stroke"');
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
  } else if (data.pick) {
    const { index, page, area, turn } = data.pick;
    try {
      const picked = JSON.parse(reader.pick(index, page, area));
      postMessage({ picked: { ...picked, turn } });
    } catch (error) {
      postMessage({ failed: reason(error) });
    }
  } else if (data.cover) await cover(data.cover);
  else if (data.links) await links();
  else if (data.share) await links(() => share(data.share));
  else if (data.endLink) await links(() => reader!.end_link(data.endLink));
  else if (data.giveUp) reader.give_up(data.giveUp.index, data.giveUp.page);
  else await draw(data);
}
// One after the other, as they came.
let last: Promise<void> = Promise.resolve();
onmessage = ({ data }) => {
  if (data.logout) stopped = Infinity;
  if ("stopShare" in data) {
    stopped = data.stopShare;
    return;
  }
  last = last.catch(() => {}).then(() => handle(data));
};
