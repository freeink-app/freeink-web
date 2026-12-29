import { button, el, label, t } from "./dom.js";
import { post } from "./link.js";
import { byIndex, name, selected, showAll, take, type Note } from "./list.js";
import {
  arrange,
  input,
  openNote,
  pause,
  repaint,
  request,
  showPage,
  write,
  type Place,
} from "./pages.js";
import type { Label } from "./words.js";

// Each is also the text that says what to do. See `code` in cloud/src/lib.rs.
const failures = [
  "offline",
  "busy",
  "full",
  "large",
  "update",
  "refused",
] as const;
type Failure = (typeof failures)[number];
// A new page has the id zero, and one of a new note no index either.
const NEW = "00000000-0000-0000-0000-000000000000";
type Job = { index?: number; page: string; create?: string };
type Edit = Place & { command: string };

let edits: Edit[] = [],
  saving: Job | undefined,
  // The worker has a stroke or a save in its hands.
  working = false,
  focus: Place | undefined,
  timer = 0,
  due = 0,
  // Unknown until the browser says whether another tab writes.
  writing: boolean | undefined,
  release: (() => void) | undefined;
const dirty = new Map<string, Place>(),
  history = new Map<string, number>(),
  // Pages with news from elsewhere that wait until nothing is unsaved on them.
  waiting = new Map<string, Place>(),
  later: News[] = [];
export let failed: Failure | undefined,
  // Signed out after the last save.
  leaving = false,
  // The session has ended, but the same account can go on.
  expired = false;

const key = (p: Job) => p.index + "/" + p.page;
const edited = (p: Place) => edits.some((e) => key(e) === key(p));
export const pending = () =>
  !!(dirty.size || edits.length || saving || input.busy());
export const isCut = () => failed === "offline" || failed === "busy";
const enabled = () =>
  !!writing &&
  !failed &&
  !leaving &&
  navigator.onLine &&
  saving?.create === undefined;

function controls() {
  const allowed = enabled(),
    still = allowed && !pending(),
    flags = focus ? (history.get(key(focus)) ?? 0) : 0;
  button("create").disabled = !still;
  el("tools").hidden = !selected?.pages.length || selected.word || !writing;
  button("undo").disabled = !allowed || !(flags & 1) || working || !!saving;
  button("redo").disabled = !allowed || !(flags & 2) || working || !!saving;
  button("append").disabled = !still || (selected?.pages.length ?? 0) >= 2000;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-tool]"))
    b.disabled = !allowed;
  el("retry").hidden = !failed || expired;
  el("give-up").hidden = !(failed || expired) || !pending();
}
export function status(message?: Label) {
  const last = el("message").dataset.t;
  let shown = message ?? (last === "saved" ? last : undefined);
  if (expired) shown = "expired";
  else if (failed) shown = failed === "offline" && !pending() ? "away" : failed;
  else if (leaving) shown = "leaving";
  else if (writing === false) shown = "readonly";
  else if (pending()) shown = "waiting";
  label(el("message"), shown);
  el("sync").dataset.state = failed || expired ? "bad" : (shown ?? "");
  pause(leaving || expired || isCut());
  controls();
}
export function stop(why: string) {
  input.finish();
  working = false;
  failed = failures.find((f) => f === why) ?? "refused";
  status();
}
export function reconnected() {
  if (isCut() && !pending()) failed = undefined;
  status();
}

// One tab writes, or two would send the same note at once.
export function acquire(isMine: () => boolean) {
  if (!navigator.locks) writing = false;
  status();
  navigator.locks
    ?.request("freeink-writer", { ifAvailable: true }, async (lock) => {
      if (!isMine()) return;
      writing = !!lock;
      status();
      if (lock) await new Promise<void>((resolve) => (release = resolve));
    })
    .catch(() => {});
}

function send() {
  if (failed || expired || working) return;
  if (!navigator.onLine) return stop("offline");
  clearTimeout(timer);
  if (!saving && edits.length) {
    working = true;
    post({ edit: edits[0] });
  } else if (!saving && dirty.size) {
    if (input.busy() || Date.now() < due) {
      timer = setTimeout(send, Math.max(50, due - Date.now()));
      return;
    }
    saving = dirty.values().next().value;
  }
  if (saving) {
    working = true;
    post({ save: saving, other: t("other") });
  }
  controls();
}
function change(place: Place, command?: string) {
  for (const data of later.splice(0)) news(data);
  if (command) {
    focus = place;
    edits.push({ ...place, command });
    due = Date.now() + 1000;
    status();
    send();
  }
  settle();
}
write(enabled, edited, change);

function settle() {
  for (const [id, place] of waiting) {
    if (input.busy() || edited(place) || dirty.has(id)) continue;
    if (saving && key(saving) === id) continue;
    waiting.delete(id);
    repaint(place);
  }
}
export function applied(data: Place & { history: number; refresh: boolean }) {
  working = false;
  edits.shift();
  history.set(key(data), data.history);
  dirty.set(key(data), { index: data.index, page: data.page });
  if (data.refresh) repaint(data);
  else request();
  status();
  send();
}
export function saved(result: {
  note?: Note;
  page: string;
  merged: boolean;
  copy: boolean;
}) {
  const job = saving!,
    id = key(job);
  if (result.copy) input.finish();
  saving = undefined;
  working = false;
  dirty.delete(id);
  if (result.note) {
    const { index } = result.note;
    take([result.note]);
    if (result.copy) {
      history.delete(id);
      for (const edit of edits)
        if (key(edit) === id) Object.assign(edit, { index, page: result.page });
    }
    const isShown = selected && selected.index === job.index;
    if (!leaving && job.create === "") {
      if (isShown) arrange();
      showPage(result.page);
    } else if (!leaving && (!result.copy || isShown)) {
      focus = undefined;
      showAll();
      openNote(byIndex(index)!);
    }
  }
  if (result.merged) {
    history.delete(id);
    waiting.set(id, job as Place);
  }
  if (result.copy || result.merged)
    label(el("status"), result.copy ? "copy" : "merged");
  settle();
  status("saved");
  send();
}

// What another device wrote.
type News = {
  notes: Note[];
  pages: [number, string][];
  lost: [number, string][];
};
export function news(data: News) {
  // It could take the page away under the pen.
  if (input.busy()) {
    later.push(data);
    return;
  }
  take(data.notes);
  for (const [index, page] of data.pages) {
    const place = { index, page };
    history.delete(key(place));
    waiting.set(key(place), place);
  }
  for (const [index, page] of data.lost)
    dirty.set(index + "/" + page, { index, page });
  if (data.lost.length) label(el("status"), "restored");
  if (data.notes.some((n) => n.index === selected?.index)) arrange();
  settle();
  status();
  send();
}

export function retry() {
  if (!navigator.onLine) return;
  if (failed === "refused") post({ refresh: true });
  expired = false;
  failed = undefined;
  status();
  send();
}
// The page could not be added, but nothing that somebody wrote is lost.
export function noteIsGone() {
  saving = undefined;
  working = false;
  label(el("status"), "gone");
  status();
}

// Everything if the user is leaving, or only what cannot be saved. Returns whether to sign out.
export async function giveUp() {
  const stuck: Job[] = saving ? [saving] : edits.slice(0, 1);
  const signOut = leaving || expired || failed === "update";
  const all = signOut || !stuck.length;
  const places = new Map<string, Job>(stuck.map((p) => [key(p), p]));
  if (all) for (const p of [...edits, ...dirty.values()]) places.set(key(p), p);
  const lines = [...places.values()].map((p) => {
    const line = document.createElement("li"),
      note = byIndex(p.index);
    if (!note) line.textContent = t("create") + ": " + p.create;
    else {
      const n = note.pages.indexOf(p.page) + 1;
      const page = p.create === "" ? t("append") : t("pageNumber") + " " + n;
      line.textContent =
        name(note) + ", " + (n || p.create === "" ? page : t("removed"));
    }
    return line;
  });
  el("lost").replaceChildren(...lines);
  const dialog = el("lose") as HTMLDialogElement;
  dialog.returnValue = "";
  dialog.showModal();
  await new Promise((done) => (dialog.onclose = done));
  // It may have been saved in the meantime.
  if (dialog.returnValue !== "lose" || !(failed || expired)) return false;
  if (signOut) return true;
  for (const [id, place] of places) {
    edits = edits.filter((e) => key(e) !== id);
    dirty.delete(id);
    history.delete(id);
    post({ giveUp: place });
    if (place.create === undefined) waiting.set(id, place as Place);
  }
  saving = undefined;
  failed = undefined;
  settle();
  status();
  send();
  return false;
}

export function create(title: string) {
  if (!enabled() || pending()) return;
  saving = { page: NEW, create: title };
  status();
  send();
}
el("append").onclick = () => {
  if (!selected || !enabled() || pending()) return;
  saving = { index: selected.index, page: NEW, create: "" };
  status();
  send();
};
for (const action of ["undo", "redo"])
  el(action).onclick = () => {
    if (focus && enabled() && !input.busy()) change(focus, action);
  };
export function forgetFocus() {
  focus = undefined;
  controls();
}

export function leave() {
  leaving = true;
  status();
}
export function end() {
  expired = true;
  stop("offline");
}
// Forgets everything, also what is not saved.
export function clear() {
  clearTimeout(timer);
  release?.();
  release = focus = saving = failed = undefined;
  edits = [];
  later.length = 0;
  for (const map of [dirty, history, waiting]) map.clear();
  working = leaving = expired = false;
  writing = undefined;
  label(el("message"));
  el("retry").hidden = el("give-up").hidden = true;
}
