/** « Liens » (clients-ux.md §10): the contact, then its affiliations, to read only. */
import { SettingGroup } from "@/components/ui-kit";
import { t } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { AffiliationList } from "../../contacts/detail/affiliations/AffiliationList";
import { ContactLink } from "../../contacts/detail/ContactLink";
import { ENTITY } from "../../contacts/detail/entity";
import type { Client } from "../../contacts/keys";
import { KIND } from "../kind";
import { ContactRead, useContactOf } from "./ContactRead";

export function Links({ record }: { record: Client }) {
  const { kind, id, display_name } = record.contact;
  const query = useContactOf(record);
  const { icon: Icon, label } = KIND[kind];
  return (
    <>
      <SettingGroup title={t(label)} divided={false} spaced={false}>
        <div className="flex min-h-11 items-center gap-2 px-4 py-2">
          <Icon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
          <ContactLink entity={kind} id={id} name={display_name} />
        </div>
      </SettingGroup>
      <SettingGroup title={t(ENTITY[kind].affiliations)} divided={false} spaced={false}>
        <ContactRead query={query} rows={2}>
          {(contact) => <AffiliationList entity={kind} affiliations={contact.affiliations} />}
        </ContactRead>
      </SettingGroup>
    </>
  );
}
