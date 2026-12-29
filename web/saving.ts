import { button, el, label, t } from "./dom.js";
import { post } from "./link.js";
import { changed } from "./covers.js";
import {
  byIndex,
  name,
  selected,
  showAll,
  take,
  touch,
  type Note,
} from "./list.js";
import {
  arrange,
  input,
  closeNote,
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
export type Paper = { template: string; landscape: boolean };
// See the same in cloud/src/manage.rs.
export type Task =
  | { create: Paper & { title: string } }
  | { append: null }
  | { title: string }
  | { folder: string | null }
  | { remove: string }
  | { move: { page: string; before: string | null } }
  | { delete: null }
  | { restore: string };
const names: Record<string, Label> = {
  create: "create",
  append: "append",
  title: "rename",
  folder: "moveNote",
  remove: "removePage",
  move: "movePage",
  delete: "removeNote",
  restore: "restore",
};
// Only ink is about one page. What makes a note has no index either.
const NONE = "00000000-0000-0000-0000-000000000000";
type Job = { index?: number; page: string; task?: Task };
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
  release: (() => void) | undefined,
  // Somebody else's note, from a link.
  visiting = false;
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
  !!(dirty.size || edits.length || saving || input.busy() || input.isWriting());
export const isCut = () => failed === "offline" || failed === "busy";
const enabled = () =>
  !!writing && !failed && !leaving && navigator.onLine && !saving?.task;

function controls() {
  const allowed = enabled(),
    still = allowed && !pending(),
    flags = focus ? (history.get(key(focus)) ?? 0) : 0;
  button("create").disabled = !still;
  button("trash-open").disabled = button("links-open").disabled = !still;
  const isOpen = !!selected?.pages.length;
  button("note-open").hidden = !isOpen || leaving || expired;
  button("note-open").disabled = button("page-open").disabled = !still;
  button("share-note").disabled = !!selected?.unreadable;
  el("history").hidden = el("tools").hidden =
    !isOpen || selected!.word || !writing;
  button("undo").disabled = !allowed || !(flags & 1) || working || !!saving;
  button("redo").disabled = !allowed || !(flags & 2) || working || !!saving;
  button("append").disabled = !still || (selected?.pages.length ?? 0) >= 2000;
  for (const b of document.querySelectorAll<HTMLButtonElement>(
    "[data-tool], #image",
  ))
    b.disabled = !allowed;
  el("retry").hidden = !failed || expired;
  el("give-up").hidden = !(failed || expired) || !pending();
}
export function status(message?: Label) {
  const last = el("message").dataset.t;
  let shown = message ?? (last === "saved" ? last : undefined);
  if (expired) shown = "expired";
  else if (isCut() && !pending())
    shown = failed === "offline" ? "away" : "later";
  else if (failed) shown = failed;
  else if (leaving) shown = "leaving";
  else if (visiting) shown = "visiting";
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
// A page that was loaded again may have to wait for its former self to let go.
export function acquire(isMine: () => boolean, isBack = false, tries = 5) {
  if (!navigator.locks) writing = false;
  status();
  navigator.locks
    ?.request("freeink-writer", { ifAvailable: true }, async (lock) => {
      if (!isMine()) return;
      if (!lock && isBack && tries) {
        setTimeout(() => acquire(isMine, isBack, tries - 1), 200);
        return;
      }
      writing = !!lock;
      status();
      if (lock) await new Promise<void>((resolve) => (release = resolve));
    })
    .catch(() => {});
}

export function visit() {
  visiting = true;
  status();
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
  history.set(key(data), data.history & 3);
  if (data.history & 12)
    label(el("status"), data.history & 4 ? "tooLow" : "paperOfPdf");
  dirty.set(key(data), { index: data.index, page: data.page });
  changed(data);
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
  missing: number;
}) {
  const job = saving!,
    id = key(job);
  if (result.copy) input.finish();
  saving = undefined;
  working = false;
  dirty.delete(id);
  if (!result.note) touch(job.index);
  else {
    const { index } = result.note;
    result.note.modified = Date.now();
    take([result.note]);
    if (result.copy) {
      history.delete(id);
      for (const edit of edits)
        if (key(edit) === id) Object.assign(edit, { index, page: result.page });
    }
    const isShown = selected && selected.index === job.index;
    const { task } = job;
    if (task && ("delete" in task || "remove" in task)) focus = undefined;
    if (leaving) {
      // Nothing is shown any more.
    } else if (task && "delete" in task) {
      if (isShown) closeNote();
      label(el("status"), "noteRemoved");
    } else if (result.copy ? isShown : job.index === undefined) {
      focus = undefined;
      showAll();
      openNote(byIndex(index)!);
      if (task && "restore" in task)
        label(el("status"), result.missing ? "restoredPart" : "restoredNote");
    } else if (task) {
      if (isShown) arrange();
      if ("append" in task || "move" in task) showPage(result.page);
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
    changed(place);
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
// A task that makes no sense any more. Nothing that somebody wrote is lost.
export const refusals = ["gone", "changed", "nothing"] as const;
export function refuse(why: (typeof refusals)[number]) {
  saving = undefined;
  working = false;
  label(el("status"), why);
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
    const what = p.task && t(names[Object.keys(p.task)[0]]);
    if (!note)
      line.textContent =
        what + (p.task && "create" in p.task ? ": " + p.task.create.title : "");
    else {
      const n = note.pages.indexOf(p.page) + 1;
      line.textContent =
        name(note) +
        ", " +
        (what ?? (n ? t("pageNumber") + " " + n : t("removed")));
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
    if (!place.task) waiting.set(id, place as Place);
  }
  saving = undefined;
  failed = undefined;
  settle();
  status();
  send();
  return false;
}

// Whether something new can begin. If not, it says so.
export function canBegin() {
  input.finish();
  if (enabled() && !pending()) return true;
  label(el("status"), "notNow");
  return false;
}
export function run(task: Task, note?: Note) {
  if (!canBegin()) return;
  saving = { index: note?.index, page: NONE, task };
  status();
  send();
}
export function setPaper(place: Place, paper: Paper) {
  if (canBegin()) change(place, JSON.stringify(paper));
}
el("append").onclick = () => selected && run({ append: null }, selected);
for (const action of ["undo", "redo"])
  el(action).onclick = () => {
    input.finish();
    if (focus && enabled()) change(focus, action);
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
  working = leaving = expired = visiting = false;
  writing = undefined;
  label(el("message"));
  el("retry").hidden = el("give-up").hidden = el("note-open").hidden = true;
}
