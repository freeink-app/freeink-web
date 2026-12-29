// What a tab remembers of its session, so that loading the page again does not sign out. It is gone
// with the tab. Of closed tabs only the numbers of their sessions stay, to end them later: a page
// cannot tell whether it is closed or loaded again.
export type Session = { id: number; token: string; key: string; user: string };
type Kept = Session & { at: number; page?: string };

const HERE = "freeink-session",
  ALL = "freeink-sessions";
const lockOf = (id: number) => HERE + "-" + id;

function read<T>(store: Storage, name: string): T | undefined {
  try {
    return JSON.parse(store.getItem(name) ?? "") as T;
  } catch {
    return undefined;
  }
}
function write(store: Storage, name: string, value?: object) {
  try {
    if (value) store.setItem(name, JSON.stringify(value));
    else store.removeItem(name);
  } catch {
    /* Without storage, loading again signs out. */
  }
}

export const kept = () => read<Kept>(sessionStorage, HERE);
export const forget = () => write(sessionStorage, HERE);
// `at` is when somebody was last active, and `page` the one on the screen.
export function keep(session: Session, at: number, page?: string) {
  write(sessionStorage, HERE, { ...session, at, page });
}

const all = () => read<number[]>(localStorage, ALL) ?? [];
const setAll = (ids: number[]) =>
  write(localStorage, ALL, ids.length ? ids : undefined);
export const ended = (id: number) => setAll(all().filter((i) => i !== id));

// Its number stays until the server has answered, so that the next sign-in tries again.
export const end = ({ id, token }: Session, which = id) =>
  fetch("/v1/sessions/" + which, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + token },
  }).then(
    ({ status }) => status < 429 && ended(which),
    () => {},
  );

let release: (() => void) | undefined;
export function letGo() {
  release?.();
  release = undefined;
}
// Notes that this tab has the session, and ends those of tabs that are closed.
export async function hold(session: Session) {
  letGo();
  const { id } = session;
  if (!navigator.locks) return;
  setAll([...new Set([...all(), id])]);
  navigator.locks
    .request(lockOf(id), () => new Promise<void>((done) => (release = done)))
    .catch(() => {});
  const { held = [], pending = [] } = await navigator.locks.query();
  const open = new Set([...held, ...pending].map((lock) => lock.name));
  for (const old of all())
    if (old !== id && !open.has(lockOf(old))) end(session, old);
}
