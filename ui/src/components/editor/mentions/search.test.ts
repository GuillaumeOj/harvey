import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeMentionProvider, type MentionCandidate, type MentionProvider } from "./provider";
import { createSearchController, SEARCH_DEBOUNCE_MS } from "./search";

const c = (entity: MentionCandidate["entity"], id: string, label: string): MentionCandidate => ({
  entity,
  id,
  label,
  archived: false,
});
const candidates = [c("person", "1", "Dupont Jean"), c("company", "2", "Dupont SA"), c("matter", "3", "Dupont c/ X")];

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function spied(provider: MentionProvider) {
  return { ...provider, types: provider.types, search: vi.fn(provider.search) } satisfies MentionProvider;
}

describe("search controller", () => {
  it("searches nothing for an empty query", async () => {
    const provider = spied(createFakeMentionProvider({ candidates }));
    const ctl = createSearchController(provider);
    ctl.setQuery("");
    ctl.setQuery("   ");
    await vi.advanceTimersByTimeAsync(1000);
    expect(provider.search).not.toHaveBeenCalled();
    expect(ctl.getState().groups).toEqual({});
  });

  it("passes the provider a trimmed query", async () => {
    const provider = spied(createFakeMentionProvider({ candidates }));
    const ctl = createSearchController(provider);
    ctl.setQuery("  dup ");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    expect(provider.search).toHaveBeenCalledWith("dup", ["person"], expect.anything());
  });

  it("marks a group failed when its source throws before returning a promise", async () => {
    const provider: MentionProvider = {
      types: ["person"],
      search: () => {
        throw new Error("boom");
      },
      resolve: async () => new Map(),
    };
    const ctl = createSearchController(provider);
    ctl.setQuery("dup");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    expect(ctl.getState().groups).toEqual({ person: { status: "error" } });
  });

  it("marks every group loading at once, then searches after 150 ms, one call per type", async () => {
    const provider = spied(createFakeMentionProvider({ candidates }));
    const ctl = createSearchController(provider);
    ctl.setQuery("dup");
    expect(ctl.getState().groups).toEqual({
      person: { status: "loading" },
      company: { status: "loading" },
      matter: { status: "loading" },
    });
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);
    expect(provider.search).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(provider.search).toHaveBeenCalledTimes(3);
    expect(provider.search.mock.calls.map(([q, t, o]) => [q, t, o.limit, o.includeArchived])).toEqual([
      ["dup", ["person"], 8, false],
      ["dup", ["company"], 8, false],
      ["dup", ["matter"], 8, false],
    ]);
    expect(ctl.getState().groups.person).toEqual({ status: "ready", candidates: [candidates[0]] });
  });

  it("debounces: only the last keystroke of a burst is searched", async () => {
    const provider = spied(createFakeMentionProvider({ candidates, types: ["person"] }));
    const ctl = createSearchController(provider);
    for (const q of ["d", "du", "dup"]) {
      ctl.setQuery(q);
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(50);
    expect(provider.search).toHaveBeenCalledOnce();
    expect(provider.search.mock.calls[0]?.[0]).toBe("dup");
  });

  it("aborts the stale call and ignores its result", async () => {
    const provider = spied(createFakeMentionProvider({ candidates, types: ["person"], delayMs: 500 }));
    const ctl = createSearchController(provider);
    ctl.setQuery("dup");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    const firstSignal = provider.search.mock.calls[0]?.[2].signal;
    ctl.setQuery("dupo");
    expect(firstSignal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS + 500);
    expect(provider.search).toHaveBeenCalledTimes(2);
    expect(ctl.getState().groups.person).toEqual({ status: "ready", candidates: [candidates[0]] });
  });

  it("clearing the query aborts the call in flight and empties the groups", async () => {
    const provider = spied(createFakeMentionProvider({ candidates, types: ["person"], delayMs: 500 }));
    const ctl = createSearchController(provider);
    ctl.setQuery("dup");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    ctl.setQuery("");
    expect(provider.search.mock.calls[0]?.[2].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctl.getState().groups).toEqual({});
  });

  it("isolates a failing group and logs nothing", async () => {
    const spy = vi.spyOn(console, "error");
    const warn = vi.spyOn(console, "warn");
    const log = vi.spyOn(console, "log");
    const ctl = createSearchController(createFakeMentionProvider({ candidates, failSearch: ["company"] }));
    ctl.setQuery("dup");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    const { groups } = ctl.getState();
    expect(groups.company).toEqual({ status: "error" });
    expect(groups.person?.status).toBe("ready");
    expect(groups.matter?.status).toBe("ready");
    for (const s of [spy, warn, log]) expect(s).not.toHaveBeenCalled();
  });

  it("re-searches at once when the archived toggle changes, and only then", async () => {
    const provider = spied(createFakeMentionProvider({ candidates, types: ["person"] }));
    const ctl = createSearchController(provider);
    ctl.setIncludeArchived(true);
    expect(provider.search).not.toHaveBeenCalled(); // empty query: nothing to search
    ctl.setQuery("dup");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    ctl.setIncludeArchived(true); // no change
    expect(provider.search).toHaveBeenCalledOnce();
    ctl.setIncludeArchived(false);
    expect(provider.search).toHaveBeenCalledTimes(2);
    expect(provider.search.mock.calls[1]?.[2].includeArchived).toBe(false);
  });

  it("notifies subscribers until they unsubscribe or the controller is disposed", async () => {
    const ctl = createSearchController(createFakeMentionProvider({ candidates, types: ["person"] }));
    const a = vi.fn();
    const b = vi.fn();
    const offA = ctl.subscribe(a);
    ctl.subscribe(b);
    ctl.setQuery("dup");
    expect(a).toHaveBeenCalledTimes(1);
    offA();
    ctl.setQuery("dupo");
    expect(a).toHaveBeenCalledTimes(1);
    const before = b.mock.calls.length;
    ctl.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(b).toHaveBeenCalledTimes(before);
  });
});
