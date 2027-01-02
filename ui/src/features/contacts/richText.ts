/** What `useRichTextAutosave` needs for the rich text of a record: the notes of a contact, the summary of a matter. */
import type { QueryClient } from "@tanstack/react-query";
import type { RichTextDocument } from "@/bindings";
import type { Latest, SaveResult } from "@/components/editor/autosave/session";
import type { EditorDocument } from "@/components/editor/schema";
import { API, type Patches } from "./api";
import { isGone } from "./gone";
import { type ContactEntity, type RecordRef, type Records, scopeId } from "./keys";
import { inRecordScope, store } from "./writes";

export type RichTextEntity = ContactEntity | "matter";

const FIELD = { person: "notes", company: "notes", matter: "summary" } as const satisfies Record<
  RichTextEntity,
  string
>;

/** The stored document of a record, as the editor takes it. */
export function richTextOf<E extends RichTextEntity>(entity: E, record: Records[E]): EditorDocument | null {
  const field = FIELD[entity];
  return (record as unknown as Record<typeof field, EditorDocument | null>)[field];
}

export function richTextAdapter<E extends RichTextEntity>(client: QueryClient, ref: RecordRef<E>) {
  return {
    recordKey: scopeId(ref),
    /** Sends the version of the editor's session, not the cached one: the session rebases on a conflict. */
    save: (document: EditorDocument | null, expectedUpdatedAt: string): Promise<SaveResult> =>
      inRecordScope(client, ref, async () => {
        // Deleted by this window: nothing left to save, and no notice to raise.
        if (isGone(ref)) return { updatedAt: expectedUpdatedAt };
        const text = (document ?? []) as unknown as RichTextDocument;
        const record = await API[ref.entity].update(
          ref.id,
          { [FIELD[ref.entity]]: text } as Patches[E],
          expectedUpdatedAt,
        );
        await store(client, ref, record);
        return { updatedAt: record.updated_at };
      }),
    fetchLatest: async (): Promise<Latest> => {
      const record = await API[ref.entity].get(ref.id);
      return { document: richTextOf(ref.entity, record), updatedAt: record.updated_at };
    },
  };
}
