import { button, el, label, root, t, translate } from "./dom.js";
import { connect, disconnect, isOn, post } from "./link.js";
import * as list from "./list.js";
import * as pages from "./pages.js";
import * as saving from "./saving.js";
import type { Label } from "./words.js";

const IDLE = 1800000,
  // How often to ask for news while the tab is visible.
  OFTEN = 60000;
const main = document.querySelector("main")!,
  form = el("login") as HTMLFormElement,
  create = el("new") as HTMLDialogElement,
  lose = el("lose") as HTMLDialogElement;
let session: { id: number; token: string } | undefined,
  closing = false,
  asking = false,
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
  el("theme").title = el("theme").ariaLabel = t(name);
}
// The notes, or the sign-in form.
function show(on: boolean) {
  main.hidden = el("logout").hidden = el("note-title").hidden = !on;
  form.hidden = on;
}

function reset(error?: Label) {
  clearTimeout(idle);
  disconnect();
  session = undefined;
  closing = asking = false;
  create.close();
  lose.close();
  saving.clear();
  pages.closeNotes();
  list.clear();
  form.reset();
  show(false);
  label(el("status"));
  button("enter").disabled = false;
  label(el("login-state"), error);
  el("user").focus();
}
function logout() {
  if (!isOn() || closing) return;
  pages.input.finish();
  if (saving.pending()) {
    main.hidden = el("logout").hidden = el("note-title").hidden = true;
    create.close();
    saving.leave();
    return;
  }
  closing = true;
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
  if (!isOn() || closing) return;
  if (last && Date.now() - last >= IDLE) return logout();
  last = Date.now();
  clearTimeout(idle);
  idle = setTimeout(logout, IDLE);
}

// Asks for news, or sends again what could not be sent.
function look() {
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
  saving.end();
  asking = false;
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

function receive(data: any) {
  if (closing) {
    if ("ended" in data) reset(data.ended ? undefined : "failed");
    return;
  }
  if (data.session) session = data.session;
  if (data.expired) expire();
  else if (data.signedOut) reset(refusals[data.signedOut] ?? "login");
  else if (data.refused) {
    button("enter").disabled = false;
    label(el("login-state"), refusals[data.refused] ?? "login");
    el("password").focus();
  } else if (data.renewed) {
    form.reset();
    show(true);
    if (saving.leaving) main.hidden = el("logout").hidden = true;
    saving.retry();
  } else if (data.news) {
    asking = false;
    const first = !form.hidden;
    saving.news(data.news);
    if (first) begin(data.news.notes);
    else saving.reconnected();
  } else if (data.stale) {
    asking = false;
    if (data.stale === "offline") saving.stop("offline");
    else if (data.stale !== "busy" && !saving.expired)
      label(el("status"), "stale");
  } else if (data.failed === "gone") {
    saving.noteIsGone();
    look();
  } else if (data.failed) {
    if (!saving.expired) saving.stop(data.failed);
  } else if (data.saved) saving.saved(data.saved);
  else if (data.edited) saving.applied(data.edited);
  else if (data.bytes || data.error) {
    pages.display(data);
    if (data.error) look(); // perhaps there is a newer version of the page
  }
  if (saving.leaving && !saving.pending()) logout();
}
function begin(notes: list.Note[]) {
  show(true);
  label(el("login-state"));
  label(el("hint"), "pick");
  if (notes.some((n) => n.unreadable)) label(el("status"), "someUnreadable");
  pages.describeAll();
  const mine = session;
  saving.acquire(() => !!mine && mine === session);
  el("search").focus();
}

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
  password.value = "";
  if (!renew) form.reset();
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
el("back").onclick = () => {
  pages.input.finish();
  main.classList.remove("open");
  const row = document.querySelector<HTMLElement>("nav [aria-current]");
  (row ?? el("search")).focus();
};

const title = el("name") as HTMLInputElement;
el("create").onclick = () => {
  title.value = "";
  create.showModal();
};
el("cancel").onclick = () => create.close();
create.querySelector("form")!.onsubmit = (e) => {
  e.preventDefault();
  const name = title.value.trim();
  if (!name) return;
  create.close();
  saving.create(name);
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
  if (session && !closing && !saving.expired) saving.stop("offline");
});
addEventListener("focus", look);
setInterval(look, OFTEN);
document.addEventListener("visibilitychange", () => {
  if (last && Date.now() - last >= IDLE) logout();
  else look();
});
for (const event of ["keydown", "pointerdown", "wheel", "touchmove", "scroll"])
  addEventListener(event, activity, true);
addEventListener("beforeunload", (e) => {
  if (!saving.pending()) return;
  e.preventDefault();
  e.returnValue = true;
});
addEventListener("pagehide", (e) => {
  if (!isOn()) return;
  // The browser keeps the tab, so what is not saved can still be saved when somebody comes back.
  if (e.persisted && saving.pending()) return logout();
  if (session)
    fetch("/v1/sessions/" + session.id, {
      method: "DELETE",
      keepalive: true,
      headers: { Authorization: "Bearer " + session.token },
    }).catch(() => {});
  reset();
});
speak(navigator.language.startsWith("vi") ? "vi" : "en");
