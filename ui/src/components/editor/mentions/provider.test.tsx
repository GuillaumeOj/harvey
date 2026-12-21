import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MentionProviderScope, useMentionProvider } from "./MentionProviderScope";
import {
  clearMentionSources,
  createFakeMentionProvider,
  defaultMentionProvider,
  type MentionCandidate,
  mentionKey,
  registerMentionSource,
} from "./provider";

const signal = () => new AbortController().signal;
const person = (id: string, label: string, archived = false): MentionCandidate => ({
  entity: "person",
  id,
  label,
  archived,
});

afterEach(() => {
  clearMentionSources();
  clearMocks();
  vi.useRealTimers();
});

describe("mentionKey", () => {
  it("joins entity and id", () => expect(mentionKey({ entity: "matter", id: "x" })).toBe("matter:x"));
});

describe("source registry", () => {
  it("is empty in M1", async () => {
    expect(defaultMentionProvider.types).toEqual([]);
    expect(
      await defaultMentionProvider.search("a", [], { includeArchived: false, limit: 8, signal: signal() }),
    ).toEqual([]);
  });

  it("lists the registered types and searches the right source", async () => {
    const search = vi.fn(async () => [person("1", "Jean")]);
    registerMentionSource({ entity: "person", search });
    registerMentionSource({ entity: "company", search: async () => [] });
    expect(defaultMentionProvider.types).toEqual(["person", "company"]);
    const opts = { includeArchived: true, limit: 8, signal: signal() };
    expect(await defaultMentionProvider.search("je", ["person"], opts)).toEqual([person("1", "Jean")]);
    expect(search).toHaveBeenCalledWith("je", opts);
    expect(await defaultMentionProvider.search("je", ["matter"], opts)).toEqual([]);
  });

  it("refuses a second source for one entity", () => {
    registerMentionSource({ entity: "person", search: async () => [] });
    expect(() => registerMentionSource({ entity: "person", search: async () => [] })).toThrow();
  });
});

describe("default resolve", () => {
  const ids = {
    a: "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b",
    b: "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c",
    c: "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2d",
  };

  it("maps present / deleted / unknown to a label, 'deleted' or no key", async () => {
    mockIPC((cmd, args) => {
      expect(cmd).toBe("mention_resolve");
      expect(args).toEqual({
        targets: [
          { entity: "person", id: ids.a },
          { entity: "company", id: ids.b },
          { entity: "matter", id: ids.c },
        ],
      });
      return [
        { status: "present", label: "Jean Dupont", archived: true },
        { status: "deleted" },
        { status: "unknown" },
      ];
    });
    const out = await defaultMentionProvider.resolve([
      { entity: "person", id: ids.a },
      { entity: "company", id: ids.b },
      { entity: "matter", id: ids.c },
    ]);
    expect([...out]).toEqual([
      [`person:${ids.a}`, { label: "Jean Dupont", archived: true }],
      [`company:${ids.b}`, "deleted"],
    ]);
  });

  it("makes no call for no target", async () => {
    const handler = vi.fn();
    mockIPC(handler);
    expect((await defaultMentionProvider.resolve([])).size).toBe(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects when the command fails", async () => {
    mockIPC(() => {
      throw { kind: "internal" };
    });
    await expect(defaultMentionProvider.resolve([{ entity: "person", id: ids.a }])).rejects.toBeInstanceOf(Error);
  });
});

describe("fake provider", () => {
  const candidates = [
    { ...person("1", "Élodie Martin"), subtitle: "Cabinet" },
    person("2", "Jean Dupont"),
    person("3", "Jacques Dupont", true),
    { entity: "company" as const, id: "4", label: "Dupont SA", archived: false },
  ];

  it("defaults its types to those of the candidates", () => {
    expect(createFakeMentionProvider({ candidates }).types).toEqual(["person", "company"]);
    expect(createFakeMentionProvider({ candidates, types: ["person"] }).types).toEqual(["person"]);
    expect(createFakeMentionProvider().types).toEqual([]);
  });

  it("filters by label, accent- and case-insensitively, per requested type", async () => {
    const p = createFakeMentionProvider({ candidates });
    const opts = { includeArchived: false, limit: 8, signal: signal() };
    expect((await p.search("ELO", ["person"], opts)).map((c) => c.id)).toEqual(["1"]);
    expect((await p.search("dupont", ["person"], opts)).map((c) => c.id)).toEqual(["2"]);
    expect((await p.search("dupont", ["person", "company"], opts)).map((c) => c.id)).toEqual(["2", "4"]);
  });

  it("puts live candidates before archived ones, then applies the limit", async () => {
    const p = createFakeMentionProvider({ candidates });
    const opts = { includeArchived: true, limit: 2, signal: signal() };
    expect((await p.search("dupont", ["person"], opts)).map((c) => c.id)).toEqual(["2", "3"]);
    expect((await p.search("dupont", ["person"], { ...opts, limit: 1 })).map((c) => c.id)).toEqual(["2"]);
  });

  it("fails the types asked to, and only those", async () => {
    const p = createFakeMentionProvider({ candidates, failSearch: ["company"] });
    const opts = { includeArchived: false, limit: 8, signal: signal() };
    await expect(p.search("d", ["company"], opts)).rejects.toThrow();
    await expect(p.search("d", ["person"], opts)).resolves.toBeDefined();
  });

  it("resolves from fixtures, and can fail", async () => {
    const p = createFakeMentionProvider({
      resolved: { "person:1": { label: "Élodie", archived: false }, "person:2": "deleted" },
    });
    const out = await p.resolve([
      { entity: "person", id: "1" },
      { entity: "person", id: "2" },
      { entity: "person", id: "3" },
    ]);
    expect([...out.keys()]).toEqual(["person:1", "person:2"]);
    await expect(createFakeMentionProvider({ failResolve: true }).resolve([])).rejects.toThrow();
  });

  it("waits delayMs and honours the abort signal", async () => {
    vi.useFakeTimers();
    const p = createFakeMentionProvider({ candidates, delayMs: 100 });
    const ctl = new AbortController();
    const slow = p.search("jean", ["person"], { includeArchived: false, limit: 8, signal: ctl.signal });
    const settled = vi.fn();
    slow.then(settled, settled);
    await vi.advanceTimersByTimeAsync(99);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();

    const aborted = p.search("jean", ["person"], { includeArchived: false, limit: 8, signal: ctl.signal });
    const outcome = expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    ctl.abort();
    await outcome;
    await expect(
      p.search("jean", ["person"], { includeArchived: false, limit: 8, signal: ctl.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("MentionProviderScope", () => {
  it("falls back to the default provider", () => {
    expect(renderHook(() => useMentionProvider()).result.current).toBe(defaultMentionProvider);
  });
  it("serves the scope's provider", () => {
    const fake = createFakeMentionProvider();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MentionProviderScope provider={fake}>{children}</MentionProviderScope>
    );
    expect(renderHook(() => useMentionProvider(), { wrapper }).result.current).toBe(fake);
  });
});
