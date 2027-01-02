/** « Notes » of a record (contacts-ux.md §8.1): the document editor, its autosave and its focus mode. */
import { useQueryClient } from "@tanstack/react-query";
import { AutosaveNotice } from "@/components/editor/autosave/AutosaveNotice";
import { useRichTextAutosave } from "@/components/editor/autosave/useRichTextAutosave";
import { FocusMode } from "@/components/editor/focus/FocusMode";
import { type MessageKey, t } from "@/i18n";
import { type Records, scopeId } from "../keys";
import { type RichTextEntity, richTextAdapter, richTextOf } from "../richText";
import "./notes.css";

interface NotesSectionProps<E extends RichTextEntity> {
  entity: E;
  record: Records[E];
  /** The title of the focus mode. */
  name: string;
  /** Names the editor; « Notes » by default. */
  label?: MessageKey;
}

export default function NotesSection<E extends RichTextEntity>({
  entity,
  record,
  name,
  label = "contacts.group.notes",
}: NotesSectionProps<E>) {
  const client = useQueryClient();
  const { id } = record;
  const { editorProps, status, notice, copyLocalVersion, dismissNotice } = useRichTextAutosave({
    ...richTextAdapter(client, { entity, id }),
    value: richTextOf(entity, record),
    baseUpdatedAt: record.updated_at,
  });
  return (
    <FocusMode
      key={scopeId({ entity, id })}
      {...editorProps}
      title={name}
      status={status}
      ariaLabel={t(label)}
      autosaveNotice={<AutosaveNotice notice={notice} onCopy={copyLocalVersion} onDismiss={dismissNotice} />}
    />
  );
}
