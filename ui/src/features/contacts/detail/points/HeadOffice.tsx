/** « Siège social » of a company: the address labelled so, apart from its other contact points (contacts-ux.md §4.2). */
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { SettingGroup } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { headOfficeOf } from "../../contactPoints";
import type { Company } from "../../keys";
import { MAX_POINTS, TooManyPoints } from "./ContactPoints";
import { PointForm } from "./PointForm";
import { addressLines } from "./pointText";
import { focusId, usePointForms } from "./usePointForms";
import { useRemovePoint } from "./useRemovePoint";

export function HeadOffice({ company }: { company: Company }) {
  const recordRef = { entity: "company", id: company.id } as const;
  const { open, show, focusAfter } = usePointForms();
  const removePoint = useRemovePoint(recordRef);
  const reasonId = useId();
  const head = headOfficeOf(company.contact_points);
  const full = company.contact_points.length >= MAX_POINTS;
  return (
    <SettingGroup title={t("contacts.head_office")} divided={false} spaced={false}>
      {open === "head" ? (
        <div className="p-4">
          <PointForm
            recordRef={recordRef}
            kind="address"
            stored={head}
            headOffice
            onClosed={(saved) => focusAfter(saved || head ? "head:edit" : "head:add")}
          />
        </div>
      ) : head ? (
        <div className="flex flex-wrap items-start gap-3 p-4">
          <address className="corps min-w-0 flex-1 basis-40 wrap-anywhere text-foreground not-italic">
            {addressLines(head).map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two lines of an address may be the same.
              <span key={index} className="block">
                {line}
              </span>
            ))}
          </address>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className={SECONDARY_BUTTON}
              {...focusId("head:edit")}
              onClick={() => show("head")}
            >
              {t("contacts.head_office.edit")}
            </Button>
            <Button
              variant="outline"
              className={SECONDARY_BUTTON}
              onClick={(event) => {
                const button = event.currentTarget;
                removePoint(head.id, () => focusAfter("head:add", button), "contacts.head_office.removed");
              }}
            >
              {t("contacts.action.remove")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3 p-4">
          <p className="corps text-muted-foreground">{t("contacts.head_office.empty")}</p>
          <Button
            variant="outline"
            className={cn(SECONDARY_BUTTON, "aria-disabled:cursor-not-allowed")}
            {...focusId("head:add")}
            aria-disabled={full || undefined}
            aria-describedby={full ? reasonId : undefined}
            onClick={() => !full && show("head")}
          >
            {t("contacts.head_office.add")}
          </Button>
          {full && <TooManyPoints id={reasonId} />}
        </div>
      )}
    </SettingGroup>
  );
}
