// The menus and dialogs that change notes and pages.
import { el, label, t } from "./dom.js";
import { post } from "./link.js";
import { folderNames, name, selected } from "./list.js";
import { here, pageAt } from "./pages.js";
import { run, setPaper } from "./saving.js";
import type { Label } from "./words.js";

const input = (id: string) => el(id) as HTMLInputElement;
const select = (id: string) => el(id) as HTMLSelectElement;
const dialog = el("ask") as HTMLDialogElement,
  trash = el("trash") as HTMLDialogElement,
  form = dialog.querySelector("form")!,
  folder = select("folder"),
  menus = ["note-menu", "page-menu", "app-menu", "ink"].map(el);

type Field = "text" | "name" | "folder" | "new-folder" | "number" | "paper";
// What is hidden is disabled, too, or the browser would ask for it.
function show(field: Field, on: boolean) {
  for (const node of form.querySelectorAll<HTMLElement>(
    `[data-field=${field}]`,
  )) {
    node.hidden = !on;
    const control = node.querySelector<HTMLInputElement>("input, select");
    if (control) control.disabled = !on;
  }
}
let answer: ((yes: boolean) => void) | undefined;
function ask(
  title: Label,
  done: Label,
  fields: Field[],
  text?: Label,
): Promise<boolean> {
  label(el("ask-title"), title);
  label(el("done"), done);
  if (text) label(el("ask-text"), text);
  el("done").className = text ? "danger" : "primary";
  for (const field of ["name", "folder", "new-folder", "number", "paper"])
    show(field as Field, fields.includes(field as Field));
  show("text", !!text);
  dialog.showModal();
  if (text) el("cancel").focus();
  return new Promise((resolve) => (answer = resolve));
}
function finish(yes: boolean) {
  const last = answer;
  answer = undefined;
  dialog.close();
  last?.(yes);
}
form.onsubmit = (e) => {
  e.preventDefault();
  for (const field of form.querySelectorAll<HTMLInputElement>(
    "input[maxlength]:enabled",
  ))
    if (!field.value.trim()) {
      field.value = "";
      field.reportValidity();
      return;
    }
  finish(true);
};
el("cancel").onclick = () => finish(false);
dialog.onclose = () => finish(false);
export function close() {
  finish(false);
  trash.close();
  for (const menu of menus) menu.hidePopover();
}

const menuWidth = 240; // as in style.css
for (const menu of menus) {
  const opener = document.querySelector(`[popovertarget=${menu.id}]`)!;
  menu.addEventListener("beforetoggle", (e) => {
    if ((e as ToggleEvent).newState !== "open") return;
    const r = opener.getBoundingClientRect();
    // The colors are as wide as they need, in the middle.
    if (menu.id !== "ink")
      menu.style.left =
        Math.max(8, Math.min(r.left, innerWidth - menuWidth - 8)) + "px";
    if (menu.id !== "page-menu") menu.style.top = r.bottom + 4 + "px";
    else menu.style.bottom = innerHeight - r.top + 4 + "px";
  });
  menu.addEventListener("click", (e) => {
    if (menu.id !== "ink" && (e.target as Element).closest("button"))
      menu.hidePopover();
  });
}

const paper = () => ({
  template: select("paper").value,
  landscape: !!select("side").value,
});
el("create").onclick = async () => {
  input("name").value = "";
  if (await ask("create", "make", ["name", "paper"]))
    run({ create: { title: input("name").value.trim(), ...paper() } });
};
el("rename").onclick = async () => {
  const note = selected!;
  input("name").value = note.title;
  input("name").select();
  if (await ask("rename", "rename", ["name"]))
    run({ title: input("name").value.trim() }, note);
};

// "-" is no folder, "+" a new one, and all others have a "/" before their name.
el("move-note").onclick = async () => {
  const note = selected!;
  folder.replaceChildren(
    new Option(t("none"), "-"),
    ...folderNames().map((name) => new Option(name, "/" + name)),
    new Option(t("newFolder"), "+"),
  );
  folder.value = note.folder ? "/" + note.folder : "-";
  input("folder-name").value = "";
  if (!(await ask("moveNote", "move", ["folder"]))) return;
  const { value } = folder;
  const to =
    value === "+" ? input("folder-name").value.trim() : value.slice(1) || null;
  if (to !== note.folder) run({ folder: to }, note);
};
folder.onchange = () => {
  show("new-folder", folder.value === "+");
  if (folder.value === "+") el("folder-name").focus();
};
el("remove-note").onclick = async () => {
  const note = selected!;
  const asked = ask("removeNote", "remove", [], "removeNoteText");
  el("ask-title").append(": " + name(note));
  if (await asked) run({ delete: null }, note);
};

// The page that the menu was opened for.
let page: HTMLElement | undefined;
el("page-menu").addEventListener("beforetoggle", (e) => {
  if ((e as ToggleEvent).newState !== "open") return;
  page = here();
  el("page-menu-title").textContent =
    t("pageNumber") + " " + page?.dataset.number;
  const isOnly = selected!.pages.length < 2;
  for (const id of ["move-page", "remove-page"])
    (el(id) as HTMLButtonElement).disabled = isOnly;
  (el("set-paper") as HTMLButtonElement).disabled =
    !page?.querySelector("canvas");
});
el("set-paper").onclick = async () => {
  const place = { index: selected!.index, page: page!.dataset.page! };
  const { template, height } = page!.querySelector("canvas")!.dataset;
  const before = paper();
  select("paper").value = JSON.parse(template!);
  select("side").value = Number(height) === 576 ? "landscape" : "";
  if (await ask("paper", "change", ["paper"])) setPaper(place, paper());
  // The next new note has the paper of the last one.
  select("paper").value = before.template;
  select("side").value = before.landscape ? "landscape" : "";
};
el("go-to").onclick = async () => {
  const note = selected!,
    number = input("number");
  label(el("number-text"), "whichPage");
  number.max = String(note.pages.length);
  number.value = here()!.dataset.number!;
  const asked = ask("goTo", "go", ["number"]);
  number.select();
  if ((await asked) && selected === note) pageAt(Number(number.value));
};
el("move-page").onclick = async () => {
  const note = selected!,
    id = page!.dataset.page!,
    number = input("number");
  label(el("number-text"), "newPlace");
  number.max = String(note.pages.length);
  number.value = page!.dataset.number!;
  if (!(await ask("movePage", "move", ["number"]))) return;
  const others = note.pages.filter((p) => p !== id),
    to = Number(number.value) - 1;
  if (note.pages.indexOf(id) !== to)
    run({ move: { page: id, before: others[to] ?? null } }, note);
};
el("remove-page").onclick = async () => {
  const note = selected!,
    id = page!.dataset.page!;
  const asked = ask("removePage", "remove", [], "removePageText");
  el("ask-title").append(" " + page!.dataset.number);
  if (await asked) run({ remove: id }, note);
};

type Deleted = { note: string; title: string | null; at: number };
el("trash-open").onclick = () => {
  el("deleted").replaceChildren();
  label(el("trash-state"), "wait");
  trash.showModal();
  post({ listDeleted: true });
};
el("trash-close").onclick = () => trash.close();
export function showDeleted(all: Deleted[] | null) {
  if (!trash.open) return;
  label(
    el("trash-state"),
    !all ? "trashFailed" : all.length ? undefined : "trashEmpty",
  );
  const rows = (all ?? []).map((note) => {
    const row = document.createElement("li"),
      text = document.createElement("span"),
      when = document.createElement("small"),
      back = document.createElement("button");
    text.textContent = note.title || t("untitled");
    const days = Math.floor((Date.now() / 1000 - note.at) / 86400);
    when.textContent =
      days < 1
        ? t("today")
        : days === 1
          ? t("yesterday")
          : t("daysAgo").replace("{days}", String(days));
    text.append(when);
    label(back, "restore");
    back.ariaLabel = t("restore") + ": " + (note.title || t("untitled"));
    back.onclick = () => {
      trash.close();
      run({ restore: note.note });
    };
    row.append(text, back);
    return row;
  });
  el("deleted").replaceChildren(...rows);
}
