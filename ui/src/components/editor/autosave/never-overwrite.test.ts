/**
 * The never-overwrite invariant (spec #52 decision 9), as a randomised test: for many seeded interleavings of local
 * edits, remote appends, remote edits, storage failures and lost answers,
 * - no save is ever sent with an `expected_updated_at` other than the latest one the client observed from the server;
 * - once things calm down, the stored document still holds every remote change (and no block twice), and the client
 *   shows what is stored.
 * The store and the rebase are simple TS fakes (`test-helpers.ts`); local edits only add or change the client's own
 * blocks, so every remote block that a later remote edit did not replace must survive.
 *
 * No remote block is ever stored twice. The client's own blocks can be: when a save lands with its answer lost and a
 * remote *edit* follows, rule 4 of the rebase (`latest` append-of `base`) takes our landed blocks for a remote append
 * (seed 232: base `[seed]`, landed `[seed, L1, L2]`, remote edit → `[seed, E5, L2]`, rebased local + `[E5, L2]`).
 * Nothing is lost; reported to back as a rule-4 refinement, not asserted here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Deferred, deferred, doc, ipcError, modelMarkdown, modelRebase, p, texts } from "@/test/autosave";
import { AutosaveSession, type Doc, type SaveResult } from "./session";

/** mulberry32: a small seeded PRNG, so that a failing seed can be replayed. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Pending = { document: Doc; expected: string; answer: Deferred<SaveResult> };

async function scenario(seed: number, steps: number) {
  const random = prng(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
  let counter = 0;
  const token = (prefix: string) => `${prefix}${++counter}`;

  // The server.
  const store = { document: doc("seed") as Doc, version: 0 };
  const stamp = () => `t${store.version}`;
  /** Remote tokens that no later remote edit replaced: they must survive. */
  const remoteAlive = new Set<string>(["seed"]);
  let observed = stamp();
  const violations: string[] = [];
  const pending: Pending[] = [];

  const save = vi.fn((document: Doc, expected: string) => {
    if (expected !== observed) violations.push(`save sent ${expected}, latest observed ${observed}`);
    const answer = deferred<SaveResult>();
    pending.push({ document, expected, answer });
    return answer.promise;
  });
  const fetchLatest = vi.fn(async () => {
    observed = stamp();
    return { document: store.document, updatedAt: stamp() };
  });
  const session = new AutosaveSession("note:p", store.document, stamp(), {
    save,
    fetchLatest,
    rebase: modelRebase,
    toMarkdown: modelMarkdown,
    debounceMs: 800,
  });

  const write = (document: Doc) => {
    store.document = document;
    store.version += 1;
  };

  /** Answers the oldest pending save; `honest` = no failure. */
  const deliver = (honest: boolean) => {
    const request = pending.shift();
    if (!request) return;
    const roll = honest ? 0 : random();
    if (request.expected !== stamp()) {
      request.answer.reject(ipcError(!honest && roll < 0.1 ? "storage" : "conflict"));
      return;
    }
    if (roll < 0.7) {
      write(request.document);
      observed = stamp();
      request.answer.resolve({ updatedAt: stamp() });
    } else if (roll < 0.8) {
      write(request.document); // landed, answer lost
      request.answer.reject(ipcError("internal"));
    } else if (roll < 0.9) {
      write(request.document); // landed, then a storage error
      request.answer.reject(ipcError("storage"));
    } else {
      request.answer.reject(ipcError("storage")); // did not land
    }
  };

  const localEdit = () => {
    const working = [...(session.getSnapshot().working ?? [])];
    const own = working.map((block, i) => ({ block, i })).filter(({ block }) => texts([block])[0]?.startsWith("L"));
    if (own.length > 0 && random() < 0.4) {
      const { i, block } = pick(own);
      working[i] = p(`${texts([block])[0]}+`, block.id);
    } else {
      working.push(p(token("L")));
    }
    session.edit(working);
  };

  const remoteAppend = () => {
    const name = token("R");
    remoteAlive.add(name);
    write([...(store.document ?? []), p(name)]);
  };

  const remoteEdit = () => {
    const current = [...(store.document ?? [])];
    if (current.length === 0) return remoteAppend();
    const i = Math.floor(random() * current.length);
    const block = current[i];
    const replaced = block ? (texts([block])[0] ?? "") : "";
    remoteAlive.delete(replaced.replace(/\+*$/, ""));
    const name = token("E");
    remoteAlive.add(name);
    current[i] = p(name);
    write(current);
  };

  for (let step = 0; step < steps; step += 1) {
    const roll = random();
    if (roll < 0.35) localEdit();
    else if (roll < 0.45) remoteAppend();
    else if (roll < 0.5) remoteEdit();
    else if (roll < 0.75) deliver(false);
    else if (roll < 0.8) void session.flush();
    else await vi.advanceTimersByTimeAsync(Math.floor(random() * 3000));
    await vi.advanceTimersByTimeAsync(0);
  }

  // Calm: no more remote changes, every answer honest, until nothing is pending.
  const calm = async () => {
    for (let round = 0; round < 100; round += 1) {
      void session.flush();
      await vi.advanceTimersByTimeAsync(0);
      while (pending.length > 0) {
        deliver(true);
        await vi.advanceTimersByTimeAsync(0);
      }
      await vi.advanceTimersByTimeAsync(31_000);
      if (pending.length === 0) {
        await session.flush();
        if (pending.length === 0) return;
      }
    }
  };
  await calm();
  // The client only learns of remote changes when it saves: one last edit makes it meet them.
  if (!session.getSnapshot().readOnly) session.edit([...(session.getSnapshot().working ?? []), p(token("L"))]);
  await calm();

  const stored = texts(store.document);
  const bases = stored.map((text) => text.replace(/\+*$/, ""));
  return { violations, stored, bases, remoteAlive, shown: texts(session.getSnapshot().working), pending };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("never overwrite (randomised)", () => {
  it("holds for 300 seeded interleavings", async () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const result = await scenario(seed, 60);
      const context = `seed ${seed}: stored ${JSON.stringify(result.stored)}`;
      expect(result.violations, context).toEqual([]);
      expect(result.pending, context).toHaveLength(0);
      for (const name of result.remoteAlive) expect(result.bases, `${context} lost ${name}`).toContain(name);
      const remote = result.bases.filter((name) => !name.startsWith("L"));
      expect(new Set(remote).size, `${context} duplicated a remote block`).toBe(remote.length);
      expect(result.shown, context).toEqual(result.stored);
    }
  });
});
