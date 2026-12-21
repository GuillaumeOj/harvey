import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RebaseOutcome } from "@/bindings";
import { deferred, doc, ipcError, modelMarkdown, modelRebase, texts } from "@/test/autosave";
import type { RichTextEditorHandle } from "../RichTextEditor";
import {
  AutosaveSession,
  BACKOFF_MS,
  type Doc,
  errorKind,
  type Latest,
  type SaveResult,
  type SessionOptions,
  VERSION_SEPARATOR,
} from "./session";

const tick = () => vi.advanceTimersByTimeAsync(0);

function setup(overrides: Partial<SessionOptions> = {}, value: Doc = doc("A")) {
  let n = 0;
  const save = vi.fn(async (_doc: Doc, _expected: string): Promise<SaveResult> => ({ updatedAt: `v${++n}` }));
  const fetchLatest = vi.fn(async (): Promise<Latest> => ({ document: value, updatedAt: "v0" }));
  const rebase = vi.fn(modelRebase);
  const toMarkdown = vi.fn(modelMarkdown);
  const options: SessionOptions = { save, fetchLatest, rebase, toMarkdown, debounceMs: 800, ...overrides };
  const session = new AutosaveSession("note:1", value, "v0", options);
  return { session, options, save, fetchLatest, rebase, toMarkdown };
}

function fakeEditor(): RichTextEditorHandle & { appended: Doc[] } {
  const appended: Doc[] = [];
  return {
    appended,
    focus: vi.fn(),
    whenSettled: vi.fn(async () => {}),
    appendBlocks: vi.fn((blocks) => appended.push(blocks)),
    announce: vi.fn(),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("debounce", () => {
  it("saves 800 ms after the last edit, with the snapshot's version", async () => {
    const { session, save } = setup();
    session.edit(doc("A", "B"));
    await vi.advanceTimersByTimeAsync(500);
    session.edit(doc("A", "B", "C"));
    await vi.advanceTimersByTimeAsync(799);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(texts(save.mock.calls[0]?.[0] ?? null)).toEqual(["A", "B", "C"]);
    expect(save.mock.calls[0]?.[1]).toBe("v0");
    expect(session.getSnapshot().status).toBe("saved");
  });

  it("uses the version each save returned for the next one", async () => {
    const { session, save } = setup();
    session.edit(doc("1"));
    await vi.advanceTimersByTimeAsync(800);
    session.edit(doc("2"));
    await vi.advanceTimersByTimeAsync(800);
    expect(save.mock.calls.map((call) => call[1])).toEqual(["v0", "v1"]);
  });

  it("does nothing on flush when nothing changed", async () => {
    const { session, save } = setup();
    await session.flush();
    expect(save).not.toHaveBeenCalled();
    expect(session.disposable).toBe(true);
  });
});

describe("flush and coalescing", () => {
  it("flush saves at once and resolves when the save landed", async () => {
    const { session, save } = setup();
    session.edit(doc("B"));
    const done = vi.fn();
    void session.flush().then(done);
    expect(save).toHaveBeenCalledTimes(1);
    await tick();
    expect(done).toHaveBeenCalled();
    // The debounce was cancelled: no second save.
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("keeps one save in flight and sends one follow-up with the returned version", async () => {
    const first = deferred<SaveResult>();
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "v2" }));
    save.mockImplementationOnce(() => first.promise);
    const { session } = setup({ save });
    session.edit(doc("1"));
    void session.flush();
    session.edit(doc("12"));
    session.edit(doc("123"));
    await vi.advanceTimersByTimeAsync(800);
    void session.flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().status).toBe("saving");
    first.resolve({ updatedAt: "v1" });
    await tick();
    expect(save).toHaveBeenCalledTimes(2);
    expect(texts(save.mock.calls[1]?.[0] ?? null)).toEqual(["123"]);
    expect(save.mock.calls[1]?.[1]).toBe("v1");
    expect(session.getSnapshot().status).toBe("saved");
  });
});

describe("storage busy", () => {
  it("goes offline and retries with the backoff 1, 2, 4, 8, 16, then 30 s", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("storage");
    });
    const { session } = setup({ save });
    session.edit(doc("B"));
    await session.flush();
    expect(session.getSnapshot().status).toBe("offline");
    let calls = 1;
    for (const delay of [...BACKOFF_MS, 30000]) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(save).toHaveBeenCalledTimes(calls);
      await vi.advanceTimersByTimeAsync(1);
      calls += 1;
      expect(save).toHaveBeenCalledTimes(calls);
    }
    // Always the same version.
    expect(new Set(save.mock.calls.map((call) => (call as unknown[])[1]))).toEqual(new Set(["v0"]));
  });

  it("treats maintenance as storage; an edit retries at once; success resets the backoff", async () => {
    let fail = 2;
    const save = vi.fn(async (): Promise<SaveResult> => {
      if (fail-- > 0) throw ipcError("maintenance");
      return { updatedAt: "v1" };
    });
    const { session } = setup({ save });
    session.edit(doc("B"));
    await session.flush();
    expect(session.getSnapshot().status).toBe("offline");
    session.edit(doc("BC"));
    expect(save).toHaveBeenCalledTimes(2);
    await tick();
    expect(session.getSnapshot().status).toBe("offline");
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(3);
    expect(session.getSnapshot().status).toBe("saved");
    // Reset: the next outage starts again at 1 s.
    fail = 1;
    session.edit(doc("BCD"));
    await session.flush();
    expect(session.getSnapshot().status).toBe("offline");
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(5);
  });

  it("flush while offline retries at once and resolves after the attempt", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("storage");
    });
    const { session } = setup({ save });
    session.edit(doc("B"));
    await session.flush();
    await session.flush();
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe("failed", () => {
  it.each(["validation", "permission_denied", "internal"] as const)(
    "%s → failed, retried on the next edit",
    async (kind) => {
      const save = vi.fn(async (): Promise<SaveResult> => ({ updatedAt: "v1" }));
      save.mockRejectedValueOnce(ipcError(kind));
      const { session } = setup({ save });
      session.edit(doc("B"));
      await session.flush();
      expect(session.getSnapshot().status).toBe("failed");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(save).toHaveBeenCalledTimes(1);
      session.edit(doc("BC"));
      await vi.advanceTimersByTimeAsync(800);
      expect(save).toHaveBeenCalledTimes(2);
      expect(session.getSnapshot().status).toBe("saved");
    },
  );

  it("a rejection that is not an IpcError is internal", () => {
    expect(errorKind(new Error("boom"))).toBe("internal");
    expect(errorKind(ipcError("storage"))).toBe("storage");
  });

  it("keeps failed while the retry is in flight", async () => {
    const pending = deferred<SaveResult>();
    const save = vi.fn((): Promise<SaveResult> => pending.promise);
    save.mockRejectedValueOnce(ipcError("validation"));
    const { session } = setup({ save });
    session.edit(doc("B"));
    await session.flush();
    void session.flush();
    expect(session.getSnapshot().status).toBe("failed");
    pending.resolve({ updatedAt: "v1" });
    await tick();
    expect(session.getSnapshot().status).toBe("saved");
  });
});

describe("conflict", () => {
  const conflictOnce = () => {
    let n = 0;
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: `w${++n}` }));
    save.mockRejectedValueOnce(ipcError("conflict"));
    return save;
  };

  it("same → adopts the stored version, nothing more to send", async () => {
    const local = doc("A", "B");
    const save = conflictOnce();
    const fetchLatest = vi.fn(async () => ({ document: doc("A", "B"), updatedAt: "r1" }));
    const { session, rebase } = setup({ save, fetchLatest });
    session.edit(local);
    await session.flush();
    expect(rebase).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().status).toBe("saved");
    expect(session.getSnapshot().notice).toBeNull();
    session.edit(doc("A", "B", "C"));
    await session.flush();
    expect(save.mock.calls[1]?.[1]).toBe("r1");
  });

  it("rebased → appends the remote blocks in the editor, saves with latest.updatedAt, notice and « Conflit résolu »", async () => {
    const save = conflictOnce();
    const fetchLatest = vi.fn(async () => ({ document: doc("A", "Claude"), updatedAt: "r1" }));
    const { session } = setup({ save, fetchLatest });
    const editor = fakeEditor();
    session.setEditor(editor);
    session.edit(doc("A", "mine"));
    await session.flush();
    expect(editor.whenSettled).toHaveBeenCalled();
    expect(editor.appended.map(texts)).toEqual([["Claude"]]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[1]).toBe("r1");
    expect(texts(save.mock.calls[1]?.[0] ?? null)).toEqual(["A", "mine", "Claude"]);
    expect(texts(session.document)).toEqual(["A", "mine", "Claude"]);
    expect(session.getSnapshot().notice).toEqual({ kind: "rebased" });
    expect(session.getSnapshot().status).toBe("conflict_resolved");
  });

  it("the editor's own onChange from appendBlocks is not a user edit (no extra save)", async () => {
    const save = conflictOnce();
    const fetchLatest = vi.fn(async () => ({ document: doc("A", "Claude"), updatedAt: "r1" }));
    const { session } = setup({ save, fetchLatest });
    const editor = fakeEditor();
    editor.appendBlocks = vi.fn((blocks) => session.edit([...(session.document ?? []), ...blocks]));
    session.setEditor(editor);
    session.edit(doc("A", "mine"));
    await session.flush();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().status).toBe("conflict_resolved");
  });

  it("rebased with nothing appended saves silently", async () => {
    const save = conflictOnce();
    const rebase = vi.fn(async (_b: Doc, _u: Doc, local: Doc) => ({
      status: "ok" as const,
      data: { kind: "rebased", document: local, appended: 0 } as RebaseOutcome,
    }));
    const { session } = setup({ save, rebase });
    const editor = fakeEditor();
    session.setEditor(editor);
    session.edit(doc("A", "B"));
    await session.flush();
    expect(editor.appendBlocks).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().notice).toBeNull();
    expect(session.getSnapshot().status).toBe("saved");
  });

  it("reload → the stored version is shown, the local one copyable", async () => {
    const save = conflictOnce();
    const fetchLatest = vi.fn(async () => ({ document: doc("X"), updatedAt: "r1" }));
    const { session, toMarkdown } = setup({ save, fetchLatest });
    session.edit(doc("A", "mine"));
    await session.flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(texts(session.document)).toEqual(["X"]);
    expect(session.getSnapshot().notice).toEqual({ kind: "reloaded" });
    expect(session.getSnapshot().status).toBe("idle");
    expect(session.disposable).toBe(false);
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(session.copyLocalVersion()).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("A\nmine");
    expect(toMarkdown).toHaveBeenCalledTimes(1);
    // The next save uses the reloaded version.
    session.edit(doc("X", "Y"));
    await session.flush();
    expect(save.mock.calls[1]?.[1]).toBe("r1");
    vi.unstubAllGlobals();
  });

  it("a second reload adds to the recoverable versions; dismiss clears them and focuses the editor", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("conflict");
    });
    let r = 0;
    const fetchLatest = vi.fn(async () => ({ document: doc(`X${++r}`), updatedAt: `r${r}` }));
    const { session } = setup({ save, fetchLatest });
    const editor = fakeEditor();
    session.setEditor(editor);
    session.edit(doc("first"));
    await session.flush();
    const firstNotice = session.getSnapshot().notice;
    session.edit(doc("second"));
    await session.flush();
    expect(session.getSnapshot().notice).not.toBe(firstNotice);
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await session.copyLocalVersion();
    expect(writeText).toHaveBeenCalledWith(`second${VERSION_SEPARATOR}first`);
    session.dismissNotice();
    expect(editor.focus).toHaveBeenCalled();
    expect(session.getSnapshot().notice).toBeNull();
    // A notice that goes by itself leaves the focus where it is.
    vi.mocked(editor.focus).mockClear();
    session.dismissNotice({ focus: false });
    expect(editor.focus).not.toHaveBeenCalled();
    await expect(session.copyLocalVersion()).resolves.toBe(false);
    expect(session.disposable).toBe(true);
    vi.unstubAllGlobals();
  });

  it("copy hands the clipboard the pending Markdown from the click itself (WebKit's user gesture)", async () => {
    const save = conflictOnce();
    const fetchLatest = vi.fn(async () => ({ document: doc("X"), updatedAt: "r1" }));
    const { session } = setup({ save, fetchLatest });
    session.edit(doc("mine"));
    await session.flush();
    class FakeClipboardItem {
      constructor(readonly items: Record<string, Promise<Blob>>) {}
    }
    const write = vi.fn(async (_items: FakeClipboardItem[]) => {});
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    vi.stubGlobal("navigator", { clipboard: { write, writeText: vi.fn() } });
    const copied = session.copyLocalVersion();
    // Synchronously, before the Markdown export answered.
    expect(write).toHaveBeenCalledTimes(1);
    await expect(copied).resolves.toBe(true);
    const blob = await write.mock.calls[0]?.[0][0]?.items["text/plain"];
    await expect(blob?.text()).resolves.toBe("mine");
    vi.unstubAllGlobals();
  });

  it("copy fails when the clipboard or the Markdown export fails", async () => {
    const save = conflictOnce();
    const fetchLatest = vi.fn(async () => ({ document: doc("X"), updatedAt: "r1" }));
    const toMarkdown = vi.fn(async () => ({
      status: "error" as const,
      error: { kind: "validation" as const, field: "rich_text", key: "rich_text.invalid" },
    }));
    const { session } = setup({ save, fetchLatest });
    session.edit(doc("mine"));
    await session.flush();
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) } });
    await expect(session.copyLocalVersion()).resolves.toBe(false);
    vi.stubGlobal("navigator", {});
    await expect(session.copyLocalVersion()).resolves.toBe(false);
    session.options = { ...session.options, toMarkdown };
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => {}) } });
    await expect(session.copyLocalVersion()).resolves.toBe(false);
    vi.unstubAllGlobals();
  });

  it("caps consecutive rebases at 3, then reloads", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("conflict");
    });
    let r = 0;
    // Every time, something was appended remotely again.
    const fetchLatest = vi.fn(async () => {
      r += 1;
      return { document: doc("A", ...Array.from({ length: r }, (_, i) => `c${i}`)), updatedAt: `r${r}` };
    });
    const { session, rebase } = setup({ save, fetchLatest });
    session.edit(doc("A", "mine"));
    await session.flush();
    expect(rebase).toHaveBeenCalledTimes(4);
    expect(save).toHaveBeenCalledTimes(4);
    expect(session.getSnapshot().notice).toEqual({ kind: "reloaded" });
    expect(texts(session.document)).toEqual(["A", "c0", "c1", "c2", "c3"]);
  });

  it("re-runs the rebase on the fresh document when the user typed during the resolution", async () => {
    const save = conflictOnce();
    const latest = deferred<Latest>();
    const fetchLatest = vi.fn(() => latest.promise);
    const { session, rebase } = setup({ save, fetchLatest });
    session.edit(doc("A", "mine"));
    void session.flush();
    await tick();
    const firstRebase = rebase.mock.calls.length;
    latest.resolve({ document: doc("A", "Claude"), updatedAt: "r1" });
    // Typed while the rebase was being decided.
    session.edit(doc("A", "mine!"));
    await tick();
    await tick();
    expect(rebase.mock.calls.length).toBeGreaterThanOrEqual(firstRebase + 1);
    await vi.advanceTimersByTimeAsync(1000);
    const last = save.mock.calls.at(-1);
    expect(texts(last?.[0] ?? null)).toEqual(["A", "mine!", "Claude"]);
    expect(last?.[1]).toBe("r1");
  });

  it("typing during the awaits keeps the fresh document for « Copier ma version » on reload", async () => {
    const save = conflictOnce();
    const outcome = deferred<{ status: "ok"; data: RebaseOutcome }>();
    const rebase = vi.fn(modelRebase);
    rebase.mockImplementationOnce(() => outcome.promise);
    const fetchLatest = vi.fn(async () => ({ document: doc("X"), updatedAt: "r1" }));
    const { session } = setup({ save, fetchLatest, rebase });
    session.edit(doc("mine"));
    void session.flush();
    await tick();
    session.edit(doc("mine, more"));
    outcome.resolve({ status: "ok", data: { kind: "reload" } });
    await tick();
    expect(session.getSnapshot().notice).toEqual({ kind: "reloaded" });
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => {}) } });
    await session.copyLocalVersion();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("mine, more");
    vi.unstubAllGlobals();
  });

  it("passes the unconfirmed save (lost answer) so that our own landed save is not taken for an append", async () => {
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "w" }));
    save.mockRejectedValueOnce(ipcError("internal"));
    save.mockRejectedValueOnce(ipcError("conflict"));
    // Our save [A, B] landed, its answer was lost, then Claude appended C.
    const fetchLatest = vi.fn(async () => ({ document: doc("A", "B", "C"), updatedAt: "r1" }));
    const { session, rebase } = setup({ save, fetchLatest });
    session.edit(doc("A", "B"));
    await session.flush();
    expect(session.getSnapshot().status).toBe("failed");
    session.edit(doc("A", "B", "typed"));
    await session.flush();
    const call = rebase.mock.calls.at(-1);
    expect(texts(call?.[1] ?? null)).toEqual(["A", "B"]);
    expect(texts(session.document)).toEqual(["A", "B", "typed", "C"]);
  });

  it("sends `[]` as the unconfirmed save of an empty document", async () => {
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "w" }));
    save.mockRejectedValueOnce(ipcError("storage"));
    save.mockRejectedValueOnce(ipcError("conflict"));
    const { session, rebase } = setup({ save });
    session.edit(null);
    await session.flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(rebase.mock.calls[0]?.[1]).toEqual([]);
  });

  it("with several unconfirmed saves, picks the one the stored document starts with", async () => {
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "w" }));
    save.mockRejectedValueOnce(ipcError("storage")); // [A, B] — it landed
    save.mockRejectedValueOnce(ipcError("storage")); // [A, B, x] — it could not (stale)
    save.mockRejectedValueOnce(ipcError("conflict"));
    const fetchLatest = vi.fn(async () => ({ document: doc("A", "B", "C"), updatedAt: "r1" }));
    const { session } = setup({ save, fetchLatest });
    session.edit(doc("A", "B"));
    await session.flush();
    session.edit(doc("A", "B", "x"));
    await tick();
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(4);
    expect(texts(session.document)).toEqual(["A", "B", "x", "C"]);
  });

  it("retries of one document keep one unconfirmed candidate", async () => {
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "w" }));
    save.mockRejectedValueOnce(ipcError("storage"));
    save.mockRejectedValueOnce(ipcError("storage"));
    save.mockRejectedValueOnce(ipcError("storage"));
    save.mockRejectedValueOnce(ipcError("conflict"));
    const fetchLatest = vi.fn(async () => ({ document: doc("A", "B"), updatedAt: "r1" }));
    const { session, rebase } = setup({ save, fetchLatest });
    session.edit(doc("A", "B"));
    await session.flush();
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000);
    expect(save).toHaveBeenCalledTimes(4);
    // One candidate: passed as is, no probe per retry.
    expect(rebase).toHaveBeenCalledTimes(1);
    expect(texts(rebase.mock.calls[0]?.[1] ?? null)).toEqual(["A", "B"]);
  });

  it("with several unconfirmed saves and none matching, passes the newest (rule 4 then reloads, never duplicates)", async () => {
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "w" }));
    save.mockRejectedValueOnce(ipcError("storage"));
    save.mockRejectedValueOnce(ipcError("storage"));
    save.mockRejectedValueOnce(ipcError("conflict"));
    const fetchLatest = vi.fn(async () => ({ document: doc("Z"), updatedAt: "r1" }));
    const { session, rebase } = setup({ save, fetchLatest });
    session.edit(doc("A", "B"));
    await session.flush();
    session.edit(doc("A", "B", "x"));
    await tick();
    await vi.advanceTimersByTimeAsync(2000);
    expect(texts(rebase.mock.calls.at(-1)?.[1] ?? null)).toEqual(["A", "B", "x"]);
    expect(session.getSnapshot().notice).toEqual({ kind: "reloaded" });
  });

  it("with several unconfirmed saves, one landed then was edited remotely: reload, not local + [B, C']", async () => {
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "w" }));
    save.mockRejectedValueOnce(ipcError("storage")); // [A, B, C] — it landed
    save.mockRejectedValueOnce(ipcError("storage")); // [A, B, C, x] — it could not (stale)
    save.mockRejectedValueOnce(ipcError("conflict"));
    // A remote edit made C into C'.
    const fetchLatest = vi.fn(async () => ({ document: doc("A", "B", "C'"), updatedAt: "r1" }));
    const { session } = setup({ save, fetchLatest });
    session.edit(doc("A", "B", "C"));
    await session.flush();
    session.edit(doc("A", "B", "C", "x"));
    await tick();
    await vi.advanceTimersByTimeAsync(2000);
    expect(session.getSnapshot().notice).toEqual({ kind: "reloaded" });
    expect(texts(session.document)).toEqual(["A", "B", "C'"]);
  });

  it("fetchLatest busy → offline, the save is retried and meets the conflict again", async () => {
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "w" }));
    save.mockRejectedValueOnce(ipcError("conflict"));
    save.mockRejectedValueOnce(ipcError("conflict"));
    const fetchLatest = vi.fn(async () => ({ document: doc("A", "C"), updatedAt: "r1" }));
    fetchLatest.mockRejectedValueOnce(ipcError("storage"));
    const { session } = setup({ save, fetchLatest });
    session.edit(doc("A", "B"));
    await session.flush();
    expect(session.getSnapshot().status).toBe("offline");
    await vi.advanceTimersByTimeAsync(1000);
    expect(save.mock.calls.map((c) => c[1])).toEqual(["v0", "v0", "r1"]);
    expect(texts(session.document)).toEqual(["A", "B", "C"]);
  });

  it("a rebase error → failed, the document kept", async () => {
    const save = conflictOnce();
    const rebase = vi.fn(async () => ({
      status: "error" as const,
      error: { kind: "validation" as const, field: "rich_text", key: "rich_text.invalid" },
    }));
    const { session } = setup({ save, rebase });
    session.edit(doc("mine"));
    await session.flush();
    expect(session.getSnapshot().status).toBe("failed");
    expect(texts(session.document)).toEqual(["mine"]);
  });
});

describe("not found", () => {
  it("on save → read-only, deleted notice, no further saves", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("not_found");
    });
    const { session } = setup({ save });
    session.edit(doc("mine"));
    await session.flush();
    const snap = session.getSnapshot();
    expect(snap.readOnly).toBe(true);
    expect(snap.notice).toEqual({ kind: "deleted" });
    expect(snap.status).toBe("idle");
    session.edit(doc("more"));
    await session.flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => {}) } });
    await expect(session.copyLocalVersion()).resolves.toBe(true);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("mine");
    vi.unstubAllGlobals();
  });

  it("on fetchLatest → deleted, which wins over a reloaded notice", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("conflict");
    });
    const fetchLatest = vi.fn(async () => ({ document: doc("X"), updatedAt: "r1" }));
    const { session } = setup({ save, fetchLatest });
    session.edit(doc("mine"));
    await session.flush();
    expect(session.getSnapshot().notice).toEqual({ kind: "reloaded" });
    fetchLatest.mockRejectedValueOnce(ipcError("not_found"));
    session.edit(doc("X", "more"));
    await session.flush();
    expect(session.getSnapshot().notice).toEqual({ kind: "deleted" });
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => {}) } });
    await session.copyLocalVersion();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`X\nmore${VERSION_SEPARATOR}mine`);
    vi.unstubAllGlobals();
  });

  it("a rebased notice does not replace a reloaded one", async () => {
    const save = vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "w" }));
    save.mockRejectedValueOnce(ipcError("conflict"));
    save.mockRejectedValueOnce(ipcError("conflict"));
    const fetchLatest = vi.fn(async () => ({ document: doc("X"), updatedAt: "r1" }));
    fetchLatest.mockResolvedValueOnce({ document: doc("X"), updatedAt: "r1" });
    fetchLatest.mockResolvedValueOnce({ document: doc("X", "Claude"), updatedAt: "r2" });
    const { session } = setup({ save, fetchLatest });
    session.edit(doc("mine"));
    await session.flush();
    session.edit(doc("X", "more"));
    await session.flush();
    expect(texts(session.document)).toEqual(["X", "more", "Claude"]);
    expect(session.getSnapshot().notice).toEqual({ kind: "reloaded" });
  });
});

describe("subscription", () => {
  it("notifies on changes and stops after unsubscribe", async () => {
    const { session } = setup();
    const listener = vi.fn();
    const off = session.subscribe(listener);
    // Typing is not a render: the editor already shows it.
    session.edit(doc("B"));
    expect(listener).not.toHaveBeenCalled();
    void session.flush();
    expect(listener).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    off();
    session.edit(doc("C"));
    listener.mockClear();
    await session.flush();
    expect(listener).not.toHaveBeenCalled();
  });
});
