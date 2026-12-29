import { pen } from "./pen.js";
const words = {
  pen: ["Pen", "Bút"],
  highlighter: ["Highlighter", "Bút nhớ"],
  eraser: ["Eraser", "Tẩy"],
  undo: ["Undo", "Hoàn tác"],
  redo: ["Redo", "Làm lại"],
  create: ["+ New note", "+ Ghi chú mới"],
  append: ["+ Page", "+ Trang"],
  name: ["Note title", "Tên ghi chú"],
  offline: [
    "Cannot save. Writing paused. Keep this tab open or unsaved changes will be lost.",
    "Không lưu được. Đã dừng viết. Đừng đóng thẻ, bạn sẽ mất phần chưa lưu.",
  ],
  retry: ["Retry", "Thử lại"],
  readonly: [
    "Read only. Close the other writing tab and sign in again to write.",
    "Chỉ đọc. Đóng thẻ đang viết rồi đăng nhập lại để viết.",
  ],
  waiting: [
    "Not saved yet. Keep this tab open.",
    "Chưa lưu. Hãy giữ thẻ này mở.",
  ],
  saved: ["Saved", "Đã lưu"],
  locked: [
    "Signing out after saving. Keep this tab open.",
    "Đang chờ lưu để đăng xuất. Đừng đóng thẻ.",
  ],
  merged: [
    "Changes from another device were merged. Check this page.",
    "Đã gộp thay đổi từ thiết bị khác. Hãy kiểm tra trang này.",
  ],
  copy: [
    "The page changed elsewhere. Your version was saved in a separate note.",
    "Trang đã thay đổi ở nơi khác. Bản của bạn đã lưu thành ghi chú riêng.",
  ],

  trust: [
    "Only sign in on a computer you trust. Whoever runs or delivers this site could change the page to steal your password and read your notes.",
    "Chỉ đăng nhập trên máy bạn tin cậy. Người vận hành hoặc phân phối trang này có thể sửa trang để lấy mật khẩu và đọc ghi chú của bạn.",
  ],
  user: ["Username", "Tên đăng nhập"],
  password: ["Password", "Mật khẩu"],
  enter: ["Sign in", "Đăng nhập"],
  exit: ["Sign out", "Đăng xuất"],
  login: [
    "Could not sign in. Check your details and connection.",
    "Không đăng nhập được. Kiểm tra thông tin và kết nối.",
  ],
  list: [
    "Could not read all notes. Sign in again.",
    "Không đọc được danh sách. Hãy đăng nhập lại.",
  ],
  wait: ["Loading…", "Đang tải…"],
  notes: ["Notes", "Ghi chú"],
  search: ["Search notes", "Tìm ghi chú"],
  folders: ["All folders", "Mọi thư mục"],
  none: ["No folder", "Không có thư mục"],
  word: [
    "This Word note opens in the desktop app",
    "Hãy mở ghi chú Word này trên ứng dụng máy tính.",
  ],
  pick: [
    "Choose a note. Use the desktop app for text, shapes, import, export or see earlier versions.",
    "Chọn ghi chú. Dùng ứng dụng máy tính để sửa chữ, hình, nhập, xuất hoặc xem phiên bản cũ.",
  ],
  page: [
    "Could not show this page. Check your connection or open it on desktop.",
    "Không thể hiển thị trang này. Kiểm tra kết nối hoặc mở trên máy tính.",
  ],
  warning: [
    "Some details may be missing. Check on desktop.",
    "Có thể thiếu chi tiết. Hãy kiểm tra trên máy tính.",
  ],
  failed: [
    "This page was cleared. Could not confirm sign-out. End the session on another device.",
    "Đã xoá nội dung trang. Chưa xác nhận đăng xuất. Hãy kết thúc phiên trên thiết bị khác.",
  ],
  light: ["Light", "Sáng"],
  dark: ["Dark", "Tối"],
  less: ["Zoom out", "Thu nhỏ"],
  more: ["Zoom in", "Phóng to"],
  untitled: ["Untitled", "Chưa đặt tên"],
};
type Label = keyof typeof words;
type Note = {
  index: number;
  title: string;
  folder: string | null;
  count: number;
  word: boolean;
};
const el = (id: string) => document.getElementById(id)!;
const form = document.querySelector("form")!,
  main = document.querySelector("main")!,
  nav = document.querySelector("nav")!,
  title = document.querySelector("b")!;
const search = el("search") as HTMLInputElement,
  folders = el("folders") as HTMLSelectElement;
const pages = el("pages"),
  view = el("scroll"),
  root = document.documentElement;
let vi = navigator.language.startsWith("vi");
root.classList.toggle(
  "dark",
  matchMedia("(prefers-color-scheme: dark)").matches,
);
const t = (key: Label) => words[key][vi ? 1 : 0];
function label(node: HTMLElement, key?: Label) {
  if (key) node.dataset.t = key;
  else delete node.dataset.t;
  node.textContent = key ? t(key) : "";
}
let notes: Note[] = [],
  worker: Worker | undefined,
  selected: Note | undefined;
let zoom = 1,
  active: HTMLElement | undefined,
  idle = 0,
  last = 0,
  closing = false;
type Place = { index: number; page: number };
type Job = Place & { create?: string };
type Edit = Place & { command: string };
const edits: Edit[] = [],
  dirty = new Map<string, Job>(),
  history = new Map<string, number>();
const key = (p: Place) => p.index + "/" + p.page;
let writing = false,
  failed = false,
  locked = false,
  working = false,
  saving: Job | undefined,
  release: (() => void) | undefined;
let focus: Place | undefined,
  timer = 0,
  due = 0;
const button = (id: string) => el(id) as HTMLButtonElement;
const pending = () => !!(dirty.size || edits.length || saving || input.busy());
const enabled = () =>
  writing &&
  !failed &&
  !locked &&
  !closing &&
  navigator.onLine &&
  saving?.create === undefined;
function controls() {
  const allowed = enabled();
  button("create").disabled = !allowed || pending();
  el("tools").hidden = !selected || selected.word || !writing;
  const flags = focus ? (history.get(key(focus)) ?? 0) : 0;
  button("undo").disabled = !allowed || !(flags & 1) || working || !!saving;
  button("redo").disabled = !allowed || !(flags & 2) || working || !!saving;
  button("append").disabled =
    !allowed || pending() || (selected?.count ?? 0) >= 2000;
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-tool]"))
    b.disabled = !allowed;
  el("retry").hidden = !failed;
}
function status(message?: Label) {
  label(
    el("message"),
    failed || !navigator.onLine
      ? "offline"
      : locked
        ? "locked"
        : !writing
          ? "readonly"
          : (message ?? (pending() ? "waiting" : undefined)),
  );
  controls();
}
function acquire() {
  const owner = worker;
  if (!navigator.locks) {
    status();
    return;
  }
  navigator.locks
    .request("freeink-writer", { ifAvailable: true }, async (lock) => {
      if (!owner || owner !== worker) return;
      writing = !!lock;
      status();
      if (lock) await new Promise<void>((resolve) => (release = resolve));
    })
    .catch(() => {
      if (worker === owner) status();
    });
}
function stop() {
  if (!worker || closing || form.hidden === false) return;
  failed = true;
  input.finish();
  status();
}
function send() {
  if (failed || closing || working || !worker) return;
  if (!navigator.onLine) {
    stop();
    return;
  }
  clearTimeout(timer);
  if (saving) {
    working = true;
    worker.postMessage({ save: saving });
  } else if (edits.length) {
    working = true;
    worker.postMessage({ edit: edits[0] });
  } else if (dirty.size) {
    if (input.busy() || Date.now() < due) {
      timer = setTimeout(send, Math.max(50, due - Date.now()));
      return;
    }
    saving = dirty.values().next().value;
    send();
  }
  controls();
}
function change(place: Place, command: string) {
  focus = place;
  edits.push({ ...place, command });
  due = Date.now() + 1000;
  status();
  send();
}
const input = pen(pages, enabled, (card, command) =>
  change({ index: selected!.index, page: Number(card.ariaLabel) - 1 }, command),
);
function repaint(p: Place) {
  if (selected?.index !== p.index) return;
  const card = pages.children[p.page];
  if (!card) return;
  if (input.busy() || edits.some((e) => key(e) === key(p))) {
    card.setAttribute("data-refresh", "");
    return;
  }
  card.removeAttribute("data-refresh");
  if (active === card) active.dataset.width = "";
  card.removeAttribute("data-ready");
  card.querySelector("canvas")?.remove();
  request();
}
function saved(result: { note?: Note; merged: boolean; copy: boolean }) {
  const job = saving!;
  saving = undefined;
  working = false;
  dirty.delete(key(job));
  if (result.copy && result.note) {
    input.finish();
    for (const edit of edits)
      if (key(edit) === key(job)) {
        edit.index = result.note.index;
        edit.page = 0;
      }
  }
  if (result.note) {
    notes.unshift(result.note);
    folders.value = "*";
    search.value = "";
    if (!locked && (!result.copy || selected?.index === job.index))
      openNote(result.note);
    else listing();
  } else if (job.create !== undefined) {
    const n = notes.find((n) => n.index === job.index)!;
    n.count++;
    if (!locked) {
      openNote(n);
      view.scrollTop = view.scrollHeight;
      request();
    }
  }
  if (result.merged || result.copy) {
    history.delete(key(job));
    repaint(job);
    label(el("status"), result.copy ? "copy" : "merged");
  }
  if (locked && !pending()) {
    logout();
    return;
  }
  status(pending() ? "waiting" : "saved");
  send();
}
function retry() {
  if (!worker || !failed || !navigator.onLine) return;
  failed = false;
  status();
  send();
  for (const card of pages.children)
    if (!card.querySelector("canvas")) card.removeAttribute("data-ready");
  request();
}
el("retry").onclick = retry;
addEventListener("online", retry);
addEventListener("offline", stop);
addEventListener("beforeunload", (e) => {
  if (pending()) {
    e.preventDefault();
    e.returnValue = true;
  }
});
for (const action of ["undo", "redo"])
  el(action).onclick = () => {
    if (focus && enabled() && !input.busy()) change(focus, action);
  };
el("create").onclick = () => {
  const name = prompt(t("name"))?.trim();
  if (!name || !enabled() || pending()) return;
  saving = { index: notes.length, page: 0, create: name };
  status();
  send();
};
el("append").onclick = () => {
  if (!selected || !enabled() || pending()) return;
  saving = { index: selected.index, page: selected.count, create: "" };
  status();
  send();
};

function translate() {
  root.lang = vi ? "vi" : "en";
  document
    .querySelectorAll<HTMLElement>("[data-t]")
    .forEach((n) => label(n, n.dataset.t as Label));
  el("language").textContent = vi ? "English" : "Tiếng Việt";
  label(el("theme"), root.classList.contains("dark") ? "light" : "dark");
  for (const key of ["less", "more", "folders", "search"] as const)
    el(key).ariaLabel = t(key);
  search.placeholder = t("search");
  const old = folders.value;
  folders.replaceChildren(
    new Option(t("folders"), "*"),
    new Option(t("none"), "-"),
  );
  for (const folder of new Set(notes.map((n) => n.folder)))
    if (folder) folders.add(new Option(folder, "/" + folder));
  folders.value = old || "*";
  listing();
}
function listing() {
  nav.replaceChildren();
  const query = search.value.trim().normalize().toLowerCase();
  for (const n of notes) {
    if (
      folders.value !== "*" &&
      folders.value !== (n.folder ? "/" + n.folder : "-")
    )
      continue;
    if (
      ![n.title, n.folder ?? ""].some((x) =>
        x.normalize().toLowerCase().includes(query),
      )
    )
      continue;
    const button = document.createElement("button");
    button.textContent = n.title || t("untitled");
    if (n.folder) {
      const small = document.createElement("small");
      small.textContent = n.folder;
      button.append(small);
    }
    if (selected === n) button.setAttribute("aria-current", "true");
    button.onclick = () => openNote(n);
    nav.append(button);
  }
  el("count").textContent = t("notes") + " · " + nav.childElementCount;
}
function openNote(n: Note) {
  input.finish();
  if (saving?.create !== undefined || failed) return;
  focus = undefined;
  input.reset();
  selected = n;
  controls();
  main.classList.add("open");
  title.textContent = n.title || t("untitled");
  listing();
  pages.replaceChildren();
  view.scrollTo(0, 0);
  label(el("hint"), n.word ? "word" : undefined);
  if (n.word) return;
  for (let i = 0; i < n.count; i++) {
    const card = document.createElement("article");
    card.ariaLabel = String(i + 1);
    card.append(document.createElement("span"));
    pages.append(card);
  }
  resize();
}
function resize() {
  if (!selected || !view.clientWidth) return;
  if (failed || locked) return;
  input.finish();
  const ratio = view.scrollTop / Math.max(1, view.scrollHeight);
  pages.style.width =
    Math.round(Math.min(816, view.clientWidth - 32) * zoom) + "px";
  document.querySelector("output")!.textContent = Math.round(zoom * 100) + "%";
  for (const card of pages.children) {
    card.querySelector("canvas")?.remove();
    card.removeAttribute("data-ready");
  }
  view.scrollTop = ratio * view.scrollHeight;
  request();
}
let frame = 0;
function request() {
  if (!frame) frame = requestAnimationFrame(load);
}
function load() {
  frame = 0;
  if (
    failed ||
    locked ||
    input.busy() ||
    !selected ||
    !view.clientWidth ||
    closing
  )
    return;
  const bounds = view.getBoundingClientRect();
  const cards = Array.from(pages.children) as HTMLElement[];
  const visible = cards.filter((c) => {
    const r = c.getBoundingClientRect();
    return r.bottom > bounds.top && r.top < bounds.bottom;
  });
  if (!visible.length) return;
  const wanted = new Set([
    ...visible,
    visible[0].previousElementSibling,
    visible.at(-1)!.nextElementSibling,
  ]);
  for (const card of cards)
    if (!wanted.has(card) && card.hasAttribute("data-ready")) {
      card.removeAttribute("data-ready");
      card.querySelector("canvas")?.remove();
      label(card.firstElementChild as HTMLElement);
    }
  if (active) return;
  for (const card of wanted)
    if (card instanceof HTMLElement && !card.hasAttribute("data-ready")) {
      active = card;
      label(card.firstElementChild as HTMLElement, "wait");
      card.dataset.width = String(card.clientWidth);
      worker?.postMessage({
        index: selected.index,
        page: cards.indexOf(card),
        width: card.clientWidth * devicePixelRatio,
      });
      break;
    }
}
function display(data: {
  bytes: Uint8Array<ArrayBuffer>;
  width: number;
  warning: boolean;
  template: string;
  height: number;
  error?: string;
}) {
  const card = active;
  active = undefined;
  if (card?.isConnected && Number(card.dataset.width) === card.clientWidth) {
    card.dataset.ready = "";
    label(
      card.firstElementChild as HTMLElement,
      data.error ? "page" : data.warning ? "warning" : undefined,
    );
    if (!data.error) {
      const canvas = document.createElement("canvas");
      canvas.dataset.template = data.template;
      canvas.dataset.height = String(data.height);
      canvas.width = data.width;
      canvas.height = data.bytes.length / 4 / data.width;
      card.style.aspectRatio = canvas.width + "/" + canvas.height;
      canvas
        .getContext("2d")!
        .putImageData(
          new ImageData(new Uint8ClampedArray(data.bytes.buffer), canvas.width),
          0,
          0,
        );
      card.append(canvas);
    }
  }
  request();
}
function clear() {
  clearTimeout(idle);
  notes = [];
  selected = undefined;
  active = undefined;
  form.reset();
  search.value = "";
  folders.replaceChildren();
  nav.replaceChildren();
  pages.replaceChildren();
  title.textContent = el("count").textContent = "";
  main.hidden = el("logout").hidden = true;
  main.classList.remove("open");
  label(el("status"));
}
function reset(error?: Label) {
  release?.();
  release = undefined;
  clearTimeout(timer);
  input.reset();
  history.clear();
  edits.length = 0;
  dirty.clear();
  saving = focus = undefined;
  writing = working = failed = locked = false;
  label(el("message"));
  el("retry").hidden = true;
  worker?.terminate();
  worker = undefined;
  closing = false;
  clear();
  form.hidden = false;
  (el("enter") as HTMLButtonElement).disabled = false;
  label(el("status"), error);
}
function logout() {
  if (!worker || closing) return;
  input.finish();
  if (pending()) {
    locked = true;
    main.hidden = true;
    el("logout").hidden = true;
    status();
    return;
  }
  closing = true;
  clear();
  label(el("status"), "wait");
  worker.postMessage({ logout: true });
  idle = setTimeout(() => reset("failed"), 15000);
}
function activity() {
  if (!worker || closing) return;
  if (last && Date.now() - last >= 1800000) {
    logout();
    return;
  }
  last = Date.now();
  clearTimeout(idle);
  idle = setTimeout(logout, 1800000);
}
form.onsubmit = (e) => {
  e.preventDefault();
  if (worker) return;
  const password = el("password") as HTMLInputElement;
  worker = new Worker("./worker.js", { type: "module" });
  worker.onmessage = ({ data }) => {
    if (closing) {
      if ("ended" in data) reset(data.ended ? undefined : "failed");
      return;
    }
    if (data.error === "login" || data.error === "list") {
      reset(data.error);
      return;
    }
    if (data.disconnected) {
      stop();
      return;
    }
    if (data.failed || data.editFailed) {
      working = false;
      stop();
      return;
    }
    if (data.saved) {
      saved(data.saved);
      return;
    }
    if (data.edited) {
      working = false;
      edits.shift();
      if (selected)
        for (const card of pages.querySelectorAll("[data-refresh]")) {
          repaint({ index: selected.index, page: Number(card.ariaLabel) - 1 });
        }
      history.set(key(data), data.history);
      dirty.set(key(data), { index: data.index, page: data.page });
      if (
        data.refresh ||
        (!input.busy() &&
          selected?.index === data.index &&
          !pages.children[data.page]?.querySelector("canvas"))
      )
        repaint(data);
      status();
      send();
      return;
    }
    if (data.notes) {
      acquire();
      notes = data.notes
        .filter(Boolean)
        .sort((a: Note, b: Note) => a.title.localeCompare(b.title));
      form.hidden = true;
      main.hidden = el("logout").hidden = false;
      label(
        el("status"),
        notes.length === data.notes.length ? undefined : "warning",
      );
      label(el("hint"), "pick");
      translate();
    } else display(data);
  };
  worker.onerror = () => (pending() ? stop() : reset("failed"));
  (el("enter") as HTMLButtonElement).disabled = true;
  worker.postMessage({
    user: (el("user") as HTMLInputElement).value.trim(),
    password: password.value,
  });
  form.reset();
  password.value = "";
  last = 0;
  activity();
  label(el("status"), "wait");
};
el("logout").onclick = logout;
el("language").onclick = () => {
  vi = !vi;
  translate();
};
el("theme").onclick = () => {
  root.classList.toggle("dark");
  translate();
};
el("back").onclick = () => {
  input.finish();
  main.classList.remove("open");
};
el("less").onclick = () => {
  zoom = Math.max(0.5, zoom - 0.25);
  resize();
};
el("more").onclick = () => {
  zoom = Math.min(4, zoom + 0.25);
  resize();
};
search.oninput = folders.onchange = listing;
view.onscroll = request;
addEventListener("resize", resize);
let previousWidth = 0;
new ResizeObserver(() => {
  if (previousWidth !== view.clientWidth) {
    previousWidth = view.clientWidth;
    resize();
  } else request();
}).observe(view);
for (const event of ["keydown", "pointerdown", "wheel", "touchmove", "scroll"])
  addEventListener(event, activity, true);
document.addEventListener("visibilitychange", () => {
  if (last && Date.now() - last >= 1800000) logout();
});
addEventListener("pagehide", () => {
  if (pending()) logout();
  else reset();
});
translate();
