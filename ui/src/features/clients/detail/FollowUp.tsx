/** « Suivi » (clients-ux.md §8.1): the record's own fields, autosaved. */
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { RefTag_Serialize } from "@/bindings";
import { refOptions, SettingGroup } from "@/components/ui-kit";
import { t } from "@/i18n";
import { asUtcInstant, formatDate } from "@/lib/format";
import { useRefList } from "@/lib/reference/useRefList";
import {
  RecordFields,
  RecordSelect,
  RecordText,
  RecordValue,
  useRecordFields,
} from "../../contacts/detail/RecordField";
import type { Client } from "../../contacts/keys";
import { LOST_REASON_MAX, LostDialog } from "../dialogs/LostDialog";
import { cardOfClient, type MoveCard } from "../move";
import { settledClient } from "../writes";
import { CLIENT_FIELD_LABELS, type ClientField, clientFields, saveClientFields } from "./clientFields";

/** The choices of a list, the current one included while the list is not read, or once it has left it. */
function useOptions(list: "prospect_status" | "client_status" | "practice_area" | "prospect_source") {
  const { data = [] } = useRefList(list);
  return (current: RefTag_Serialize | null, value: string) => {
    // `prospect_convert` only gives a `converted` status.
    const values = data.filter((entry) => entry.semantic !== "converted");
    const known = current === null || values.some((entry) => entry.id === current.id);
    return { values, options: refOptions(known ? values : [current, ...values], value) };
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
  const statusTag = prospect ? record.prospect_status : record.client_status;
  const statusOptions = useOptions(prospect ? "prospect_status" : "client_status");
  const areaOptions = useOptions("practice_area");
  const sourceOptions = useOptions("prospect_source");
  const status = of(statusField);
  const area = of("expected_area_id");
  const source = of("source_id");
  const statuses = statusOptions(statusTag, status.binding.value);
  const hasSource = useKept(record.source !== null) || prospect;
  const hasFirstContact = useKept(record.first_contact_date !== null) || prospect;

  /** The `lost` status chosen: it is saved with its reason, by the dialog. */
  const [losing, setLosing] = useState<{ id: string; label: string; card: MoveCard } | null>(null);
  const lost = statusTag?.semantic === "lost";
  const askReason = (id: string): boolean => {
    const chosen = statuses.values.find((entry) => entry.id === id);
    if (!prospect || lost || chosen?.semantic !== "lost") return false;
    // A status just chosen may still be saving: its save is no change made elsewhere.
    void settledClient(client, record).then((seen) => setLosing({ id, label: chosen.label, card: cardOfClient(seen) }));
    return true;
  };
  const rootRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={rootRef} className="contents">
      <SettingGroup title={t("clients.group.follow_up")} divided={false} spaced={false}>
        <RecordFields>
          <RecordSelect {...status} width="max-w-64" options={statuses.options} onChoose={askReason} />
          {prospect && lost && <RecordText {...of("lost_reason")} required multiline maxLength={LOST_REASON_MAX} />}
          <RecordSelect
            {...area}
            width="max-w-64"
            clearable
            options={areaOptions(record.expected_area, area.binding.value).options}
          />
          {hasSource && (
            <RecordSelect
              {...source}
              width="max-w-64"
              clearable
              options={sourceOptions(record.source, source.binding.value).options}
            />
          )}
          {hasFirstContact && (
            <RecordText {...of("first_contact_date")} width="max-w-40" example={t("form.date.placeholder")} />
          )}
          <ShortCode {...of("short_code")} />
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
            // A choice refused earlier must not hide the status just recorded.
            if (outcome?.kind === "moved") status.binding.revert();
            setLosing(null);
          }}
        />
      )}
    </div>
  );
}

function ShortCode({ label, binding }: ReturnType<ReturnType<typeof useRecordFields<Client, ClientField>>>) {
  return (
    <RecordText
      label={label}
      binding={binding}
      uppercase
      width="max-w-40"
      maxLength={10}
      spellCheck={false}
      help={t("clients.field.short_code.help")}
    />
  );
}
