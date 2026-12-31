/** « Liens » (clients-ux.md §10): the contact, then its affiliations, to read only. */
import { Link } from "@tanstack/react-router";
import { SettingGroup } from "@/components/ui-kit";
import { t } from "@/i18n";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { AffiliationList } from "../../contacts/detail/affiliations/AffiliationList";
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
        <div className="corps flex min-h-11 items-center gap-2 px-4 py-2">
          <Icon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
          <Link
            to={ENTITY[kind].page}
            params={{ id }}
            className={cn(
              "min-w-0 rounded-(--rayon-petit) wrap-anywhere text-primary underline hover:decoration-2",
              FOCUS_RING,
            )}
          >
            {display_name}
          </Link>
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
