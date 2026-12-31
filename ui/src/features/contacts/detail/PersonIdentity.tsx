/** « Identité » of a person (contacts-ux.md §3). */
import { openSettings } from "@/app/settingsWindow";
import { SettingGroup } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { Person } from "../keys";
import { type PersonField, personFields, savePersonFields } from "../personFields";
import { RecordFields, RecordSelect, RecordText, useRecordFields } from "./RecordField";

const LABEL = {
  civility: "contacts.field.civility",
  first_name: "contacts.field.first_name",
  last_name: "contacts.field.name",
  profession: "contacts.field.profession",
  birth_date: "contacts.field.birth_date",
  birth_place: "contacts.field.birth_place",
  nationality: "contacts.field.nationality",
} as const satisfies Record<PersonField, MessageKey>;

interface PersonIdentityProps {
  person: Person;
  /** Whether the optional fields are on; unknown while the setting loads or cannot be read. */
  shown: boolean | undefined;
}

export function PersonIdentity({ person, shown }: PersonIdentityProps) {
  const of = useRecordFields({
    entity: "person",
    record: person,
    fields: personFields,
    save: savePersonFields,
    labels: LABEL,
  });
  return (
    <SettingGroup title={t("contacts.group.identity")} divided={false} spaced={false}>
      <RecordFields>
        <RecordSelect
          {...of("civility")}
          width="max-w-64"
          clearable
          options={[
            { value: "madame", content: t("contacts.civility.madame") },
            { value: "monsieur", content: t("contacts.civility.monsieur") },
          ]}
        />
        <RecordText {...of("first_name")} />
        <RecordText {...of("last_name")} required />
        <RecordText {...of("profession")} />
        {shown === true && (
          <>
            <RecordText {...of("birth_date")} width="max-w-40" example={t("form.date.placeholder")} />
            <RecordText {...of("birth_place")} />
            <RecordText {...of("nationality")} />
          </>
        )}
      </RecordFields>
      {shown === false && (
        <div className="mx-2 flex flex-col items-start border-surface-separateur border-t px-0 py-2 text-[0.75rem]/[1rem] text-muted-foreground @lg:mx-4">
          <p>{t("contacts.identity_hidden.text")}</p>
          <button
            type="button"
            onClick={() => openSettings("general")}
            className={cn("rounded-(--rayon-petit) text-left text-marque-primaire underline", FOCUS_RING)}
          >
            {t("contacts.identity_hidden.link")}
          </button>
        </div>
      )}
    </SettingGroup>
  );
}
