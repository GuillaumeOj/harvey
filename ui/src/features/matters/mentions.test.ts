import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeMatters, matter } from "@/test/matters";
import { teardownTauriMocks } from "@/test/tauri";
import { mentionLabel } from "./mentions";

let server: FakeMatters;

beforeEach(() => {
  server = new FakeMatters();
  server.add(
    matter({ id: "old", reference: "2025-0009", archived_at: "2026-01-01T09:00:00.000Z" }),
    matter(),
    matter({ id: "other", title: "Succession Petit" }),
  );
});
afterEach(teardownTauriMocks);

describe("the matter mention source", () => {
  it("is registered by the feature, live matters first", async () => {
    vi.resetModules();
    const { defaultMentionProvider: provider } = await import("@/components/editor/mentions/provider");
    await import(".");
    expect(provider.types).toEqual(["matter"]);
    const options = { limit: 5, signal: new AbortController().signal };
    const live = { entity: "matter", id: "m1", label: "2026-0001 · Divorce Martin", subtitle: "Camille Martin" };
    expect(await provider.search("divorce", ["matter"], { ...options, includeArchived: false })).toEqual([
      { ...live, archived: false },
    ]);
    expect(server.of("matter_list")[0]?.filter).toMatchObject({ sort: "opened_date", direction: "desc", limit: 5 });
    const all = await provider.search("divorce", ["matter"], { ...options, includeArchived: true });
    expect(all.map(({ id, archived }) => [id, archived])).toEqual([
      ["m1", false],
      ["old", true],
    ]);
  });
});

describe("the matters offered within the limit", () => {
  it("are the latest opened, whatever their references compare to as text", async () => {
    // As text, « 2026-10000 » comes before « 2026-9998 » and « 2026-9999 ».
    server.add(
      matter({ id: "a", title: "Bail", reference: "2026-9998", opened_date: "2026-10-01" }),
      matter({ id: "b", title: "Bail", reference: "2026-9999", opened_date: "2026-11-01" }),
      matter({ id: "newest", title: "Bail", reference: "2026-10000", opened_date: "2026-12-01" }),
    );
    const { matterMentionSource } = await import("./mentions");
    const options = { limit: 2, includeArchived: false, signal: new AbortController().signal };
    const found = await matterMentionSource.search("bail", options);
    expect(found.map(({ id }) => id)).toEqual(["newest", "b"]);
  });
});

describe("the label", () => {
  const reference = "2026-0001";
  const title = (length: number) => "é".repeat(length - `${reference} · `.length);

  it("stays whole up to 200 characters", () => {
    const label = mentionLabel({ reference, title: title(200) });
    expect(label).toHaveLength(200);
    expect(label).not.toContain("…");
  });

  it("is cut at 200 characters, as the server counts them", () => {
    const label = mentionLabel({ reference, title: title(201) });
    expect(label).toHaveLength(200);
    expect(label.endsWith("é…")).toBe(true);
    // One character each, two units in JavaScript.
    const emoji = mentionLabel({ reference, title: "📁".repeat(300) });
    expect([...emoji]).toHaveLength(200);
    expect(emoji.endsWith("📁…")).toBe(true);
  });
});
