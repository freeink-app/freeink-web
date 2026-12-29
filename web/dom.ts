import { words, type Label } from "./words.js";

export const root = document.documentElement;
export const el = (id: string) => document.getElementById(id)!;
export const button = (id: string) => el(id) as HTMLButtonElement;
export const t = (key: Label) => words[key][root.lang === "vi" ? 1 : 0];

// The key stays on the element, so that a change of the language finds it again.
export function label(node: HTMLElement, key?: Label) {
  if (key) node.dataset.t = key;
  else delete node.dataset.t;
  node.textContent = key ? t(key) : "";
}

export async function copyText(text: string, state: HTMLElement) {
  label(state);
  const done = navigator.clipboard?.writeText(text) ?? Promise.reject();
  label(
    state,
    await done.then(
      () => "copied" as const,
      () => "notCopied" as const,
    ),
  );
}

export function translate(language: "en" | "vi") {
  root.lang = language;
  for (const node of document.querySelectorAll<HTMLElement>("[data-t]"))
    label(node, node.dataset.t as Label);
  for (const node of document.querySelectorAll<HTMLElement>("[data-name]")) {
    node.ariaLabel = t(node.dataset.name as Label);
    const key = node.getAttribute("aria-keyshortcuts");
    if (node.tagName === "BUTTON")
      node.title = node.ariaLabel + (key ? ` (${key})` : "");
  }
}
