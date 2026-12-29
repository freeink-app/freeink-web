// The dialogs that make a link to the open note, and that list and end all links.
import { button, copyText, el, label, t } from "./dom.js";
import { post } from "./link.js";
import { byIndex, name, selected, type Note } from "./list.js";
import { canBegin } from "./saving.js";
import type { Label } from "./words.js";

type Link = {
  link: string;
  note: number | null;
  until: number;
  address: string;
};
export type Links = { days: number[]; all: Link[] };

const one = el("share") as HTMLDialogElement,
  every = el("links") as HTMLDialogElement,
  days = el("share-days") as HTMLSelectElement,
  address = el("share-link") as HTMLInputElement;
let note: Note | undefined,
  link: Link | undefined,
  known = false,
  // Closing the dialog stops the copy with this number.
  turn = 0;

function busy(state?: Label) {
  label(el("share-state"), state);
  label(el("links-state"), state);
  const wait = state === "wait";
  days.disabled = button("share-now").disabled = wait || !known;
  button("share-end").disabled = wait;
  for (const b of every.querySelectorAll<HTMLButtonElement>("li .bad"))
    b.disabled = wait;
}
function show() {
  el("share-old").hidden = !link;
  label(el("share-now"), link ? "updateLink" : "createLink");
  el("share-now").className = link ? "" : "primary";
  el("share-copy").hidden = el("share-end").hidden = !link;
  address.value = link?.address ?? "";
  el("share-until").textContent = link ? left(link) : "";
  label(el("share-days-text"), link ? "updateFor" : "worksFor");
}
function left({ until }: Link) {
  const days = Math.round((until - Date.now() / 1000) / 86400);
  return days <= 1 ? t("endsSoon") : t("daysLeft").replace("{days}", `${days}`);
}

el("share-note").onclick = () => {
  if (!canBegin()) return;
  note = selected;
  link = undefined;
  known = false;
  days.replaceChildren();
  el("share-name").textContent = name(note!);
  show();
  busy("wait");
  one.showModal();
  post({ links: true });
};
el("links-open").onclick = () => {
  el("all-links").replaceChildren();
  busy("wait");
  every.showModal();
  post({ links: true });
};
el("share-now").onclick = () => {
  busy("wait");
  post({
    share: {
      index: note!.index,
      link: link?.link,
      days: Number(days.value),
      turn: ++turn,
    },
  });
};
const end = (link: Link) => {
  busy("wait");
  post({ endLink: link.link });
};
el("share-end").onclick = () => end(link!);
el("share-copy").onclick = () => {
  address.select();
  copyText(address.value, el("share-state"));
};
el("share-close").onclick = () => one.close();
el("links-close").onclick = () => every.close();
one.onclose = () => post({ stopShare: turn });
export function close() {
  one.close();
  every.close();
}

export function sharing([done, all]: [number, number]) {
  if (all) el("share-state").textContent = `${t("sending")} ${done} / ${all}`;
}
const reasons: Record<string, Label> = {
  noLinks: "noLinks",
  offline: "unreachable",
  busy: "shareBusy",
  missing: "shareGone",
  large: "shareLarge",
  full: "shareFull",
};
export function linksFailed(why: string) {
  busy(reasons[why] ?? "shareFailed");
}
export function showLinks(links: Links) {
  known = true;
  if (one.open) {
    link = links.all.find((l) => l.note === note!.index);
    const before = days.value || "30";
    days.replaceChildren(
      ...links.days.map(
        (n) => new Option(t("days").replace("{days}", `${n}`), `${n}`),
      ),
    );
    days.value = before;
    if (!days.value) days.selectedIndex = 0;
    show();
  }
  busy(every.open && !links.all.length ? "linksEmpty" : undefined);
  if (!every.open) return;
  const rows = links.all.map((link) => {
    const row = document.createElement("li"),
      text = document.createElement("span"),
      when = document.createElement("small"),
      copy = document.createElement("button"),
      stop = document.createElement("button");
    const of = byIndex(link.note ?? undefined);
    const title = of ? name(of) : t("linkElsewhere");
    text.textContent = title;
    when.textContent = left(link);
    text.append(when);
    label(copy, "copyLink");
    copy.ariaLabel = t("copyLink") + ": " + title;
    copy.onclick = () => copyText(link.address, el("links-state"));
    label(stop, "endLink");
    stop.className = "bad";
    stop.ariaLabel = t("endLink") + ": " + title;
    stop.onclick = () => end(link);
    row.append(text, copy, stop);
    return row;
  });
  el("all-links").replaceChildren(...rows);
}
