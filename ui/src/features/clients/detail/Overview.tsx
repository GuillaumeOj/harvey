/** « Aperçu » (clients-ux.md §8): the follow-up, then what comes from the contact, then the billing profile. */
import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon, LinkIcon, TriangleAlertIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingGroup } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { FOCUS_RING, ICON, ICON_14 } from "@/lib/controlClasses";
import { formatIdentifier } from "@/lib/identifiers";
import { cn } from "@/lib/utils";
import { ENTITY } from "../../contacts/detail/entity";
import { PointList } from "../../contacts/detail/points/PointList";
import type { Client } from "../../contacts/keys";
import { addressText, isIncomplete, showsNumbers } from "../billing";
import { BillingDialog } from "../dialogs/BillingDialog";
import { ContactRead, useContactOf } from "./ContactRead";
import { FollowUp } from "./FollowUp";
import { ReadRow, ReadRows } from "./ReadRows";

export function Overview({ record }: { record: Client }) {
  return (
    <>
      <FollowUp record={record} />
      <ContactCard record={record} />
      <BillingCard record={record} />
    </>
  );
}

function ContactCard({ record }: { record: Client }) {
  const { kind, id, display_name: name } = record.contact;
  const query = useContactOf(record);
  return (
    <SettingGroup
      title={t("clients.group.contact")}
      divided={false}
      spaced={false}
      action={
        <Link
          to={ENTITY[kind].page}
          params={{ id }}
          aria-label={t("clients.open_record_of", { name })}
          className={cn(
            "corps-fort inline-flex items-center gap-1 rounded-(--rayon-petit) text-primary hover:underline",
            FOCUS_RING,
          )}
        >
          {t("clients.open_record")}
          <ArrowUpRightIcon className={ICON_14} strokeWidth={1.5} aria-hidden="true" />
        </Link>
      }
    >
      <ContactRead query={query} rows={4}>
        {(contact) => (
          <div className="flex flex-col gap-3 px-4 py-3">
            <ReadRows>
              <ReadRow label={t("contacts.field.name")} value={name} />
              {"siren" in contact ? (
                <>
                  <ReadRow label={t("contacts.field.legal_form")} value={contact.legal_form} />
                  <ReadRow
                    label={t("firm.field.siren")}
                    value={contact.siren && formatIdentifier("siren", contact.siren)}
                  />
                </>
              ) : (
                <ReadRow label={t("contacts.field.profession")} value={contact.profession} />
              )}
            </ReadRows>
            <PointList points={contact.contact_points} />
            <p className="corps text-muted-foreground">{t(`clients.contact.edit_hint.${kind}`)}</p>
          </div>
        )}
      </ContactRead>
    </SettingGroup>
  );
}

function BillingCard({ record }: { record: Client }) {
  const editRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const { billing } = record;
  /** A value the client has not of its own; one missing on both sides follows nothing. */
  const follows = (own: unknown, resolved: unknown) => own === null && resolved !== null && <Follows />;
  return (
    <SettingGroup
      title={t("clients.billing.title")}
      divided={false}
      spaced={false}
      action={
        <Button
          ref={editRef}
          variant="outline"
          className={SECONDARY_BUTTON}
          aria-label={t("clients.billing.edit_label")}
          onClick={() => setEditing(true)}
        >
          {t("clients.billing.edit")}
        </Button>
      }
    >
      <div className="flex flex-col gap-2 px-4 py-3">
        <ReadRows>
          <ReadRow
            label={t("clients.billing.type")}
            value={t(record.is_professional ? "clients.billing.professional" : "clients.billing.consumer")}
          />
          <ReadRow
            label={t("contacts.field.name")}
            value={billing.name}
            aside={follows(record.billing_name, billing.name)}
          />
          <ReadRow
            label={t("firm.field.address_line1")}
            value={billing.address && addressText(billing.address)}
            aside={follows(record.billing_address, billing.address)}
          />
          {showsNumbers(record.is_professional, record) && (
            <>
              <ReadRow
                label={t("firm.field.siren")}
                value={billing.siren && formatIdentifier("siren", billing.siren)}
                aside={follows(record.billing_siren, billing.siren)}
              />
              <ReadRow
                label={t("contacts.field.vat_number")}
                value={billing.vat_number && formatIdentifier("vat_number", billing.vat_number)}
                aside={follows(record.billing_vat_number, billing.vat_number)}
              />
            </>
          )}
        </ReadRows>
        {isIncomplete(record) && (
          <p className="corps flex items-start gap-2 text-muted-foreground">
            <TriangleAlertIcon
              className={cn(ICON, "mt-0.5 text-statut-attention")}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            {t("clients.billing.incomplete")}
          </p>
        )}
      </div>
      {editing && <BillingDialog record={record} opener={editRef.current} onClose={() => setEditing(false)} />}
    </SettingGroup>
  );
}

function Follows() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground">
      <LinkIcon className={ICON_14} strokeWidth={1.5} aria-hidden="true" />
      {t("clients.billing.follows")}
    </span>
  );
}
