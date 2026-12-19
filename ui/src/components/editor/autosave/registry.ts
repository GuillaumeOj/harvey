/**
 * The process-wide autosave registry of one window (spec #52 decisions 6 and 8): one `AutosaveSession` per
 * `recordKey`. A session with something pending (dirty, in flight, retrying offline) or a notice to show outlives its
 * editor; it is forgotten once it is idle, detached and has nothing to show. `flushAll()` is what the window's
 * `pagehide`, `visibilitychange → hidden` and `QuitRequested` listeners call (`installFlushListeners`, once per window
 * at app start).
 */
import { commands, forWindow, listenWhileActive, events as tauriEvents, unwrap } from "@/lib/ipc";
import { AutosaveSession, type Confirmed, type Doc, type SessionOptions } from "./session";

type Entry = { session: AutosaveSession; mounts: number };

const entries = new Map<string, Entry>();

/**
 * What the server last confirmed to a released session, per record (oldest first, at most `MAX_CONFIRMED`): a page's
 * query cache still holds the snapshot from before the saves, so a remount must not start from it.
 */
const confirmed = new Map<string, Confirmed>();
const MAX_CONFIRMED = 50;

/**
 * The session of `recordKey`: the live one when there is one (its state is the freshest), else a new one. A new one
 * starts from the page's snapshot, unless that snapshot is a version an earlier session of this record already saw
 * replaced (a stale query cache): then from what the server confirmed last. A snapshot this window never saw is newer
 * (another writer) and is taken as is.
 */
export function acquireSession(
  recordKey: string,
  value: Doc,
  baseUpdatedAt: string,
  options: SessionOptions,
): AutosaveSession {
  const existing = entries.get(recordKey);
  if (existing) return existing.session;
  const known = confirmed.get(recordKey);
  const stale = known !== undefined && known.updatedAt !== baseUpdatedAt && known.seen.has(baseUpdatedAt);
  const session = stale
    ? new AutosaveSession(recordKey, known.document, known.updatedAt, options, known.seen)
    : new AutosaveSession(recordKey, value, baseUpdatedAt, options, known?.seen);
  const entry: Entry = { session, mounts: 0 };
  session.onSettled = () => release(entry);
  entries.set(recordKey, entry);
  return session;
}

/** An editor shows `session`. Returns the detach, which flushes and lets the session go once it is idle. */
export function attachSession(session: AutosaveSession): () => void {
  let entry = entries.get(session.recordKey);
  if (!entry || entry.session !== session) {
    // Forgotten meanwhile (StrictMode's unmount / remount, idle in between): register it again.
    entry = { session, mounts: 0 };
    const own = entry;
    session.onSettled = () => release(own);
    entries.set(session.recordKey, entry);
  }
  entry.mounts += 1;
  const attached = entry;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    attached.mounts -= 1;
    void session.flush();
    release(attached);
  };
}

function release(entry: Entry): void {
  if (entry.mounts > 0 || !entry.session.disposable) return;
  const key = entry.session.recordKey;
  if (entries.get(key) !== entry) return;
  entries.delete(key);
  const state = entry.session.confirmed;
  confirmed.delete(key);
  if (state === null) return;
  confirmed.set(key, state);
  if (confirmed.size > MAX_CONFIRMED) {
    const oldest = confirmed.keys().next().value;
    if (oldest !== undefined) confirmed.delete(oldest);
  }
}

/** Flushes every session of this window; resolves when each one is idle (or waiting: offline, failed). */
export async function flushAll(): Promise<void> {
  await Promise.all([...entries.values()].map((entry) => entry.session.flush()));
}

/** For tests: how many sessions the registry holds. */
export function sessionCount(): number {
  return entries.size;
}

/** For tests: forgets every session. */
export function resetRegistry(): void {
  entries.clear();
  confirmed.clear();
}

/** `events.quitRequested`'s shape (a typed tauri-specta event). */
type QuitEvent = { listen(handler: (event: { payload: { token: number } }) => void): Promise<() => void> };

export type FlushListenerDeps = {
  target?: Window;
  /** `events.quitRequested`. */
  quitRequested?: QuitEvent;
  /** The window's `app_quit_ready` (the settings window calls its own wrapper). */
  quitReady?: (token: number) => Promise<unknown>;
};

let installed: (() => void) | null = null;

/**
 * Installs the window's flush triggers, once: `pagehide`, `visibilitychange → hidden`, and `QuitRequested`, which
 * flushes then answers `app_quit_ready({ token })` (the app exits on every window's answer or after 2 s). A window
 * without editors answers at once. Returns the uninstall (tests).
 */
export function installFlushListeners(deps: FlushListenerDeps = {}): () => void {
  if (installed) return installed;
  const target = deps.target ?? window;
  const quitRequested = deps.quitRequested ?? tauriEvents.quitRequested;
  const quitReady = deps.quitReady ?? ((token: number) => unwrap(forWindow("appQuitReady", commands)(token)));

  const onPageHide = () => void flushAll();
  const onVisibility = () => {
    if (target.document.visibilityState === "hidden") void flushAll();
  };
  target.addEventListener("pagehide", onPageHide);
  target.document.addEventListener("visibilitychange", onVisibility);
  const unlisten = listenWhileActive(quitRequested, "quit-requested", ({ token }) => {
    void flushAll()
      .then(() => quitReady(token))
      .catch(() => console.error("quit-requested: ready failed"));
  });

  installed = () => {
    target.removeEventListener("pagehide", onPageHide);
    target.document.removeEventListener("visibilitychange", onVisibility);
    unlisten();
    installed = null;
  };
  return installed;
}
