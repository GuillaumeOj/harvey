/**
 * The process-wide autosave registry of one window (spec #52 decisions 6 and 8): one `AutosaveSession` per
 * `recordKey`. A session with something pending (dirty, in flight, retrying offline) or a notice to show outlives its
 * editor; it is forgotten once it is idle, detached and has nothing to show. `flushAll()` is what the window's
 * `pagehide`, `visibilitychange → hidden` and `QuitRequested` listeners call (`installFlushListeners`, once per window
 * at app start).
 */
import { commands, forWindow, listenWhileActive, events as tauriEvents, unwrap } from "@/lib/ipc";
import { AutosaveSession, type Doc, type SessionOptions } from "./session";

type Entry = { session: AutosaveSession; mounts: number };

const entries = new Map<string, Entry>();

/** The session of `recordKey`: the live one when there is one (its state is the freshest), else a new one. */
export function acquireSession(
  recordKey: string,
  value: Doc,
  baseUpdatedAt: string,
  options: SessionOptions,
): AutosaveSession {
  const existing = entries.get(recordKey);
  if (existing) return existing.session;
  const session = new AutosaveSession(recordKey, value, baseUpdatedAt, options);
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
  if (entries.get(entry.session.recordKey) === entry) entries.delete(entry.session.recordKey);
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
