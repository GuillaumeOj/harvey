import { describe, expect, it } from "vitest";
import type { AppError, RestorePreview_Serialize as RestorePreview } from "@/bindings";
import {
  type Chosen,
  CLOSED,
  READ_MS,
  type RestoreEvent,
  type RestoreState,
  restoreReducer,
  visibleStep,
} from "./machine";

const CHOSEN: Chosen = { source: { kind: "listed", id: "a" }, label: "30/12/2026 à 18:40" };
const PREVIEW: RestorePreview = {
  prepared_id: "p1",
  expires_at: "2026-12-31T09:00:00Z",
  created_at: "2026-12-30T17:40:00Z",
  app_version: "1.2.0",
  schema_version: 9,
  will_migrate: false,
  record_counts: [],
  warnings: [],
};
const WRONG: AppError = { kind: "validation", field: "backup", key: "backup.wrong_key_or_damaged" };
const REFUSED: AppError = { kind: "permission_denied", resource: "backup_key" };
const STORAGE: AppError = { kind: "storage" };

const run = (events: RestoreEvent[], from: RestoreState = CLOSED) => events.reduce(restoreReducer, from);
const open: RestoreEvent = { type: "open" };
const prepare = (id: number, afterKey = false): RestoreEvent => ({ type: "prepare", id, chosen: CHOSEN, afterKey });
const failed = (id: number, error: AppError | null): RestoreEvent => ({ type: "prepare_failed", id, error });
const prepared = (id: number): RestoreEvent => ({ type: "prepared", id, preview: PREVIEW });

const goOn: RestoreEvent = { type: "continue", at: 1000 };
const commit = (id: number, at = 1000 + READ_MS): RestoreEvent => ({ type: "commit", id, at });

/** One state of each kind. */
const STATES = {
  closed: CLOSED,
  choose: run([open]),
  picking: run([open, { type: "pick", id: 1 }]),
  prepare: run([open, prepare(1)]),
  key: run([open, prepare(1), failed(1, WRONG)]),
  importing: run([open, prepare(1), failed(1, WRONG), { type: "import", id: 2 }]),
  preview: run([open, prepare(1), prepared(1)]),
  confirm: run([open, prepare(1), prepared(1), goOn]),
  restoring: run([open, prepare(1), prepared(1), goOn, commit(3)]),
  done: run([open, prepare(1), prepared(1), goOn, commit(3), { type: "committed", id: 3 }]),
  restart: run([
    open,
    prepare(1),
    prepared(1),
    goOn,
    commit(3),
    { type: "restart_required" },
    { type: "committed", id: 3 },
  ]),
  prepareError: run([open, prepare(1), failed(1, STORAGE)]),
  importError: run([
    open,
    prepare(1),
    failed(1, REFUSED),
    { type: "import", id: 2 },
    { type: "import_failed", id: 2, error: STORAGE },
  ]),
  commitError: run([open, prepare(1), prepared(1), goOn, commit(3), { type: "commit_failed", id: 3, error: STORAGE }]),
} satisfies Record<string, RestoreState>;
type Name = keyof typeof STATES;
const NAMES = Object.keys(STATES) as Name[];
const except = (...names: Name[]) => NAMES.filter((name) => !names.includes(name));

describe("the way through", () => {
  it("goes from the list to the end", () => {
    expect(NAMES.map((name) => STATES[name].name)).toEqual([
      "closed",
      "choose",
      "choose",
      "prepare",
      "key",
      "key",
      "preview",
      "confirm",
      "restoring",
      "done",
      "restart",
      "error",
      "error",
      "error",
    ]);
  });

  it("starts from a backup without the list, and goes back from the confirmation", () => {
    expect(run([prepare(1), prepared(1), goOn, { type: "back" }])).toEqual(STATES.preview);
  });
});

describe("events that do not fit change nothing", () => {
  const cases: [string, RestoreEvent, Name[]][] = [
    ["open", open, except("closed")],
    ["a late panel", { type: "pick_ended", id: 99, error: null }, NAMES],
    ["a late progress", { type: "progress", id: 99, phase: "check", pct: 5 }, NAMES],
    ["a late « lasted »", { type: "prepare_shown", id: 99 }, NAMES],
    ["a late preview", prepared(99), NAMES],
    ["a late refusal", failed(99, WRONG), NAMES],
    ["the answer of a prepare that was given up", prepared(1), except("prepare")],
    ["a late import", { type: "import_failed", id: 99, error: STORAGE }, NAMES],
    ["a late commit", { type: "committed", id: 99 }, NAMES],
    ["a late failed commit", { type: "commit_failed", id: 99, error: STORAGE }, NAMES],
    ["continue", goOn, except("preview")],
    ["back", { type: "back" }, except("confirm")],
    ["commit", commit(9), except("confirm", "commitError")],
    ["ask for the key", { type: "ask_key" }, except("importError")],
    ["a commit asked for as the confirmation appears", commit(9, 1000 + READ_MS - 1), except("commitError")],
    ["the maintenance of an earlier commit", { type: "locked", id: 99 }, NAMES],
    ["the maintenance", { type: "locked", id: 3 }, except("restoring")],
    ["the restart", { type: "restart_required" }, except("restoring", "done", "commitError")],
    ["another backup", { type: "other" }, ["closed", "restoring", "done", "restart"]],
    ["a prepare", prepare(9), ["restoring", "done", "restart"]],
    ["close", { type: "close" }, ["restoring"]],
    ["an edited key without an error", { type: "key_edited" }, NAMES],
  ];
  it.each(cases)("%s", (_, event, names) => {
    for (const name of names) expect(restoreReducer(STATES[name], event), name).toBe(STATES[name]);
  });
});

describe("leaving", () => {
  it.each(except("closed", "restoring"))("%s can be closed", (name) => {
    expect(restoreReducer(STATES[name], { type: "close" })).toEqual(CLOSED);
  });

  it.each(["key", "preview", "confirm", "prepare", "prepareError", "importError", "commitError"] as const)(
    "%s goes back to the list",
    (name) => expect(restoreReducer(STATES[name], { type: "other" })).toEqual(STATES.choose),
  );
});

describe("the panel", () => {
  it("leaves the list as it was when it is closed, and says why it could not open", () => {
    expect(run([{ type: "pick_ended", id: 1, error: null }], STATES.picking)).toEqual(STATES.choose);
    expect(run([{ type: "pick_ended", id: 1, error: STORAGE }], STATES.picking)).toMatchObject({
      name: "choose",
      picking: null,
      error: STORAGE,
    });
  });
});

describe("the prepare", () => {
  it("keeps the step before it on screen until it has lasted", () => {
    expect(visibleStep(CLOSED)).toBeNull();
    expect(visibleStep(STATES.prepare)).toEqual(STATES.choose);
    expect(visibleStep(run([prepare(1)]))).toBeNull();
    const shown = run([{ type: "prepare_shown", id: 1 }], STATES.prepare);
    expect(visibleStep(shown)).toBe(shown);
    expect(visibleStep(STATES.preview)).toBe(STATES.preview);
    expect(visibleStep(run([prepare(5)], STATES.prepareError))).toBe(STATES.prepareError);
    expect(visibleStep(run([prepare(5), prepare(6)], STATES.key))).toBe(STATES.key);
  });

  it("never goes back, within a phase or between two", () => {
    const at = (phase: "download" | "decrypt" | "check" | "migrate", pct: number | null): RestoreEvent => ({
      type: "progress",
      id: 1,
      phase,
      pct,
    });
    const seen = (...events: RestoreEvent[]) => run(events, STATES.prepare);
    expect(seen(at("download", null))).toMatchObject({ phase: "download", pct: null });
    expect(seen(at("download", null), at("download", 0))).toMatchObject({ pct: 0 });
    expect(seen(at("download", 40), at("download", 12))).toMatchObject({ pct: 40 });
    expect(seen(at("download", 40), at("download", null))).toMatchObject({ pct: 40 });
    expect(seen(at("download", 40), at("decrypt", 3))).toMatchObject({ phase: "decrypt", pct: 3 });
    expect(seen(at("check", null), at("decrypt", 90))).toMatchObject({ phase: "check", pct: null });
    expect(seen(at("check", null), at("migrate", null))).toMatchObject({ phase: "migrate" });
  });

  it("is silent when it was cancelled", () => {
    expect(run([failed(1, { kind: "conflict", key: "backup.restore_cancelled" })], STATES.prepare)).toEqual(CLOSED);
  });

  it.each([
    [{ kind: "not_found" }],
    [{ kind: "schema_mismatch" }],
    [{ kind: "validation", field: "backup", key: "backup.damaged" }],
    [{ kind: "conflict", key: "backup.restore_in_progress" }],
    [{ kind: "maintenance" }],
    [null],
  ] as [AppError | null][])("ends on an error screen: %j", (error) => {
    expect(run([failed(1, error)], STATES.prepare)).toMatchObject({ name: "error", id: 1, call: "prepare", error });
  });
});

describe("the recovery key", () => {
  it("is asked for with its reason", () => {
    expect(run([failed(1, WRONG)], STATES.prepare)).toMatchObject({ name: "key", reason: "other_mac", error: null });
    expect(run([failed(1, REFUSED)], STATES.prepare)).toMatchObject({ name: "key", reason: "missing", error: null });
  });

  it("says that it is empty or invalid, until it is edited", () => {
    const empty = run([{ type: "key_missing", id: 4 }], STATES.key);
    expect(empty).toMatchObject({ error: { kind: "required", id: 4 } });
    expect(run([{ type: "key_edited" }], empty)).toEqual(STATES.key);
    const error: AppError = { kind: "validation", field: "recovery_key", key: "backup.recovery_key_invalid" };
    expect(run([{ type: "import_failed", id: 2, error }], STATES.importing)).toMatchObject({
      name: "key",
      importing: null,
      error: { kind: "invalid", id: 2 },
    });
  });

  it("was accepted: a wrong one is asked for again, a refusal is the Keychain's", () => {
    const again = run([prepare(5, true)], STATES.importing);
    expect(run([failed(5, WRONG)], again)).toMatchObject({ name: "key", error: { kind: "wrong", id: 5 } });
    expect(run([failed(5, REFUSED)], again)).toMatchObject({ name: "error", call: "prepare", afterKey: true });
  });

  it("could not be stored: the error leads back to the empty field, with the same reason", () => {
    expect(STATES.importError).toMatchObject({ name: "error", call: "import", error: STORAGE });
    expect(run([{ type: "ask_key" }], STATES.importError)).toMatchObject({
      name: "key",
      reason: "missing",
      error: null,
    });
  });
});

describe("the restore", () => {
  it("says once that the maintenance began", () => {
    expect(STATES.restoring).toMatchObject({ locked: false });
    expect(run([{ type: "locked", id: 3 }], STATES.restoring)).toMatchObject({ name: "restoring", locked: true });
  });

  it("that failed is tried again on the same prepared copy", () => {
    expect(STATES.commitError).toMatchObject({ name: "error", call: "commit", preview: PREVIEW });
    const again = run([commit(7)], STATES.commitError);
    expect(again).toEqual({ ...STATES.restoring, id: 7 });
    expect(run([{ type: "committed", id: 3 }], again)).toBe(again);
    expect(run([{ type: "committed", id: 7 }], again)).toEqual(STATES.done);
  });

  it("needs a restart: before or after the answer, with what became of the data", () => {
    const restart: RestoreEvent = { type: "restart_required" };
    const ended = (succeeded: boolean) => ({ name: "restart", preview: PREVIEW, succeeded });
    const waiting = run([restart], STATES.restoring);
    expect(waiting.name).toBe("restoring");
    expect(run([{ type: "committed", id: 3 }], waiting)).toEqual(ended(true));
    expect(run([{ type: "commit_failed", id: 3, error: STORAGE }], waiting)).toEqual(ended(false));
    expect(run([restart], STATES.done)).toEqual(ended(true));
    expect(run([restart], STATES.commitError)).toEqual(ended(false));
  });
});
