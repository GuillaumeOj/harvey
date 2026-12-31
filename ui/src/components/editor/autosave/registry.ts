/**
 * The process-wide autosave registry of one window (spec #52 decisions 6 and 8): one `AutosaveSession` per
 * `recordKey`. A session with something pending (dirty, in flight, retrying offline) or a notice to show outlives its
 * editor; it is forgotten once it is idle, detached and has nothing to show. `flushAll()` is what the window's
 * `pagehide`, `visibilitychange → hidden` and `QuitRequested` listeners call (`installFlushListeners`, once per window
 * at app start).
 */
import { onDatabaseReplaced } from "@/lib/databaseReplaced";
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

/** A restore is running (#66): nothing of this window saves, what is opened meanwhile included. */
let held = false;

/**
 * The session of `recordKey`: the live one when there is one (its state is the freshest; the new editor starts from its
 * working document), else a new one. A new one starts from the page's snapshot, unless that snapshot is older than
 * what the server last confirmed to this window (a stale query cache). `updated_at` strictly increases and is
 * fixed-format ISO, so string order is time order; a snapshot from another writer is newer and is taken as is.
 */
export function acquireSession(
  recordKey: string,
  value: Doc,
  baseUpdatedAt: string,
  options: SessionOptions,
): AutosaveSession {
  const existing = entries.get(recordKey);
  if (existing) {
    existing.session.showWorking();
    return existing.session;
  }
  const known = confirmed.get(recordKey);
  const session =
    known !== undefined && baseUpdatedAt < known.updatedAt
      ? new AutosaveSession(recordKey, known.document, known.updatedAt, options, held)
      : new AutosaveSession(recordKey, value, baseUpdatedAt, options, held);
  register(session);
  return session;
}

function register(session: AutosaveSession): Entry {
  const entry: Entry = { session, mounts: 0 };
  session.onSettled = () => release(entry);
  entries.set(session.recordKey, entry);
  return entry;
}

/** An editor shows `session`. Returns the detach, which flushes and lets the session go once it is idle. */
export function attachSession(session: AutosaveSession): () => void {
  // Registered again, a dead session would be given to the next editor of the record.
  if (session.isDiscarded) return () => {};
  const current = entries.get(session.recordKey);
  // Forgotten meanwhile (StrictMode's unmount / remount, idle in between): register it again.
  const entry = current?.session === session ? current : register(session);
  entry.mounts += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    entry.mounts -= 1;
    void session.flush();
    release(entry);
  };
}

/** The session kept for `recordKey`, whose editor may be gone: for a page that shows only its notice (#58). */
export function heldSession(recordKey: string): AutosaveSession | undefined {
  return entries.get(recordKey)?.session;
}

/** Forgets the session of a deleted record and what it could not save, unless an editor shows it. */
export function discardSession(recordKey: string): void {
  const entry = entries.get(recordKey);
  if (!entry || entry.mounts > 0) return;
  entries.delete(recordKey);
  entry.session.discard();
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

/**
 * Something else with text to save before the window goes (#58: the fields of a record). `flush` saves what is pending
 * and resolves once nothing is in flight; it must not wait for what cannot be saved (refused, conflicting).
 */
export type Flushable = {
  flush: () => Promise<void>;
  /** A restore starts or has failed (#66): held, nothing is sent and `flush` resolves at once; let go, it saves. */
  setHeld: (held: boolean) => void;
  /** The database was replaced: drops what is pending for good, whatever comes later. */
  discard: () => void;
};

const flushables = new Set<Flushable>();

/** Adds `flushable` to what `flushAll` saves and a restore holds; returns the removal. */
export function registerFlushable(flushable: Flushable): () => void {
  flushables.add(flushable);
  if (held) flushable.setHeld(true);
  return () => {
    flushables.delete(flushable);
  };
}

/** Every session and flushable. A copy: they may leave as they are let go. */
const everything = (): Flushable[] => [...[...entries.values()].map((entry) => entry.session), ...flushables];

/** Flushes every session and flushable of this window; resolves when each one is idle (or waiting: offline, failed). */
export async function flushAll(): Promise<void> {
  await Promise.all(everything().map((one) => one.flush()));
}

/**
 * Holds every autosave of this window while a restore runs, or lets them go: they then send the text they kept (#66
 * spec decision 24).
 */
export function holdAutosaves(on: boolean): void {
  held = on;
  for (const one of everything()) one.setHeld(on);
}

/**
 * The database was replaced: drops every pending text without saving it, and what the old database had confirmed (a
 * remount would start from it). Editors still on screen keep a dead session until they unmount.
 */
export function discardAutosaves(): void {
  const dropped = everything();
  entries.clear();
  flushables.clear();
  for (const one of dropped) one.discard();
  confirmed.clear();
}

onDatabaseReplaced(discardAutosaves);

/** For tests: how many sessions the registry holds. */
export function sessionCount(): number {
  return entries.size;
}

/** For tests: forgets every session. */
export function resetRegistry(): void {
  entries.clear();
  confirmed.clear();
  flushables.clear();
  held = false;
}

/** `events.quitRequested`'s shape (a typed tauri-specta event). */
type QuitEvent = { listen(handler: (event: { payload: { token: number } }) => void): Promise<() => void> };

type FlushListenerDeps = {
  target?: Window;
  /** `events.quitRequested`. */
  quitRequested?: QuitEvent;
  /** Test seam; default the window's `app_quit_ready` (the settings window's own wrapper there, via `forWindow`). */
  quitReady?: (token: number) => Promise<unknown>;
};

let installed: (() => void) | null = null;

/**
 * Installs the window's flush triggers, once: `pagehide`, `visibilitychange → hidden`, and `QuitRequested`, which
 * flushes then answers `app_quit_ready({ token })` (the app moves on once every window answered, or after 2 s). A window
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
