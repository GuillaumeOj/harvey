import { QueryClientProvider } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DuplicateCandidate } from "@/lib/ipc";
import { createQueryClient } from "@/lib/query/client";
import { duplicateCandidate } from "@/test/contacts";
import { teardownTauriMocks } from "@/test/tauri";
import { canMatch, type DuplicateCheckDraft, useDuplicateCheck } from "./useDuplicateCheck";

const person = (over: Partial<Extract<DuplicateCheckDraft, { kind: "person" }>> = {}): DuplicateCheckDraft => ({
  kind: "person",
  first_name: "Hélène",
  last_name: "Aubry",
  emails: ["h.aubry@exemple.fr"],
  ...over,
});

const candidate = (id: string) => duplicateCandidate({ id });

type Reply = { resolve: (value: DuplicateCandidate[]) => void; reject: (error: unknown) => void; draft: unknown };
let calls: Reply[];
let paused: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  paused = false;
  mockIPC(
    (_cmd, args) =>
      new Promise((resolve, reject) => {
        calls.push({ resolve, reject, draft: (args as { draft: unknown }).draft });
      }),
  );
});

afterEach(teardownTauriMocks);

function setup(initial: DuplicateCheckDraft = person()) {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return {
    client,
    ...renderHook((draft: DuplicateCheckDraft | null) => useDuplicateCheck(draft, { paused }), {
      wrapper,
      initialProps: initial as DuplicateCheckDraft | null,
    }),
  };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const answer = async (index: number, value: DuplicateCandidate[]) => {
  calls[index]?.resolve(value);
  await wait(1);
};

describe("canMatch", () => {
  const company = (over: object): DuplicateCheckDraft => ({ kind: "company", name: "", ...over });

  it.each<[string, DuplicateCheckDraft, boolean]>([
    ["a name and an email", person(), true],
    ["a name and a phone of 6 digits", person({ emails: [], phones: ["06 12 34"] }), true],
    ["a name alone", person({ emails: [] }), false],
    ["an email without @", person({ emails: ["h.aubry"] }), false],
    ["a phone of 5 digits", person({ emails: [], phones: ["06 12 3"] }), false],
    ["no last name", person({ last_name: "  " }), false],
    ["a company name and an email", company({ name: "Atelier", emails: ["a@b.fr"] }), true],
    ["a company name alone", company({ name: "Atelier" }), false],
    ["a complete SIREN alone", company({ siren: "123 456 789" }), true],
    ["an incomplete SIREN", company({ siren: "123 456" }), false],
    ["a complete SIRET alone", company({ siret: "123 456 789 00012" }), true],
    ["an incomplete SIRET", company({ siret: "123 456 789" }), false],
  ])("%s", (_label, draft, expected) => {
    expect(canMatch(draft)).toBe(expected);
  });
});

describe("useDuplicateCheck", () => {
  it("calls once, 300 ms after the last change", async () => {
    const hook = setup(person({ emails: ["h@e"] }));
    await wait(200);
    hook.rerender(person());
    await wait(299);
    expect(calls).toHaveLength(0);
    await wait(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.draft).toEqual(person());
    await answer(0, [candidate("a")]);
    hook.rerender(person());
    await wait(1000);
    expect(calls).toHaveLength(1);
    expect(hook.result.current).toEqual({ candidates: [candidate("a")], checking: false });
  });

  it("makes no call for a draft that cannot match", async () => {
    const hook = setup(person({ emails: [] }));
    await wait(1000);
    expect(calls).toHaveLength(0);
    expect(hook.result.current).toEqual({ candidates: [], checking: false });
  });

  it("keys the query on the kind and the draft, and keeps nothing after use", async () => {
    const { client, unmount } = setup();
    await wait(300);
    await answer(0, [candidate("a")]);
    expect(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey),
    ).toContainEqual(["person", "duplicates", person()]);
    unmount();
    await wait(1);
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });

  it("clears at once when the draft cannot match, and does not bring the old answer back", async () => {
    const hook = setup();
    await wait(300);
    await answer(0, [candidate("a")]);
    hook.rerender(person({ emails: [] }));
    expect(hook.result.current).toEqual({ candidates: [], checking: false });
    hook.rerender(person());
    expect(hook.result.current.candidates).toEqual([]);
    await wait(300);
    expect(calls).toHaveLength(2);
    expect(hook.result.current.candidates).toEqual([]);
  });

  it("drops the candidates of the other kind when the draft changes kind", async () => {
    const hook = setup();
    await wait(300);
    await answer(0, [candidate("a")]);
    const company: DuplicateCheckDraft = { kind: "company", name: "Atelier", emails: ["a@b.fr"] };
    hook.rerender(company);
    expect(hook.result.current).toEqual({ candidates: [], checking: false });
    await wait(299);
    expect(calls).toHaveLength(1);
    await wait(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.draft).toEqual(company);
  });

  it("has no candidates and makes no call without a draft, even paused", async () => {
    const hook = setup();
    await wait(300);
    await answer(0, [candidate("a")]);
    paused = true;
    hook.rerender(null);
    expect(hook.result.current).toEqual({ candidates: [], checking: false });
    paused = false;
    hook.rerender(null);
    await wait(1000);
    expect(calls).toHaveLength(1);
    hook.rerender(person());
    expect(hook.result.current.candidates).toEqual([]);
  });

  it("keeps the previous candidates unmarked during the debounce, then as checking 200 ms into the call", async () => {
    const hook = setup();
    await wait(300);
    await answer(0, [candidate("a")]);
    hook.rerender(person({ last_name: "Aubry-Roux" }));
    await wait(299);
    expect(hook.result.current).toEqual({ candidates: [candidate("a")], checking: false });
    await wait(1);
    expect(calls).toHaveLength(2);
    await wait(199);
    expect(hook.result.current).toEqual({ candidates: [candidate("a")], checking: false });
    await wait(1);
    expect(hook.result.current).toEqual({ candidates: [candidate("a")], checking: true });
    await answer(1, [candidate("b")]);
    expect(hook.result.current).toEqual({ candidates: [candidate("b")], checking: false });
  });

  it("is checking only once the first answer takes 200 ms", async () => {
    const hook = setup();
    await wait(300);
    await wait(199);
    expect(hook.result.current.checking).toBe(false);
    await wait(1);
    expect(hook.result.current.checking).toBe(true);
    await answer(0, []);
    expect(hook.result.current.checking).toBe(false);
  });

  it.each([
    ["without", []],
    ["with", [candidate("a")]],
  ])("is never checking when the answer is fast, %s candidates on screen", async (_label, shown) => {
    const hook = setup();
    const seen: boolean[] = [];
    const step = async (ms: number) => {
      for (let elapsed = 0; elapsed < ms; elapsed += 10) {
        await wait(10);
        seen.push(hook.result.current.checking);
      }
    };
    await step(300);
    await answer(0, shown);
    hook.rerender(person({ last_name: "Aubert" }));
    await step(300);
    expect(calls).toHaveLength(2);
    await answer(1, shown);
    await step(500);
    expect(seen).not.toContain(true);
  });

  it("ignores an answer that arrives out of order", async () => {
    const hook = setup();
    await wait(300);
    hook.rerender(person({ last_name: "Aubert" }));
    await wait(300);
    await answer(1, [candidate("new")]);
    await answer(0, [candidate("old")]);
    expect(hook.result.current).toEqual({ candidates: [candidate("new")], checking: false });
  });

  it("never gives the answer to an older draft as that of the current one", async () => {
    const hook = setup();
    await wait(300);
    hook.rerender(person({ last_name: "Aubert" }));
    await wait(300);
    await answer(0, [candidate("old")]);
    expect(hook.result.current.candidates).toEqual([]);
  });

  it("shows nothing on a failure, without retrying or logging", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level));
    const hook = setup();
    await wait(300);
    await answer(0, [candidate("a")]);
    hook.rerender(person({ last_name: "Aubert" }));
    await wait(300);
    calls[1]?.reject({ kind: "storage" });
    await wait(5000);
    expect(calls).toHaveLength(2);
    expect(hook.result.current).toEqual({ candidates: [], checking: false });
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("starts no check while paused, even invalidated, and takes the last change into account after", async () => {
    const hook = setup();
    await wait(300);
    await answer(0, [candidate("a")]);
    paused = true;
    hook.rerender(person({ last_name: "Aubert" }));
    void hook.client.invalidateQueries({ queryKey: ["person"] });
    await wait(1000);
    expect(calls).toHaveLength(1);
    expect(hook.result.current).toEqual({ candidates: [candidate("a")], checking: false });
    paused = false;
    hook.rerender(person({ last_name: "Aubert" }));
    await wait(300);
    expect(calls.at(-1)?.draft).toEqual(person({ last_name: "Aubert" }));
    await answer(calls.length - 1, [candidate("b")]);
    expect(hook.result.current.candidates).toEqual([candidate("b")]);
  });

  it("keeps the candidates when a running check answers while paused", async () => {
    const hook = setup();
    await wait(300);
    await answer(0, [candidate("a")]);
    hook.rerender(person({ last_name: "Aubert" }));
    await wait(300);
    paused = true;
    hook.rerender(person({ last_name: "Aubert" }));
    await wait(500);
    expect(hook.result.current.checking).toBe(false);
    await answer(1, [candidate("created")]);
    expect(hook.result.current).toEqual({ candidates: [candidate("a")], checking: false });
  });
});
