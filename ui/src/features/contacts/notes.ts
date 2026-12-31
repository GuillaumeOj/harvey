/** What `useRichTextAutosave` needs for the notes of a person or a company. */
import type { QueryClient } from "@tanstack/react-query";
import type { RichTextDocument } from "@/bindings";
import type { Latest, SaveResult } from "@/components/editor/autosave/session";
import type { EditorDocument } from "@/components/editor/schema";
import { API } from "./api";
import { isGone } from "./gone";
import { type ContactEntity, type RecordRef, scopeId } from "./keys";
import { inRecordScope, store } from "./writes";

export function notesAdapter<E extends ContactEntity>(client: QueryClient, ref: RecordRef<E>) {
  return {
    recordKey: scopeId(ref),
    /** Sends the version of the editor's session, not the cached one: the session rebases on a conflict. */
    save: (document: EditorDocument | null, expectedUpdatedAt: string): Promise<SaveResult> =>
      inRecordScope(client, ref, async () => {
        // Deleted by this window: nothing left to save, and no notice to raise.
        if (isGone(ref)) return { updatedAt: expectedUpdatedAt };
        const notes = (document ?? []) as unknown as RichTextDocument;
        const record = await API[ref.entity].update(ref.id, { notes }, expectedUpdatedAt);
        await store(client, ref, record);
        return { updatedAt: record.updated_at };
      }),
    fetchLatest: async (): Promise<Latest> => {
      const record = await API[ref.entity].get(ref.id);
      return { document: record.notes as unknown as EditorDocument | null, updatedAt: record.updated_at };
    },
  };
}
