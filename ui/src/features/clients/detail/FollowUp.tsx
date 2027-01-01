/** « Suivi » (clients-ux.md §8.1): the record's own fields, autosaved. */
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { RefTag_Serialize } from "@/bindings";
import { refOptions, SettingGroup } from "@/components/ui-kit";
import { t } from "@/i18n";
import { asUtcInstant, formatDate } from "@/lib/format";
import { useRefList } from "@/lib/reference/useRefList";
import {
  type RecordFieldProps,
  RecordFields,
  RecordSelect,
  RecordText,
  RecordValue,
  useRecordFields,
} from "../../contacts/detail/RecordField";
import type { Client } from "../../contacts/keys";
import { LOST_REASON_MAX, LostDialog } from "../dialogs/LostDialog";
import { cardOfClient, type MoveCard, statusOf } from "../move";
import { settledClient } from "../writes";
import { CLIENT_FIELD_LABELS, type ClientField, clientFields, saveClientFields } from "./clientFields";

/** The choices of a list, the current one included while the list is not read, or once it has left it. */
function useOptions(list: "prospect_status" | "client_status" | "practice_area" | "prospect_source") {
  const { data = [] } = useRefList(list);
  // Only a status is shown with its colour.
  const dot = list === "prospect_status" || list === "client_status";
  return (current: RefTag_Serialize | null, value: string) => {
    // `prospect_convert` only gives a `converted` status.
    const values = data.filter((entry) => entry.semantic !== "converted");
    const known = current === null || values.some((entry) => entry.id === current.id);
    return { values, options: refOptions(known ? values : [current, ...values], value, { dot }) };
  };
}

/** A field that a client only has with a value: once shown it stays, so that emptying it does not take it away. */
function useKept(shown: boolean): boolean {
  const kept = useRef(false);
  if (shown) kept.current = true;
  return kept.current;
}

export function FollowUp({ record }: { record: Client }) {
  const client = useQueryClient();
  const of = useRecordFields<Client, ClientField>({
    entity: "client",
    record,
    fields: clientFields,
    save: saveClientFields,
    labels: CLIENT_FIELD_LABELS,
  });
  const prospect = record.stage === "prospect";
  const statusField = prospect ? "prospect_status_id" : "client_status_id";
  const statusTag = statusOf(record);
  const statusOptions = useOptions(prospect ? "prospect_status" : "client_status");
  const status = of(statusField);
  const statuses = statusOptions(statusTag, status.binding.value);
  const hasSource = useKept(record.source !== null) || prospect;
  const hasFirstContact = useKept(record.first_contact_date !== null) || prospect;

  /** The `lost` status chosen: it is saved with its reason, by the dialog. */
  const [losing, setLosing] = useState<{ id: string; label: string; card: MoveCard } | null>(null);
  const lost = statusTag?.semantic === "lost";
  const askReason = (id: string): boolean => {
    const chosen = statuses.values.find((entry) => entry.id === id);
    if (!prospect || chosen?.semantic !== "lost") return false;
    // From one `lost` status to another, with no other choice between them: the reason is kept.
    if (lost && status.binding.value === statusTag.id) return false;
    // A status just chosen may still be saving: its save is no change made elsewhere.
    void settledClient(client, record).then((seen) => {
      const card = cardOfClient(seen);
      if (card.semantic !== "lost") return setLosing({ id, label: chosen.label, card });
      // That choice was refused: the prospect is still lost, with its reason.
      status.binding.onChange(id);
      status.binding.commit();
    });
    return true;
  };
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={rootRef} className="contents">
      <SettingGroup title={t("clients.group.follow_up")} divided={false} spaced={false}>
        <RecordFields>
          <RecordSelect {...status} width="max-w-64" options={statuses.options} onChoose={askReason} />
          {prospect && lost && <RecordText {...of("lost_reason")} required multiline maxLength={LOST_REASON_MAX} />}
          <ListField list="practice_area" current={record.expected_area} field={of("expected_area_id")} />
          {hasSource && <ListField list="prospect_source" current={record.source} field={of("source_id")} />}
          {hasFirstContact && (
            <RecordText {...of("first_contact_date")} width="max-w-40" example={t("form.date.placeholder")} />
          )}
          <RecordText
            {...of("short_code")}
            uppercase
            width="max-w-40"
            maxLength={10}
            spellCheck={false}
            help={t("clients.field.short_code.help")}
          />
          {!prospect && record.converted_at !== null && (
            <RecordValue label={t("clients.field.converted_at")}>
              {formatDate(asUtcInstant(record.converted_at))}
            </RecordValue>
          )}
        </RecordFields>
      </SettingGroup>
      {losing && (
        <LostDialog
          card={losing.card}
          name={record.contact.display_name}
          status={losing}
          opener={rootRef.current?.querySelector<HTMLElement>('[role="combobox"]')}
          onClose={(outcome) => {
            // A choice or a reason refused earlier must not hide what was just recorded.
            if (outcome?.kind === "moved") {
              status.binding.revert();
              of("lost_reason").binding.revert();
            }
            setLosing(null);
          }}
        />
      )}
    </div>
  );
}

/** A choice of a reference list, which can be taken back. The list is only read where the field shows. */
function ListField({
  list,
  current,
  field,
}: {
  list: "practice_area" | "prospect_source";
  current: RefTag_Serialize | null;
  field: Omit<RecordFieldProps, "children">;
}) {
  const { options } = useOptions(list)(current, field.binding.value);
  return <RecordSelect {...field} width="max-w-64" clearable options={options} />;
}
