// Test helpers of the autosave folder: documents, deferred promises, IPC errors, a TS model of `rich_text_rebase`.
import type { AppError, RebaseOutcome } from "@/bindings";
import type { Doc } from "@/components/editor/autosave/session";
import type { EditorDocument } from "@/components/editor/schema";
import { IpcError } from "@/lib/ipc";

let ids = 0;

/** A paragraph block with `text` (a fresh id unless given). */
export function p(text: string, id = `b${++ids}`): EditorDocument[number] {
  return {
    id,
    type: "paragraph",
    props: { backgroundColor: "default", textColor: "default", textAlignment: "left" },
    content: text ? [{ type: "text", text, styles: {} }] : [],
    children: [],
  } as unknown as EditorDocument[number];
}

/** A document of paragraphs. */
export function doc(...texts: string[]): EditorDocument {
  return texts.map((text) => p(text));
}

/** The texts of a document (content only: ids ignored). */
export function texts(document: Doc): string[] {
  return (document ?? []).map((block) => {
    const content = (block as unknown as { content: { text: string }[] }).content;
    return content.map((run) => run.text).join("");
  });
}

export function ipcError(kind: AppError["kind"]): IpcError {
  if (kind === "conflict") return new IpcError({ kind, key: "conflict.stale" });
  if (kind === "validation") return new IpcError({ kind, field: "rich_text", key: "rich_text.invalid" });
  if (kind === "permission_denied") return new IpcError({ kind, resource: "note" });
  return new IpcError({ kind } as AppError);
}

export type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void };

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ---- A TS model of `harvey_core::richtext::rebase` (spec decision 4), for tests only ------------------------------

/** Content without ids, trailing empty paragraphs dropped. */
function contentKey(document: Doc): string[] {
  const out = texts(document);
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out;
}

export function sameContent(a: Doc, b: Doc): boolean {
  return JSON.stringify(contentKey(a)) === JSON.stringify(contentKey(b));
}

/** The blocks `next` adds after `prev` when it is a pure append of it (at least one block), else `null`. */
export function isAppendOf(prev: Doc, next: Doc): EditorDocument | null {
  const a = contentKey(prev);
  const b = contentKey(next);
  if (b.length <= a.length) return null;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return null;
  return (next ?? []).slice(a.length, b.length);
}

const ok = <T>(data: T) => ({ status: "ok" as const, data });

/** `rich_text_rebase` with the binding's shape. `unconfirmed` `null` = none. */
export async function modelRebase(base: Doc, unconfirmed: Doc, local: Doc, latest: Doc) {
  const append = (blocks: EditorDocument): RebaseOutcome => ({
    kind: "rebased",
    document: [...(local ?? []), ...blocks.map((block) => p(texts([block])[0] ?? ""))],
    appended: blocks.length,
  });
  if (sameContent(local, latest)) return ok<RebaseOutcome>({ kind: "same" });
  if (unconfirmed !== null) {
    if (sameContent(unconfirmed, latest)) return ok<RebaseOutcome>({ kind: "rebased", document: local, appended: 0 });
    const own = isAppendOf(base, unconfirmed);
    const after = isAppendOf(unconfirmed, latest);
    if (own && after) return ok(append(after));
    // Rule 4's exception: an append-shaped save may have landed, so `latest` − `base` may hold our own blocks.
    if (own) return ok<RebaseOutcome>({ kind: "reload" });
  }
  // Only another field of the record changed.
  if (sameContent(base, latest)) return ok<RebaseOutcome>({ kind: "rebased", document: local, appended: 0 });
  const added = isAppendOf(base, latest);
  if (added) return ok(append(added));
  return ok<RebaseOutcome>({ kind: "reload" });
}

/** `rich_text_to_markdown` for tests: one line per block. */
export async function modelMarkdown(document: Doc) {
  return ok(texts(document).join("\n"));
}
