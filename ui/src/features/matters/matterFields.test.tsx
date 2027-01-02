import type { QueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushAll, installFlushListeners, resetRegistry } from "@/components/editor/autosave/registry";
import { AutosaveSession } from "@/components/editor/autosave/session";
import { DEBOUNCE_MS } from "@/components/ui-kit/form/saveTiming";
import { t } from "@/i18n";
import { modelMarkdown, modelRebase, p, sameContent } from "@/test/autosave";
import { wrapperOf } from "@/test/contacts";
import { FakeMatters, matter } from "@/test/matters";
import { teardownTauriMocks, unmount } from "@/test/tauri";
import { resetFieldAutosaves } from "../contacts/autosave/fieldAutosave";
import { useFieldAutosave } from "../contacts/autosave/useFieldAutosave";
import type { Matter } from "../contacts/keys";
import { richTextAdapter } from "../contacts/richText";
import { type MatterField, matterFields, saveMatterFields } from "./matterFields";
import { useMatter } from "./queries";
import { matterRef } from "./writes";

let server: FakeMatters;
let client: QueryClient;

beforeEach(() => {
  server = new FakeMatters();
  server.add(matter());
  client = server.client();
  vi.useFakeTimers();
});
afterEach(async () => {
  unmount();
  resetFieldAutosaves();
  resetRegistry();
  await teardownTauriMocks();
});

const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const stored = () => server.matters.get("m1") as Matter;
const patches = () => server.of("matter_update").map((args) => args.patch);

function renderFields() {
  const view = renderHook(
    () =>
      useFieldAutosave({
        key: "matter:m1",
        record: useMatter("m1").data as Matter,
        fields: matterFields,
        save: saveMatterFields(client, "m1"),
      }),
    { wrapper: wrapperOf(client) },
  );
  const read = (field: MatterField) => view.result.current.field(field);
  return {
    read,
    unmount: view.unmount,
    type: (field: MatterField, text: string) => act(() => read(field).onChange(text)),
    blur: (field: MatterField) => act(() => read(field).onBlur()),
    commit: (field: MatterField) => act(() => read(field).commit()),
  };
}

const summarySession = () => {
  const adapter = richTextAdapter(client, matterRef("m1"));
  return new AutosaveSession(adapter.recordKey, null, stored().updated_at, {
    save: adapter.save,
    fetchLatest: adapter.fetchLatest,
    // The core also rebases, appending nothing, when only another field moved; the shared model does not.
    rebase: async (base, unconfirmed, local, latest) =>
      sameContent(base, latest) && !sameContent(local, latest)
        ? { status: "ok", data: { kind: "rebased", document: local ?? [], appended: 0 } }
        : modelRebase(base, unconfirmed, local, latest),
    toMarkdown: modelMarkdown,
    debounceMs: 0,
  });
};

describe("the header fields", () => {
  it("saves each field as the server names it", async () => {
    const fields = renderFields();
    fields.type("title", " Divorce Petit ");
    fields.blur("title");
    fields.type("status_id", "closed");
    fields.commit("status_id");
    fields.type("practice_area_id", "FAM");
    fields.commit("practice_area_id");
    fields.type("opened_date", "04/09/2026");
    fields.blur("opened_date");
    await settle();
    fields.type("practice_area_id", "");
    fields.commit("practice_area_id");
    await settle();
    expect(patches()).toEqual([
      { title: "Divorce Petit" },
      { status_id: "closed" },
      { practice_area_id: "FAM" },
      { opened_date: "2026-09-04" },
      { practice_area_id: "" },
    ]);
    // Each was sent with the version of the one before: none was stale.
    expect(server.of("matter_get")).toHaveLength(0);
    expect(fields.read("opened_date").value).toBe("04/09/2026");
  });

  it("does not save the title while it is typed, nor an empty one", async () => {
    const fields = renderFields();
    fields.type("title", "");
    await settle(DEBOUNCE_MS * 2);
    expect(fields.read("title").error).toBeUndefined();
    fields.blur("title");
    await settle();
    expect(fields.read("title").error).toBe(t("validation.matter.title_required"));
    fields.type("title", "Div");
    await settle(DEBOUNCE_MS * 2);
    expect(patches()).toEqual([]);
  });

  it.each(["", "31/02/2026"])("refuses « %s » as an opening date", async (text) => {
    const fields = renderFields();
    fields.type("opened_date", text);
    fields.blur("opened_date");
    await settle();
    expect(fields.read("opened_date").error).toBe(t("validation.matter.opened_date_invalid"));
    expect(patches()).toEqual([]);
  });

  it.each<[string, (unmount: () => void) => unknown]>([
    ["leaving the page", (unmount) => unmount()],
    ["closing the window", () => window.dispatchEvent(new Event("pagehide"))],
    ["quitting", () => flushAll()],
  ])("saves a title still being typed on %s", async (_, leave) => {
    const uninstall = installFlushListeners();
    const fields = renderFields();
    fields.type("title", "Divorce Petit");
    await settle(DEBOUNCE_MS * 2);
    expect(patches()).toEqual([]);
    await act(async () => void leave(fields.unmount));
    await settle();
    expect(stored().title).toBe("Divorce Petit");
    uninstall();
  });

  it("sends a stale field again when another one changed, and never over its own", async () => {
    const fields = renderFields();
    server.change("m1", { opened_date: "2026-11-11" });
    fields.type("title", "Divorce Petit");
    fields.blur("title");
    await settle();
    expect(stored()).toMatchObject({ title: "Divorce Petit", opened_date: "2026-11-11" });

    server.change("m1", { title: "Ailleurs" });
    fields.type("title", "Ici");
    fields.blur("title");
    await settle();
    expect(stored().title).toBe("Ailleurs");
    expect(fields.read("title")).toMatchObject({ note: "conflict", value: "Ici" });
  });

  it("says that a chosen area has been deleted", async () => {
    const fields = renderFields();
    server.fail("matter_update", { kind: "not_found" });
    fields.type("practice_area_id", "gone");
    fields.commit("practice_area_id");
    await settle();
    expect(fields.read("practice_area_id").error).toBe(t("validation.reference_missing"));
  });
});

describe("the summary and the fields of one matter", () => {
  it("are saved together without a conflict", async () => {
    const fields = renderFields();
    const summary = summarySession();
    const release = server.hold("matter_update");
    summary.edit([p("Audience le 12")]);
    await settle(1);
    fields.type("title", "Divorce Petit");
    fields.blur("title");
    await settle();
    // One writer: the title waits for the summary.
    expect(server.of("matter_update")).toHaveLength(1);
    release();
    await settle();
    expect(stored().title).toBe("Divorce Petit");
    expect(stored().summary).toHaveLength(1);
    expect(fields.read("title").note).toBeNull();
    expect(summary.getSnapshot()).toMatchObject({ status: "saved", notice: null });
    expect(server.of("matter_update")).toHaveLength(2);
  });

  it("the title first: the summary takes the new version silently", async () => {
    const fields = renderFields();
    const summary = summarySession();
    fields.type("title", "Divorce Petit");
    fields.blur("title");
    await settle();
    summary.edit([p("Audience le 12")]);
    await settle(1);
    expect(summary.getSnapshot()).toMatchObject({ status: "saved", notice: null });
    expect(stored()).toMatchObject({ title: "Divorce Petit", summary: [expect.anything()] });
    summary.edit([]);
    await settle(1);
    expect(stored().summary).toBeNull();
  });
});
