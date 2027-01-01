import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IpcError } from "@/lib/ipc";
import { getToasts, pauseToasts, resetToasts, resumeToasts, runAction, subscribe, toast, toastUndo } from "./store";

beforeEach(() => {
  vi.useFakeTimers();
  resetToasts();
});
afterEach(() => vi.useRealTimers());

const messages = () => getToasts().map((item) => item.message);

describe("toast store", () => {
  it("lists newest first with the durations of the brief", () => {
    toast.success("a");
    toast.error("b");
    toast.info("c");
    expect(messages()).toEqual(["c", "b", "a"]);
    expect(getToasts().map((i) => [i.kind, i.durationMs])).toEqual([
      ["info", 4000],
      ["error", 8000],
      ["success", 4000],
    ]);
  });

  it("collapses identical plain messages within 1 s, not after, and not across kinds", () => {
    const first = toast.success("Enregistré");
    expect(toast.success("Enregistré")).toBe(first);
    expect(getToasts()).toHaveLength(1);
    toast.info("Enregistré");
    expect(getToasts()).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    toast.success("Enregistré");
    expect(getToasts()).toHaveLength(3);
  });

  it("never collapses nor evicts a toast with an action, which runs once and closes it", async () => {
    const run = vi.fn();
    const action = { label: "Ouvrir la fiche", name: "Ouvrir la fiche de Camille", run };
    const a = toast.success("Prospect converti en client", { action });
    const b = toast.success("Prospect converti en client", { action });
    expect(b).not.toBe(a);
    toast.info("i1");
    toast.info("i2");
    expect(getToasts().map((item) => item.message)).toEqual([
      "i2",
      "Prospect converti en client",
      "Prospect converti en client",
    ]);
    // Without an action, the same message is another toast.
    expect(toast.success("Prospect converti en client")).not.toBe(b);
    await runAction(a);
    await runAction(a);
    expect(run).toHaveBeenCalledTimes(1);
    expect(getToasts().some((item) => item.id === a)).toBe(false);
  });

  it("never collapses undo toasts", () => {
    const a = toastUndo({ message: "Client archivé", onUndo: () => undefined });
    const b = toastUndo({ message: "Client archivé", onUndo: () => undefined });
    expect(a).not.toBe(b);
    expect(getToasts()).toHaveLength(2);
    expect(getToasts()[0]?.durationMs).toBe(8000);
  });

  it("keeps three, evicting the oldest non-undo toast first", () => {
    toastUndo({ message: "u1", onUndo: () => undefined });
    toast.success("s1");
    toast.success("s2");
    toast.success("s3");
    expect(messages()).toEqual(["s3", "s2", "u1"]);
  });

  it("when all three are undo toasts, a new toast waits in a queue and shows when one leaves", () => {
    const ids = ["u1", "u2", "u3"].map((m) => toastUndo({ message: m, onUndo: () => undefined }));
    toast.error("boom");
    toastUndo({ message: "u4", onUndo: () => undefined });
    expect(messages()).toEqual(["u3", "u2", "u1"]);
    toast.dismiss(ids[0] as string);
    expect(messages()).toEqual(["boom", "u3", "u2"]);
    toast.dismiss(ids[1] as string);
    expect(messages()).toEqual(["u4", "boom", "u3"]);
  });

  it("starts a queued toast's countdown when it is shown, and drops it if dismissed while waiting", () => {
    const ids = ["u1", "u2", "u3"].map((m) => toastUndo({ message: m, onUndo: () => undefined }));
    const waiting = toast.info("later");
    const gone = toast.info("never");
    toast.dismiss(gone);
    vi.advanceTimersByTime(7999);
    expect(messages()).toEqual(["u3", "u2", "u1"]);
    vi.advanceTimersByTime(1);
    expect(messages()).toEqual(["later"]);
    expect(getToasts()[0]?.id).toBe(waiting);
    vi.advanceTimersByTime(4000);
    expect(getToasts()).toHaveLength(0);
    expect(ids).toHaveLength(3);
  });

  it("collapses an identical plain message that is still queued", () => {
    for (const m of ["u1", "u2", "u3"]) toastUndo({ message: m, onUndo: () => undefined });
    const first = toast.info("x");
    expect(toast.info("x")).toBe(first);
  });

  it("dismiss removes one toast and ignores an unknown id; subscribers are told", () => {
    const listener = vi.fn();
    const off = subscribe(listener);
    const id = toast.info("x");
    toast.dismiss("nope");
    expect(listener).toHaveBeenCalledTimes(1);
    toast.dismiss(id);
    expect(getToasts()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    toast.info("y");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("returns the same snapshot until something changes", () => {
    toast.info("x");
    expect(getToasts()).toBe(getToasts());
  });
});

describe("runAction", () => {
  it("closes the toast, calls onUndo once, then confirms", async () => {
    const onUndo = vi.fn();
    const id = toastUndo({ message: "Client archivé", onUndo, undoneMessage: "Archivage annulé" });
    const first = runAction(id);
    const second = runAction(id);
    await Promise.all([first, second]);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual(["Archivage annulé"]);
  });

  it("uses the generic confirmation without undoneMessage", async () => {
    const id = toastUndo({ message: "m", onUndo: async () => undefined });
    await runAction(id);
    expect(messages()).toEqual(["Action annulée"]);
  });

  it("shows an error toast when onUndo rejects, with the AppError text on the next line", async () => {
    const id = toastUndo({
      message: "m",
      onUndo: () => Promise.reject(new IpcError({ kind: "storage" })),
    });
    await runAction(id);
    expect(messages()).toEqual(["L’annulation a échoué.\nL’enregistrement a échoué. Réessayez."]);
    expect(getToasts()[0]?.kind).toBe("error");
  });

  it("shows only the generic line for any other rejection", async () => {
    const id = toastUndo({ message: "m", onUndo: () => Promise.reject(new Error("secret path")) });
    await runAction(id);
    expect(messages()).toEqual(["L’annulation a échoué."]);
  });

  it("does nothing for an unknown or non-undo toast", async () => {
    const id = toast.info("x");
    await runAction(id);
    await runAction("missing");
    expect(messages()).toEqual(["x"]);
  });
});

describe("countdown", () => {
  it("closes a toast after its duration", () => {
    toast.success("a");
    vi.advanceTimersByTime(3999);
    expect(getToasts()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(getToasts()).toHaveLength(0);
  });

  it("pauses every toast, keeps the time left, and resumes", () => {
    toast.success("a");
    vi.advanceTimersByTime(3000);
    toast.error("b");
    pauseToasts();
    pauseToasts();
    vi.advanceTimersByTime(60_000);
    expect(getToasts()).toHaveLength(2);
    resumeToasts();
    resumeToasts();
    vi.advanceTimersByTime(1000);
    expect(messages()).toEqual(["b"]);
    vi.advanceTimersByTime(7000);
    expect(getToasts()).toHaveLength(0);
  });

  it("a toast raised while paused starts only on resume", () => {
    pauseToasts();
    toast.info("a");
    vi.advanceTimersByTime(10_000);
    expect(getToasts()).toHaveLength(1);
    resumeToasts();
    vi.advanceTimersByTime(4000);
    expect(getToasts()).toHaveLength(0);
  });

  it("an undone toast never fires its timer again", async () => {
    const id = toastUndo({ message: "m", onUndo: () => undefined });
    await runAction(id);
    vi.advanceTimersByTime(10_000);
    expect(messages()).toEqual([]);
  });

  it("clear drops every toast, the waiting ones included", () => {
    for (const message of ["u1", "u2", "u3"]) toastUndo({ message, onUndo: () => undefined });
    toast.info("en attente");
    toast.clear();
    expect(messages()).toEqual([]);
    void runAction("toast-1"); // gone: nothing to run
  });
});
