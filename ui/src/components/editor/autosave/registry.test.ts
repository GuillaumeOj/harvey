import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, doc, ipcError, modelMarkdown, modelRebase } from "@/test/autosave";
import {
  acquireSession,
  attachSession,
  discardAutosaves,
  discardSession,
  flushAll,
  heldSession,
  holdAutosaves,
  installFlushListeners,
  registerFlushable,
  resetRegistry,
  sessionCount,
} from "./registry";
import type { Doc, SaveResult, SessionOptions } from "./session";

const options = (save: SessionOptions["save"]): SessionOptions => ({
  save,
  fetchLatest: async () => ({ document: null, updatedAt: "v0" }),
  rebase: modelRebase,
  toMarkdown: modelMarkdown,
  debounceMs: 800,
});

const okSave = () => vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "v1" }));

function fakeQuitEvent() {
  let handler: ((event: { payload: { token: number } }) => void) | null = null;
  const unlisten = vi.fn();
  return {
    event: {
      listen: vi.fn(async (h: (event: { payload: { token: number } }) => void) => {
        handler = h;
        return unlisten;
      }),
    },
    fire: (token: number) => handler?.({ payload: { token } }),
    unlisten,
  };
}

let uninstall: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  resetRegistry();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.useRealTimers();
});

describe("sessions", () => {
  it("one session per record; a detached idle session is forgotten", async () => {
    const save = okSave();
    const a = acquireSession("note:1", doc("A"), "v0", options(save));
    expect(acquireSession("note:1", doc("other"), "v9", options(save))).toBe(a);
    const detach = attachSession(a);
    expect(sessionCount()).toBe(1);
    detach();
    detach(); // idempotent
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionCount()).toBe(0);
  });

  it("a session with a pending save outlives its editor and is forgotten once it landed", async () => {
    const answer = deferred<SaveResult>();
    const save = vi.fn((_d: Doc, _e: string) => answer.promise);
    const session = acquireSession("note:1", doc("A"), "v0", options(save));
    const detach = attachSession(session);
    session.edit(doc("A", "B"));
    detach();
    expect(save).toHaveBeenCalledTimes(1);
    expect(sessionCount()).toBe(1);
    answer.resolve({ updatedAt: "v1" });
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionCount()).toBe(0);
  });

  it("keeps retrying offline after unmount, and a remount gets the same session", async () => {
    let fail = true;
    const save = vi.fn(async (): Promise<SaveResult> => {
      if (fail) throw ipcError("storage");
      return { updatedAt: "v1" };
    });
    const session = acquireSession("note:1", doc("A"), "v0", options(save));
    const detach = attachSession(session);
    session.edit(doc("A", "B"));
    detach();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot().status).toBe("offline");
    expect(acquireSession("note:1", doc("stale"), "v0", options(save))).toBe(session);
    fail = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(sessionCount()).toBe(0);
  });

  // Real `updated_at` stamps: the stale check compares them (string order is time order).
  const T0 = "2026-12-19T10:00:00.000Z";
  const T1 = "2026-12-19T10:00:01.000Z";
  const T7 = "2026-12-19T10:00:07.000Z";
  const isoSave = () => vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: T1 }));

  it("a remount with the snapshot from before the saves starts from the saved version", async () => {
    const save = isoSave();
    const session = acquireSession("note:1", doc("A"), T0, options(save));
    const detach = attachSession(session);
    const saved = doc("A", "B");
    session.edit(saved);
    detach();
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionCount()).toBe(0);
    // The page's query cache still holds T0.
    const again = acquireSession("note:1", doc("A"), T0, options(save));
    expect(again).not.toBe(session);
    expect(again.getSnapshot().shown).toBe(saved);
    again.edit(doc("A", "B", "C"));
    await again.flush();
    expect(save.mock.calls.at(-1)?.[1]).toBe(T1);
  });

  it("a remount with a newer snapshot (another writer) takes it", async () => {
    const save = isoSave();
    const session = acquireSession("note:1", doc("A"), T0, options(save));
    const detach = attachSession(session);
    session.edit(doc("A", "B"));
    detach();
    await vi.advanceTimersByTimeAsync(0);
    const again = acquireSession("note:1", doc("remote"), T7, options(save));
    again.edit(doc("remote", "x"));
    await again.flush();
    expect(save.mock.calls.at(-1)?.[1]).toBe(T7);
  });

  it("a remount on a live session starts the editor from its working document", () => {
    const session = acquireSession("note:1", doc("A"), T0, options(isoSave()));
    attachSession(session);
    const typed = doc("A", "typed");
    session.edit(typed);
    expect(session.getSnapshot().shown).not.toBe(typed);
    expect(acquireSession("note:1", doc("stale"), T0, options(isoSave()))).toBe(session);
    expect(session.getSnapshot().shown).toBe(typed);
  });

  it("a session with a notice stays until it is dismissed", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("not_found");
    });
    const session = acquireSession("note:1", doc("A"), "v0", options(save));
    const detach = attachSession(session);
    session.edit(doc("B"));
    detach();
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionCount()).toBe(1);
    session.dismissNotice();
    expect(sessionCount()).toBe(0);
  });

  it("re-registers a session forgotten between an unmount and a remount (StrictMode)", async () => {
    const session = acquireSession("note:1", doc("A"), "v0", options(okSave()));
    attachSession(session)();
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionCount()).toBe(0);
    const detach = attachSession(session);
    expect(sessionCount()).toBe(1);
    expect(acquireSession("note:1", null, "v0", options(okSave()))).toBe(session);
    detach();
  });

  it("flushAll saves every session now", async () => {
    const save1 = okSave();
    const save2 = okSave();
    const one = acquireSession("a", doc("A"), "v0", options(save1));
    const two = acquireSession("b", doc("B"), "v0", options(save2));
    attachSession(one);
    attachSession(two);
    one.edit(doc("A1"));
    two.edit(doc("B1"));
    await flushAll();
    expect(save1).toHaveBeenCalledTimes(1);
    expect(save2).toHaveBeenCalledTimes(1);
  });
});

describe("installFlushListeners", () => {
  it("flushes on pagehide and on visibilitychange → hidden only", async () => {
    const quit = fakeQuitEvent();
    uninstall = installFlushListeners({ quitRequested: quit.event, quitReady: vi.fn(async () => null) });
    const save = okSave();
    const session = acquireSession("note:1", doc("A"), "v0", options(save));
    attachSession(session);

    session.edit(doc("B"));
    window.dispatchEvent(new Event("pagehide"));
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);

    const visibility = vi.spyOn(document, "visibilityState", "get");
    session.edit(doc("C"));
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(save).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(save).toHaveBeenCalledTimes(2);
    visibility.mockRestore();
  });

  it("QuitRequested flushes, then answers app_quit_ready with the token", async () => {
    const quit = fakeQuitEvent();
    const quitReady = vi.fn(async () => null);
    uninstall = installFlushListeners({ quitRequested: quit.event, quitReady });
    await vi.advanceTimersByTimeAsync(0);
    const answer = deferred<SaveResult>();
    const save = vi.fn((_d: Doc, _e: string) => answer.promise);
    const session = acquireSession("note:1", doc("A"), "v0", options(save));
    attachSession(session);
    session.edit(doc("B"));

    quit.fire(42);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(quitReady).not.toHaveBeenCalled();
    answer.resolve({ updatedAt: "v1" });
    await vi.advanceTimersByTimeAsync(0);
    expect(quitReady).toHaveBeenCalledWith(42);
  });

  it("a window without editors answers at once; a failed answer is logged without content", async () => {
    const quit = fakeQuitEvent();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const quitReady = vi.fn(async () => Promise.reject(new Error("gone")));
    uninstall = installFlushListeners({ quitRequested: quit.event, quitReady });
    await vi.advanceTimersByTimeAsync(0);
    quit.fire(7);
    await vi.advanceTimersByTimeAsync(0);
    expect(quitReady).toHaveBeenCalledWith(7);
    expect(error).toHaveBeenCalledWith("quit-requested: ready failed");
    error.mockRestore();
  });

  it("installs once and uninstalls everything", async () => {
    const quit = fakeQuitEvent();
    const first = installFlushListeners({ quitRequested: quit.event, quitReady: vi.fn(async () => null) });
    expect(installFlushListeners({ quitRequested: quit.event })).toBe(first);
    await vi.advanceTimersByTimeAsync(0);
    expect(quit.event.listen).toHaveBeenCalledTimes(1);
    first();
    expect(quit.unlisten).toHaveBeenCalled();
    const save = okSave();
    const session = acquireSession("note:1", doc("A"), "v0", options(save));
    attachSession(session);
    session.edit(doc("B"));
    window.dispatchEvent(new Event("pagehide"));
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    ["main", "app_quit_ready"],
    ["settings", "settings__app_quit_ready"],
  ])("defaults to the %s window's quit-ready command", async (label, command) => {
    mockWindows(label);
    const calls: [string, unknown][] = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return null;
    });
    const quit = fakeQuitEvent();
    uninstall = installFlushListeners({ quitRequested: quit.event });
    await vi.advanceTimersByTimeAsync(0);
    quit.fire(3);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toContainEqual([command, { token: 3 }]);
    clearMocks();
  });
});

describe("discardSession", () => {
  const gone = () => vi.fn(async (): Promise<SaveResult> => Promise.reject(ipcError("not_found")));

  it("forgets the notice of a deleted record", async () => {
    const session = acquireSession("person:1", doc("A"), "v0", options(gone()));
    const detach = attachSession(session);
    session.edit(doc("B"));
    detach();
    await vi.advanceTimersByTimeAsync(0);
    expect(heldSession("person:1")?.getSnapshot().notice).toEqual({ kind: "deleted" });
    discardSession("person:1");
    expect(sessionCount()).toBe(0);
    expect(heldSession("person:1")).toBeUndefined();
  });

  it("stops a save still running, and its retries", async () => {
    const answer = deferred<SaveResult>();
    const save = vi.fn((_d: Doc, _e: string) => answer.promise);
    const session = acquireSession("person:1", doc("A"), "v0", options(save));
    const detach = attachSession(session);
    session.edit(doc("B"));
    detach();
    discardSession("person:1");
    answer.reject(ipcError("storage"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().notice).toBeNull();
    await flushAll();
  });

  it("leaves the session of a mounted editor alone", () => {
    attachSession(acquireSession("person:1", doc("A"), "v0", options(okSave())));
    discardSession("person:1");
    expect(sessionCount()).toBe(1);
    discardSession("person:2");
  });
});

describe("during a restore (#66)", () => {
  it("held: nothing is sent and a flush answers at once; let go, the kept text is saved", async () => {
    const save = okSave();
    const session = acquireSession("note:1", doc("A"), "v0", options(save));
    attachSession(session);
    holdAutosaves(true);
    session.edit(doc("B"));
    await flushAll();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).not.toHaveBeenCalled();
    holdAutosaves(false);
    expect(save).toHaveBeenCalledOnce();
  });

  it("holds a session opened meanwhile, and the follow-up of a save that was in flight", async () => {
    const answer = deferred<SaveResult>();
    const save = vi.fn(() => answer.promise);
    const first = acquireSession("note:1", doc("A"), "v0", options(save));
    first.edit(doc("B"));
    void first.flush();
    first.edit(doc("C"));
    holdAutosaves(true);
    answer.resolve({ updatedAt: "v1" });
    const other = okSave();
    const second = acquireSession("note:2", doc("A"), "v0", options(other));
    second.edit(doc("B"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
    holdAutosaves(false);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(expect.anything(), "v1");
    expect(other).toHaveBeenCalledOnce();
  });

  it("discarded: no edit, timer, flush, detach or late answer sends anything, whatever that answer is", async () => {
    for (const settle of [
      (d: ReturnType<typeof deferred<SaveResult>>) => d.resolve({ updatedAt: "v1" }),
      (d: ReturnType<typeof deferred<SaveResult>>) => d.reject(ipcError("conflict")),
      (d: ReturnType<typeof deferred<SaveResult>>) => d.reject(ipcError("storage")),
    ]) {
      const answer = deferred<SaveResult>();
      const save = vi.fn(() => answer.promise);
      const session = acquireSession("note:1", doc("A"), "v0", options(save));
      const detach = attachSession(session);
      session.edit(doc("B"));
      const flushed = session.flush();
      session.edit(doc("C"));
      discardAutosaves();
      await flushed;
      settle(answer);
      session.edit(doc("D"));
      detach();
      attachSession(session)();
      await flushAll();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(save).toHaveBeenCalledOnce();
      expect(sessionCount()).toBe(0);
    }
  });

  it("holds and drops the flushables too, one registered meanwhile included, until they leave", () => {
    const flushable = () => ({ flush: vi.fn(async () => {}), setHeld: vi.fn(), discard: vi.fn() });
    const [first, second, gone] = [flushable(), flushable(), flushable()];
    registerFlushable(first);
    registerFlushable(gone)();
    expect(first.setHeld).not.toHaveBeenCalled();
    holdAutosaves(true);
    registerFlushable(second);
    expect([first, second].map((f) => f.setHeld.mock.calls)).toEqual([[[true]], [[true]]]);
    holdAutosaves(false);
    expect(first.setHeld).toHaveBeenLastCalledWith(false);
    discardAutosaves();
    expect([first, second].map((f) => f.discard.mock.calls.length)).toEqual([1, 1]);
    discardAutosaves();
    expect(first.discard).toHaveBeenCalledOnce();
    expect(gone.setHeld).not.toHaveBeenCalled();
    expect(gone.discard).not.toHaveBeenCalled();
  });

  it("discarded during a conflict: the resolution stops", async () => {
    const latest = deferred<{ document: Doc; updatedAt: string }>();
    const save = vi.fn(() => Promise.reject(ipcError("conflict")));
    const rebase = vi.fn(modelRebase);
    const session = acquireSession("note:1", doc("A"), "v0", {
      ...options(save),
      fetchLatest: () => latest.promise,
      rebase,
    });
    session.edit(doc("B"));
    await vi.advanceTimersByTimeAsync(800);
    discardAutosaves();
    latest.resolve({ document: doc("A", "autre"), updatedAt: "v5" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(rebase).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledOnce();
  });

  it("discarded: the next editor starts from its snapshot, not from what the old database confirmed", async () => {
    const session = acquireSession("note:1", doc("A"), "v0", options(okSave()));
    const detach = attachSession(session);
    session.edit(doc("ancien"));
    await flushAll();
    detach();
    discardAutosaves();
    const restored = doc("restauré");
    expect(acquireSession("note:1", restored, "v0", options(okSave())).document).toBe(restored);
  });
});
