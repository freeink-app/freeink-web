import * as covers from "./covers.js";
import { button, copyText, el, label, root, t, translate } from "./dom.js";
import { connect, disconnect, isOn, post, prepare } from "./link.js";
import * as list from "./list.js";
import * as manage from "./manage.js";
import * as pages from "./pages.js";
import * as saving from "./saving.js";
import * as sessions from "./session.js";
import * as share from "./share.js";
import type { Label } from "./words.js";

const IDLE = 1800000,
  // How often to ask for news while the tab is visible.
  OFTEN = 60000;
const main = document.querySelector("main")!,
  form = el("login") as HTMLFormElement,
  visitor = el("visit"),
  toApp = el("to-app") as HTMLDialogElement,
  address = el("link") as HTMLInputElement,
  lose = el("lose") as HTMLDialogElement;
let session: sessions.Session | undefined,
  // The page that was on the screen before this one was loaded again.
  resumed: { page?: string } | undefined,
  closing = false,
  asking = false,
  // What is behind the # of a share link that is open. It is a key: only the worker gets it.
  link = "",
  idle = 0,
  last = 0;

root.classList.toggle(
  "dark",
  matchMedia("(prefers-color-scheme: dark)").matches,
);

function speak(language: "en" | "vi") {
  translate(language);
  const other = language === "vi" ? "en" : "vi";
  el("language").lang = other;
  el("language").lastElementChild!.textContent =
    other === "vi" ? "Tiếng Việt" : "English";
  shade();
  list.listing();
  pages.describeAll();
}
function shade() {
  const name = root.classList.contains("dark") ? "light" : "dark";
  label(el("theme").lastElementChild as HTMLElement, name);
}
// The notes, or the sign-in form.
function show(on: boolean) {
  main.hidden = el("logout").hidden = el("note-title").hidden = !on;
  form.hidden = on;
  visitor.hidden = true;
}

function reset(error?: Label) {
  clearTimeout(idle);
  disconnect();
  sessions.forget();
  sessions.letGo();
  session = resumed = undefined;
  form.classList.remove("resuming");
  closing = asking = false;
  link = "";
  main.classList.remove("visiting");
  label(el("logout").lastElementChild as HTMLElement, "exit");
  manage.close();
  share.close();
  lose.close();
  toApp.close();
  (el("guide") as HTMLDialogElement).close();
  saving.clear();
  pages.closeNotes();
  list.clear();
  // Whoever could not sign in does not have to type everything again.
  if (error) idle = setTimeout(() => form.reset(), IDLE);
  else form.reset();
  show(false);
  label(el("status"));
  button("enter").disabled = false;
  label(el("login-state"), error);
  askAgain();
}
function askAgain() {
  const user = el("user") as HTMLInputElement,
    password = el("password") as HTMLInputElement;
  if (user.value) password.select();
  (user.value ? password : user).focus();
}
function logout() {
  if (!isOn() || closing) return;
  if (link) {
    forgetLink();
    return reset();
  }
  pages.input.finish();
  if (saving.pending()) {
    main.hidden = el("logout").hidden = el("note-title").hidden = true;
    manage.close();
    share.close();
    saving.leave();
    return;
  }
  closing = true;
  sessions.forget();
  saving.clear();
  pages.closeNotes();
  list.clear();
  show(false);
  button("enter").disabled = true;
  label(el("login-state"), "wait");
  post({ logout: true });
  clearTimeout(idle);
  idle = setTimeout(() => reset("failed"), 15000);
}
function activity() {
  if (!isOn() || closing || link) return;
  if (last && Date.now() - last >= IDLE) return logout();
  last = Date.now();
  clearTimeout(idle);
  idle = setTimeout(logout, IDLE);
}
function remember() {
  if (session && !closing)
    sessions.keep(session, last || Date.now(), pages.current());
}
// Goes on where this tab was before its page was loaded again.
function resume() {
  const old = sessions.kept();
  if (!old) return;
  if (!(Date.now() - old.at < IDLE)) {
    sessions.end(old);
    return reset("ended");
  }
  resumed = old;
  connect(receive, () => reset("login"));
  form.classList.add("resuming");
  button("enter").disabled = true;
  label(el("login-state"), "wait");
  post({ user: old.user, resume: old });
  activity();
}

// Asks for news, or sends again what could not be sent.
function look() {
  if (link && saving.isCut() && navigator.onLine) saving.retry();
  if (!session || closing || saving.expired || !navigator.onLine) return;
  if (saving.pending()) {
    if (saving.isCut()) saving.retry();
  } else if (!asking && !document.hidden) {
    asking = true;
    post({ refresh: true });
  }
}
function expire() {
  if (!form.hidden) return; // it could not even read the list
  if (!saving.pending()) {
    reset("ended");
    return;
  }
  manage.close();
  share.close();
  saving.end();
  asking = false;
  sessions.forget();
  session = undefined;
  show(false);
  button("enter").disabled = false;
  label(el("login-state"));
  el("user").focus();
}
const refusals: Record<string, Label> = {
  wrong: "wrong",
  busy: "tooMany",
  offline: "unreachable",
  list: "list",
};

const linkRefusals: Record<string, Label> = {
  missing: "linkEnded",
  busy: "tooMany",
  offline: "unreachable",
};

const forgetLink = () => history.replaceState(null, "", location.pathname);
// In place of the sign-in form, which would only confuse somebody who has no account.
function tell(state: Label) {
  form.hidden = true;
  visitor.hidden = false;
  label(el("link-state"), state);
  el("visit-again").hidden = !["unreachable", "tooMany"].includes(state);
  visitor.querySelector<HTMLElement>("[data-to-app]")!.hidden =
    state !== "linkBad";
}
// Opens the link in the address of this page: /app/#<link>.<key>, as behind /s of the server.
function visit() {
  const { hash } = location;
  if (!hash || hash === link) return;
  if (isOn() && !link) {
    forgetLink();
    return label(el("status"), "linkLater");
  }
  reset();
  if (!/^#[0-9a-f]{32}\.[\w-]{43}$/.test(hash)) return tell("linkIncomplete");
  link = hash;
  last = 0;
  const failed = (why: Label) => {
    reset();
    tell(why);
  };
  connect(
    (data) => {
      if (data.signedOut) failed(linkRefusals[data.signedOut] ?? "linkBad");
      else receive(data);
    },
    () => failed("linkBad"),
  );
  tell("wait");
  post({ link: location.origin + "/s" + hash });
}

function receive(data: any) {
  if (closing) {
    if ("ended" in data) {
      if (data.ended && session) sessions.ended(session.id);
      reset(data.ended ? undefined : "failed");
    }
    return;
  }
  if (data.session) {
    session = data.session as sessions.Session;
    sessions.keep(session, last || Date.now(), resumed?.page);
    sessions.hold(session);
  }
  if (data.expired) expire();
  else if (data.signedOut && resumed) {
    // Without a connection, loading the page once more tries again.
    const old = sessions.kept(),
      why = refusals[data.signedOut];
    const later = data.signedOut === "offline" || data.signedOut === "busy";
    reset(later ? why : "ended");
    if (later && old) sessions.keep(old, old.at, old.page);
  } else if (data.signedOut) reset(refusals[data.signedOut] ?? "login");
  else if (data.refused) {
    button("enter").disabled = false;
    label(el("login-state"), refusals[data.refused] ?? "login");
    askAgain();
  } else if (data.renewed) {
    form.reset();
    show(true);
    if (saving.leaving) main.hidden = el("logout").hidden = true;
    saving.retry();
  } else if (data.news) {
    asking = false;
    const first = !form.hidden || !visitor.hidden;
    saving.news(data.news);
    if (first) begin(data.news.notes);
    else saving.reconnected();
  } else if (data.stale) {
    asking = false;
    if (data.stale === "offline") saving.stop("offline");
    else if (data.stale !== "busy" && !saving.expired)
      label(el("status"), "stale");
  } else if (saving.refusals.includes(data.failed)) {
    saving.refuse(data.failed);
    look();
  } else if (data.failed) {
    if (!saving.expired) saving.stop(data.failed);
  } else if (data.saved) saving.saved(data.saved);
  else if (data.edited) saving.applied(data.edited);
  else if (data.links) share.showLinks(data.links);
  else if (data.linksFailed) share.linksFailed(data.linksFailed);
  else if (data.sharing) share.sharing(data.sharing);
  else if (data.cover) covers.show(data.cover);
  else if (data.picked) pages.picked(data.picked);
  else if ("deleted" in data) manage.showDeleted(data.deleted);
  else if (data.bytes || data.bare || data.same || data.error) {
    pages.display(data);
    if (data.error) look(); // perhaps there is a newer version of the page
  }
  if (saving.leaving && !saving.pending()) logout();
}
function begin(notes: list.Note[]) {
  form.reset();
  show(true);
  label(el("login-state"));
  if (link) {
    main.classList.add("visiting");
    label(el("logout").lastElementChild as HTMLElement, "enter");
    saving.visit();
    pages.openNote(list.notes[0]);
    return;
  }
  if (notes.some((n) => n.unreadable)) label(el("status"), "someUnreadable");
  pages.describeAll();
  const mine = session;
  saving.acquire(() => !!mine && mine === session, !!resumed);
  const page = resumed?.page;
  resumed = undefined;
  form.classList.remove("resuming");
  const note = page && list.notes.find((n) => n.pages.includes(page));
  if (note) {
    pages.openNote(note);
    pages.showPage(page);
    return;
  }
  // With fingers this would open the keyboard over the list.
  if (matchMedia("(pointer: fine)").matches) el("search").focus();
  else document.querySelector<HTMLElement>("nav button")?.focus();
}

el("visit-again").onclick = visit;
el("visit-enter").onclick = () => {
  forgetLink();
  reset();
};
// The app knows the address that it made itself.
for (const b of document.querySelectorAll<HTMLElement>("[data-to-app]"))
  b.onclick = () => {
    address.value = location.origin + "/s" + location.hash;
    toApp.showModal();
    copy();
    // The app listens to this address. There is none for phones, and without the app a browser
    // does nothing or says that it does not know the address.
    const canTry = matchMedia("(pointer: fine)").matches;
    el("by-itself").hidden = !canTry;
    if (canTry) location.href = `freeink://${location.host}/s${location.hash}`;
  };
function copy() {
  address.select();
  copyText(address.value, el("copied"));
}
el("copy").onclick = copy;
const guide = el("guide") as HTMLDialogElement;
for (const b of document.querySelectorAll<HTMLElement>("[data-guide]"))
  b.onclick = () => guide.showModal();
el("guide-close").onclick = () => guide.close();
el("to-app-close").onclick = () => toApp.close();
form.onsubmit = (e) => {
  e.preventDefault();
  const password = el("password") as HTMLInputElement;
  const user = (el("user") as HTMLInputElement).value.trim();
  const renew = saving.expired;
  if (button("enter").disabled || (isOn() && !renew)) return;
  if (!renew)
    connect(receive, () =>
      saving.pending() ? saving.stop("refused") : reset("login"),
    );
  button("enter").disabled = true;
  label(el("login-state"), "wait");
  post({ renew, user, password: password.value });
  last = 0;
  activity();
};
el("logout").onclick = logout;
el("language").onclick = () => speak(root.lang === "vi" ? "en" : "vi");
el("theme").onclick = () => {
  root.classList.toggle("dark");
  shade();
};

document.querySelector("nav")!.onclick = (e) => {
  const row = (e.target as Element).closest<HTMLElement>("[data-index]");
  const note = row && list.byIndex(Number(row.dataset.index));
  if (!note) return;
  label(el("status"));
  look(); // the worker does this before it draws a page
  pages.openNote(note);
  saving.forgetFocus();
};
el("sidebar").onclick = () => {
  const hidden = main.classList.toggle("alone");
  el("sidebar").ariaExpanded = String(!hidden);
};
// The keys of the desktop app. Single letters count only where the page and the tools are.
addEventListener("keydown", (e) => {
  const from = e.target as Element;
  if (e.altKey || e.repeat || main.hidden || el("tools").hidden) return;
  if (document.querySelector("dialog[open]")) return;
  if (from.closest("input, select, textarea")) return;
  const letter = e.key.toUpperCase();
  let to: HTMLElement | null = null;
  if (e.ctrlKey || e.metaKey) {
    if (letter === "Z") to = el(e.shiftKey ? "redo" : "undo");
    else if (letter === "Y") to = el("redo");
  } else if (from.closest("header, aside")) return;
  else if (letter === "[" || letter === "]")
    pages.input.resize(letter === "]" ? 1 : -1);
  else if (/^[A-Z]$/.test(letter))
    to = document.querySelector(`[aria-keyshortcuts=${letter}]`);
  if (!to || to.closest("#ink[hidden], #ink [hidden]")) return;
  e.preventDefault();
  if (to.ariaPressed !== "true" || !to.matches("[data-tool]")) to.click();
});
// A shortcut for the mouse. The menu beside it does the same.
el("note-title").onclick = () => {
  if (!button("note-open").disabled && !button("note-open").hidden)
    el("rename").click();
};
el("back").onclick = () => {
  pages.input.finish();
  main.classList.remove("open");
  list.listing();
  const row = document.querySelector<HTMLElement>("nav [aria-current]");
  row?.scrollIntoView({ block: "center" });
  (row ?? el("search")).focus();
};

el("keep").onclick = () => lose.close();
el("lose-now").onclick = () => lose.close("lose");
el("give-up").onclick = async () => {
  if (!(await saving.giveUp())) return;
  const { expired } = saving;
  saving.clear();
  if (expired) reset();
  else logout();
};
el("retry").onclick = saving.retry;
el("dismiss").onclick = () => label(el("status"));

addEventListener("online", look);
addEventListener("offline", () => {
  if ((session || link) && !closing && !saving.expired) saving.stop("offline");
});
addEventListener("focus", look);
setInterval(look, OFTEN);
document.addEventListener("visibilitychange", () => {
  if (last && Date.now() - last >= IDLE) return logout();
  // A tablet may drop a tab in the background without another word.
  if (document.hidden) remember();
  look();
});
for (const event of ["keydown", "pointerdown", "wheel", "touchmove", "scroll"])
  addEventListener(event, activity, true);
addEventListener("beforeunload", (e) => {
  if (!saving.pending()) return;
  e.preventDefault();
  e.returnValue = true;
});
addEventListener("pagehide", (e) => {
  form.reset();
  if (!isOn() || link) return;
  // The browser keeps the tab, so what is not saved can still be saved when somebody comes back.
  if (e.persisted && saving.pending()) return logout();
  remember();
  if (!e.persisted) return;
  const old = sessions.kept();
  reset();
  if (old) sessions.keep(old, old.at, old.page);
});
addEventListener("pageshow", (e) => {
  if (e.persisted && sessions.kept()) location.reload();
});
addEventListener("hashchange", visit);
addEventListener(
  "focusin",
  (e) => form.contains(e.target as Node) && !isOn() && prepare(),
);
speak(navigator.language.startsWith("vi") ? "vi" : "en");
visit();
if (!link && !location.hash) resume();
