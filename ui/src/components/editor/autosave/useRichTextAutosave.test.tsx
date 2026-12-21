import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { doc, ipcError, modelMarkdown, modelRebase, texts } from "@/test/autosave";
import type { RichTextEditorHandle } from "../RichTextEditor";
import { resetRegistry, sessionCount } from "./registry";
import type { Doc, SaveResult } from "./session";
import { type AutosaveOptions, useRichTextAutosave } from "./useRichTextAutosave";

const okSave = () => vi.fn(async (_d: Doc, _e: string): Promise<SaveResult> => ({ updatedAt: "v1" }));

function props(overrides: Partial<AutosaveOptions> = {}): AutosaveOptions {
  return {
    recordKey: "note:1",
    value: doc("A"),
    baseUpdatedAt: "v0",
    save: okSave(),
    fetchLatest: async () => ({ document: doc("A"), updatedAt: "v0" }),
    rebase: modelRebase as NonNullable<AutosaveOptions["rebase"]>,
    toMarkdown: modelMarkdown as NonNullable<AutosaveOptions["toMarkdown"]>,
    ...overrides,
  };
}

const flushPromises = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers();
  resetRegistry();
});
afterEach(() => vi.useRealTimers());

describe("useRichTextAutosave", () => {
  it("gives the editor its value and saves debounced", async () => {
    const save = okSave();
    const { result } = renderHook((p: AutosaveOptions) => useRichTextAutosave(p), { initialProps: props({ save }) });
    expect(texts(result.current.editorProps.value)).toEqual(["A"]);
    expect(result.current.editorProps.readOnly).toBe(false);
    expect(result.current.status).toBe("idle");
    const first = result.current.editorProps.value;
    act(() => result.current.editorProps.onChange(doc("A", "B")));
    // The editor shows its own typing: `value` is not echoed back (no render per keystroke).
    expect(result.current.editorProps.value).toBe(first);
    await act(() => vi.advanceTimersByTimeAsync(799));
    expect(save).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(save).toHaveBeenCalledWith(expect.anything(), "v0");
    expect(result.current.status).toBe("saved");
  });

  it("clamps the debounce to 1 s", async () => {
    const save = okSave();
    const { result } = renderHook(() => useRichTextAutosave(props({ save, debounceMs: 5000 })));
    act(() => result.current.editorProps.onChange(doc("B")));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("flushes on blur and through flush()", async () => {
    const save = okSave();
    const { result } = renderHook(() => useRichTextAutosave(props({ save })));
    act(() => result.current.editorProps.onChange(doc("B")));
    act(() => result.current.editorProps.onBlur());
    expect(save).toHaveBeenCalledTimes(1);
    await flushPromises();
    act(() => result.current.editorProps.onChange(doc("C")));
    await act(() => result.current.flush());
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("flushes on unmount", async () => {
    const save = okSave();
    const { result, unmount } = renderHook(() => useRichTextAutosave(props({ save })));
    act(() => result.current.editorProps.onChange(doc("B")));
    unmount();
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(sessionCount()).toBe(0);
  });

  it("a record change flushes the previous record with its own save, then starts from the new snapshot", async () => {
    const saveOne = okSave();
    const saveTwo = okSave();
    const { result, rerender } = renderHook((p: AutosaveOptions) => useRichTextAutosave(p), {
      initialProps: props({ save: saveOne }),
    });
    act(() => result.current.editorProps.onChange(doc("A", "typed")));
    rerender(props({ recordKey: "note:2", value: doc("Other"), baseUpdatedAt: "x0", save: saveTwo }));
    expect(saveOne).toHaveBeenCalledTimes(1);
    expect(texts(saveOne.mock.calls[0]?.[0] ?? null)).toEqual(["A", "typed"]);
    expect(saveTwo).not.toHaveBeenCalled();
    expect(texts(result.current.editorProps.value)).toEqual(["Other"]);
    act(() => result.current.editorProps.onChange(doc("Other", "more")));
    await act(() => result.current.flush());
    expect(saveTwo).toHaveBeenCalledWith(expect.anything(), "x0");
  });

  it("uses the latest closures of the same record", async () => {
    const first = okSave();
    const second = okSave();
    const { result, rerender } = renderHook((p: AutosaveOptions) => useRichTextAutosave(p), {
      initialProps: props({ save: first }),
    });
    rerender(props({ save: second, value: doc("ignored") }));
    expect(texts(result.current.editorProps.value)).toEqual(["A"]);
    act(() => result.current.editorProps.onChange(doc("B")));
    await act(() => result.current.flush());
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("deleted: read-only, notice; copy and dismiss (focus back to the editor)", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("not_found");
    });
    const { result } = renderHook(() => useRichTextAutosave(props({ save })));
    const handle: RichTextEditorHandle = {
      focus: vi.fn(),
      whenSettled: async () => {},
      appendBlocks: vi.fn(),
      announce: vi.fn(),
    };
    act(() => result.current.editorProps.ref(handle));
    act(() => result.current.editorProps.onChange(doc("mine")));
    await act(() => result.current.flush());
    expect(result.current.editorProps.readOnly).toBe(true);
    expect(result.current.notice).toEqual({ kind: "deleted" });
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => {}) } });
    await expect(act(() => result.current.copyLocalVersion())).resolves.toBe(true);
    vi.unstubAllGlobals();
    act(() => result.current.dismissNotice());
    expect(result.current.notice).toBeNull();
    expect(handle.focus).toHaveBeenCalled();
  });

  it("a notice that arrived after unmount is shown at the next mount of the record", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("conflict");
    });
    const fetchLatest = async () => ({ document: doc("X"), updatedAt: "r1" });
    const first = renderHook(() => useRichTextAutosave(props({ save, fetchLatest })));
    act(() => first.result.current.editorProps.onChange(doc("mine")));
    first.unmount();
    await vi.advanceTimersByTimeAsync(0);
    const second = renderHook(() => useRichTextAutosave(props({ save, fetchLatest, value: doc("stale") })));
    expect(second.result.current.notice).toEqual({ kind: "reloaded" });
    expect(texts(second.result.current.editorProps.value)).toEqual(["X"]);
  });

  it("defaults to the rich-text bindings", async () => {
    const save = vi.fn(async (): Promise<SaveResult> => {
      throw ipcError("conflict");
    });
    const { result } = renderHook(() =>
      useRichTextAutosave({
        recordKey: "note:9",
        value: doc("A"),
        baseUpdatedAt: "v0",
        save,
        fetchLatest: async () => ({ document: doc("X"), updatedAt: "r1" }),
      }),
    );
    act(() => result.current.editorProps.onChange(doc("B")));
    // No Tauri runtime here: the default binding fails, which is a resolution failure (failed), never a crash.
    await act(() => result.current.flush());
    expect(result.current.status).toBe("failed");
  });
});
