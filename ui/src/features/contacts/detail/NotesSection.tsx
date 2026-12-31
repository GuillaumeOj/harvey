/** « Notes » of a record (contacts-ux.md §8.1): the document editor, its autosave and its focus mode. */
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { AutosaveNotice } from "@/components/editor/autosave/AutosaveNotice";
import { useRichTextAutosave } from "@/components/editor/autosave/useRichTextAutosave";
import { FocusMode } from "@/components/editor/focus/FocusMode";
import type { EditorDocument } from "@/components/editor/schema";
import { t } from "@/i18n";
import { type ContactEntity, type Records, scopeId } from "../keys";
import { notesAdapter } from "../notes";
import "./notes.css";

interface NotesSectionProps<E extends ContactEntity> {
  entity: E;
  record: Records[E];
  /** The title of the focus mode. */
  name: string;
}

export default function NotesSection<E extends ContactEntity>({ entity, record, name }: NotesSectionProps<E>) {
  const client = useQueryClient();
  const { id } = record;
  const adapter = useMemo(() => notesAdapter(client, { entity, id }), [client, entity, id]);
  const { editorProps, status, notice, copyLocalVersion, dismissNotice } = useRichTextAutosave({
    ...adapter,
    value: record.notes as unknown as EditorDocument | null,
    baseUpdatedAt: record.updated_at,
  });
  return (
    <FocusMode
      key={scopeId({ entity, id })}
      {...editorProps}
      title={name}
      status={status}
      ariaLabel={t("contacts.group.notes")}
      autosaveNotice={<AutosaveNotice notice={notice} onCopy={copyLocalVersion} onDismiss={dismissNotice} />}
    />
  );
}
