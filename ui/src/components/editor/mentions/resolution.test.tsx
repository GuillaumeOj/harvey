import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MentionProviderScope } from "./MentionProviderScope";
import {
  createFakeMentionProvider,
  type MentionKey,
  type MentionProvider,
  type MentionTarget,
  type Resolved,
} from "./provider";
import {
  createMentionBatcher,
  isMentionId,
  MAX_RESOLVE_TARGETS,
  mentionQueryKey,
  useMentionResolution,
} from "./resolution";

const id = (n: number) => `0190a1b2-c3d4-7e5f-8a6b-${n.toString(16).padStart(12, "0")}`;
const target = (n: number, entity: MentionTarget["entity"] = "person"): MentionTarget => ({ entity, id: id(n) });

afterEach(() => vi.useRealTimers());

function setup(provider: MentionProvider) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MentionProviderScope provider={provider}>{children}</MentionProviderScope>
    </QueryClientProvider>
  );
  return { client, wrapper };
}

describe("isMentionId", () => {
  it.each([
    [id(1), true],
    ["0190A1B2-C3D4-7E5F-8A6B-7C8D9E0F1A2B", false],
    ["550e8400-e29b-41d4-a716-446655440000", false], // v4
    ["0190a1b2-c3d4-7e5f-ca6b-7c8d9e0f1a2b", false], // variant
    ["not-a-uuid", false],
    ["", false],
  ])("%s → %s", (value, expected) => expect(isMentionId(value)).toBe(expected));
});

describe("useMentionResolution", () => {
  it("is pending, then present with the current label", async () => {
    const provider = createFakeMentionProvider({
      resolved: { [`person:${id(1)}`]: { label: "Jean D.", archived: true } },
    });
    const { wrapper } = setup(provider);
    const { result } = renderHook(() => useMentionResolution(target(1)), { wrapper });
    expect(result.current).toEqual({ status: "pending" });
    await waitFor(() => expect(result.current).toEqual({ status: "present", label: "Jean D.", archived: true }));
  });

  it("reports deleted and unknown", async () => {
    const provider = createFakeMentionProvider({ resolved: { [`person:${id(1)}` as const]: "deleted" as const } });
    const { wrapper } = setup(provider);
    const a = renderHook(() => useMentionResolution(target(1)), { wrapper });
    const b = renderHook(() => useMentionResolution(target(2)), { wrapper });
    await waitFor(() => expect(a.result.current.status).toBe("deleted"));
    await waitFor(() => expect(b.result.current.status).toBe("unknown"));
  });

  it("falls back to unknown on an error, and logs nothing", async () => {
    const spies = (["error", "warn", "log"] as const).map((m) => vi.spyOn(console, m));
    const { wrapper } = setup(createFakeMentionProvider({ failResolve: true }));
    const { result } = renderHook(() => useMentionResolution(target(1)), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("unknown"));
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it("makes ONE resolve call for N chips mounted together", async () => {
    const provider = createFakeMentionProvider({});
    const resolve = vi.spyOn(provider, "resolve");
    const { wrapper } = setup(provider);
    const { result } = renderHook(
      () => [1, 2, 3, 4, 5].map((n) => useMentionResolution(target(n, n % 2 ? "person" : "company"))),
      { wrapper },
    );
    await waitFor(() => expect(result.current.every((r) => r.status === "unknown")).toBe(true));
    expect(resolve).toHaveBeenCalledOnce();
    expect(resolve.mock.calls[0]?.[0]).toHaveLength(5);
  });

  it("shares one request between chips of the same target", async () => {
    const provider = createFakeMentionProvider({});
    const resolve = vi.spyOn(provider, "resolve");
    const { wrapper } = setup(provider);
    const { result } = renderHook(() => [useMentionResolution(target(1)), useMentionResolution(target(1))], {
      wrapper,
    });
    await waitFor(() => expect(result.current[0]?.status).toBe("unknown"));
    expect(resolve).toHaveBeenCalledOnce();
    expect(resolve.mock.calls[0]?.[0]).toHaveLength(1);
  });

  it("answers unknown without a call for an id that is not a lowercase UUIDv7", async () => {
    const provider = createFakeMentionProvider({});
    const resolve = vi.spyOn(provider, "resolve");
    const { wrapper } = setup(provider);
    const { result } = renderHook(
      () => [
        useMentionResolution({ entity: "person", id: "550e8400-e29b-41d4-a716-446655440000" }),
        useMentionResolution({ entity: "person", id: "oops" }),
        useMentionResolution(target(1)),
      ],
      { wrapper },
    );
    await waitFor(() => expect(result.current.map((r) => r.status)).toEqual(["unknown", "unknown", "unknown"]));
    expect(resolve.mock.calls[0]?.[0]).toEqual([target(1)]);
  });

  it("never stales, and refetches the person chips (only) on an invalidation of [person]", async () => {
    const provider = createFakeMentionProvider({ resolved: { [`person:${id(1)}`]: { label: "A", archived: false } } });
    const resolve = vi.spyOn(provider, "resolve");
    const { client, wrapper } = setup(provider);
    const { result } = renderHook(() => [useMentionResolution(target(1)), useMentionResolution(target(2, "company"))], {
      wrapper,
    });
    await waitFor(() => expect(result.current[0]?.status).toBe("present"));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(mentionQueryKey(target(1)))?.dataUpdateCount).toBe(1);

    await act(() => client.invalidateQueries({ queryKey: ["person"] }));
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(2));
    expect(resolve.mock.calls[1]?.[0]).toEqual([target(1)]);
  });

  it("does not refetch a settled key on remount (staleTime: Infinity)", async () => {
    const provider = createFakeMentionProvider({});
    const resolve = vi.spyOn(provider, "resolve");
    const { wrapper } = setup(provider);
    const first = renderHook(() => useMentionResolution(target(1)), { wrapper });
    await waitFor(() => expect(first.result.current.status).toBe("unknown"));
    first.unmount();
    const again = renderHook(() => useMentionResolution(target(1)), { wrapper });
    expect(again.result.current.status).toBe("unknown");
    expect(resolve).toHaveBeenCalledOnce();
  });
});

describe("createMentionBatcher", () => {
  it("splits a batch of more than MAX_RESOLVE_TARGETS into several calls", async () => {
    vi.useFakeTimers();
    const resolve = vi.fn(async (_targets: readonly MentionTarget[]) => new Map<MentionKey, Resolved>());
    const batcher = createMentionBatcher({ types: [], search: async () => [], resolve });
    const total = MAX_RESOLVE_TARGETS + 5;
    const all = Promise.all(Array.from({ length: total }, (_, n) => batcher.request(target(n + 1))));
    await vi.runAllTimersAsync();
    await all;
    expect(resolve.mock.calls.map(([t]) => t.length)).toEqual([MAX_RESOLVE_TARGETS, 5]);
  });

  it("rejects every waiter of a failing chunk only", async () => {
    vi.useFakeTimers();
    const resolve = vi.fn(async (targets: readonly MentionTarget[]) => {
      if (targets.length === MAX_RESOLVE_TARGETS) throw new Error("boom");
      return new Map<MentionKey, Resolved>();
    });
    const batcher = createMentionBatcher({ types: [], search: async () => [], resolve });
    const results = Array.from({ length: MAX_RESOLVE_TARGETS + 1 }, (_, n) =>
      batcher.request(target(n + 1)).then(
        () => "ok",
        () => "ko",
      ),
    );
    await vi.runAllTimersAsync();
    const settled = await Promise.all(results);
    expect(settled.filter((s) => s === "ko")).toHaveLength(MAX_RESOLVE_TARGETS);
    expect(settled[MAX_RESOLVE_TARGETS]).toBe("ok");
  });

  it("starts a new batch for requests after a flush", async () => {
    vi.useFakeTimers();
    const resolve = vi.fn(async (_targets: readonly MentionTarget[]) => new Map<MentionKey, Resolved>());
    const batcher = createMentionBatcher({ types: [], search: async () => [], resolve });
    const first = batcher.request(target(1));
    await vi.runAllTimersAsync();
    await first;
    const second = batcher.request(target(2));
    await vi.runAllTimersAsync();
    await second;
    expect(resolve).toHaveBeenCalledTimes(2);
  });
});
