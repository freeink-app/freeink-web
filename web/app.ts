export {};
const words = {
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
    "Choose a note. Use the desktop app to edit, import, export or see earlier versions.",
    "Chọn ghi chú. Dùng ứng dụng máy tính để sửa, nhập, xuất hoặc xem phiên bản cũ.",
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
  selected = n;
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
  if (!selected || !view.clientWidth || closing) return;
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
    if (data.notes) {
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
  worker.onerror = () => reset("failed");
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
el("back").onclick = () => main.classList.remove("open");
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
new ResizeObserver(resize).observe(view);
for (const event of ["keydown", "pointerdown", "wheel", "touchmove", "scroll"])
  addEventListener(event, activity, true);
document.addEventListener("visibilitychange", () => {
  if (last && Date.now() - last >= 1800000) logout();
});
addEventListener("pagehide", () => reset());
translate();
