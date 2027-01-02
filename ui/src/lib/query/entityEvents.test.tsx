import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type EntityChanged, events } from "@/lib/ipc";
import {
  createInvalidator,
  DEFAULT_DERIVED,
  DERIVED,
  onEntityChanged,
  rootsFor,
  useEntityChangedInvalidation,
} from "@/lib/query/entityEvents";

const ev = (entity: string, ids: string[] = ["1"]): EntityChanged => ({ entity, ids, source: "mcp" });

describe("rootsFor", () => {
  it("adds the derived roots to the entity", () => {
    expect(rootsFor(ev("note"))).toEqual(["note", ...DEFAULT_DERIVED]);
  });

  // Spec #58 decision 2, spec #59 decision 2, spec #73 decision 2.
  it.each([
    ["person_company", ["person", "company", "client"]],
    ["contact_point", ["person", "company", "client"]],
    ["person", ["company", "client", "matter", "matter_party"]],
    ["company", ["person", "client", "matter", "matter_party"]],
    ["ref_value", ["person", "company", "client", "matter", "matter_party"]],
    ["client", ["person", "company", "ref_value", "matter"]],
    ["matter", ["person", "company", "ref_value"]],
    ["matter_party", ["person", "company", "ref_value"]],
    ["numbering_scheme", ["matter"]],
    ["numbering_counter", ["matter"]],
    ["pinned_matter", ["matter"]],
    // An opening reads no matter again.
    ["recent_matter", []],
  ])("invalidates what shows %s", (entity, also) => {
    expect(rootsFor(ev(entity))).toEqual([entity, ...DEFAULT_DERIVED, ...also]);
  });
  it("returns null for a wildcard", () => {
    expect(rootsFor(ev("*", []))).toBeNull();
  });
  it("includes per-entity extras once", () => {
    DERIVED.note = ["stats", "search"];
    expect(rootsFor(ev("note"))).toEqual(["note", "dashboard", "search", "stats"]);
    delete DERIVED.note;
  });
});

describe("createInvalidator", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("coalesces a burst over 100 ms into one invalidation per root", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    const inv = createInvalidator(client);
    inv.push(ev("person"));
    inv.push(ev("person", ["2"]));
    inv.push(ev("matter"));
    expect(spy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(spy.mock.calls.map((c) => c[0]?.queryKey?.[0]).sort()).toEqual([
      "client",
      "company",
      "dashboard",
      "matter",
      "matter_party",
      "person",
      "ref_value",
      "search",
    ]);
  });

  it("a wildcard invalidates everything, once", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    const inv = createInvalidator(client);
    inv.push(ev("person"));
    inv.push(ev("*", []));
    vi.advanceTimersByTime(100);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith();
  });

  it("cancel drops pending work", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    const inv = createInvalidator(client);
    inv.push(ev("person"));
    inv.cancel();
    vi.advanceTimersByTime(500);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("onEntityChanged and the hook", () => {
  beforeEach(() => mockIPC(() => undefined, { shouldMockEvents: true }));
  afterEach(() => clearMocks());

  // `events.entityChanged.emit` goes through the same mocked event bus the listener subscribed to.
  const emit = (e: EntityChanged) => events.entityChanged.emit(e);
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("delivers payloads until unsubscribed", async () => {
    const got: EntityChanged[] = [];
    const off = onEntityChanged((e) => got.push(e));
    await tick();
    await emit(ev("person"));
    expect(got).toEqual([ev("person")]);
    off();
    await emit(ev("matter"));
    expect(got).toHaveLength(1);
  });

  it("unsubscribing before the listener is registered still releases it", async () => {
    const got: EntityChanged[] = [];
    onEntityChanged((e) => got.push(e))();
    await tick();
    await emit(ev("person"));
    expect(got).toEqual([]);
  });

  it("logs a failing listen without throwing", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    clearMocks();
    mockIPC(() => Promise.reject("denied"));
    const off = onEntityChanged(() => {});
    await tick();
    expect(errors).toHaveBeenCalledWith("entity_changed: listen failed");
    expect(() => off()).not.toThrow();
    errors.mockRestore();
  });

  it("the hook invalidates the entity and derived queries after 100 ms, and stops on unmount", async () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    const view = render(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
    await tick();
    // Once registered, the hook refetches everything to cover events emitted before.
    await vi.waitFor(() => expect(spy).toHaveBeenCalledWith());
    spy.mockClear();
    await emit(ev("person"));
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(7));
    expect(spy.mock.calls.map((c) => c[0]?.queryKey?.[0]).sort()).toEqual([
      "client",
      "company",
      "dashboard",
      "matter",
      "matter_party",
      "person",
      "search",
    ]);
    view.unmount();
    await emit(ev("matter"));
    await new Promise((r) => setTimeout(r, 150));
    expect(spy).toHaveBeenCalledTimes(7);
  });
});

function Probe() {
  useEntityChangedInvalidation();
  return null;
}
