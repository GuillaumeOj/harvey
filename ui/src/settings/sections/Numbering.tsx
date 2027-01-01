import { ReceiptIcon } from "lucide-react";
import { SettingGroup } from "@/components/ui-kit/SettingGroup";
import { t } from "@/i18n";
import { CARD } from "@/lib/controlClasses";
import type { NumberingState_Serialize as NumberingState, RefValue_Serialize as RefValue } from "@/lib/ipc";
import { useRefList } from "@/lib/reference/useRefList";
import { cn } from "@/lib/utils";
import { throwFirstRead, useReportMaintenanceRead } from "../loading";
import { FormatCard } from "../numbering/FormatCard";
import { ReferenceSkeleton } from "../numbering/PreviewBlock";
import { useNumberingDayRefresh, useNumberingState } from "../numbering/query";
import { useNumberingForm } from "../numbering/useNumberingForm";
import { useSaveShortcut } from "../numbering/useSaveShortcut";

const BAR = "rounded-full bg-surface-separateur motion-safe:animate-pulse";

/** « Dossiers » while its first read lasts. */
function MattersSkeleton() {
  return (
    <SettingGroup title={t("settings.numbering.group.matters")} card={false}>
      <div aria-busy="true" className={cn(CARD, "divide-y divide-border")}>
        <span className="sr-only">{t("settings.a11y.loading")}</span>
        <div aria-hidden="true" className="flex flex-col gap-3 p-4">
          <div className="flex h-[1.125rem] items-center">
            <div className={cn(BAR, "h-2.5 w-14")} />
          </div>
          <div className="grid grid-cols-2 gap-3 @max-[22rem]:grid-cols-1">
            {["a", "b", "c", "d"].map((key) => (
              <div key={key} className={cn(BAR, "h-[6.5rem] rounded-(--rayon-moyen)")} />
            ))}
          </div>
        </div>
        <div aria-hidden="true" className="flex flex-col gap-1 p-4">
          <div className="flex h-4 items-center">
            <div className={cn(BAR, "h-2 w-28")} />
          </div>
          <ReferenceSkeleton />
        </div>
      </div>
    </SettingGroup>
  );
}

/** « Dossiers ». « Prochain numéro » is a second card of this group, over the same form (#72, next task). */
function Matters({ state, areas }: { state: NumberingState; areas: readonly RefValue[] }) {
  const form = useNumberingForm("matter", state, areas);
  useSaveShortcut(() => void form.saveWhenChecked());
  return (
    <SettingGroup title={t("settings.numbering.group.matters")} card={false}>
      <div className="flex flex-col gap-3">
        <FormatCard form={form} />
      </div>
    </SettingGroup>
  );
}

/** « Factures »: an empty state until the invoices have their numbering (#94). */
function Invoices() {
  return (
    <SettingGroup title={t("settings.numbering.group.invoices")} spaced={false}>
      <p className="corps flex min-h-[4.5rem] items-center justify-center gap-2.5 px-4 py-3 text-muted-foreground">
        <ReceiptIcon className="size-[1.25rem] shrink-0" strokeWidth={1.5} aria-hidden="true" />
        {t("settings.numbering.invoices.empty")}
      </p>
    </SettingGroup>
  );
}

/** Réglages › Numérotation (#72): how the matters are numbered, and the place of the invoices. */
export function Numbering() {
  const state = useNumberingState("matter");
  const areas = useRefList("practice_area", { throwOnError: throwFirstRead });
  useReportMaintenanceRead(state.error);
  useReportMaintenanceRead(areas.error);
  useNumberingDayRefresh();

  if (!state.data || !areas.data) return <MattersSkeleton />;
  return (
    <>
      <Matters state={state.data} areas={areas.data} />
      <Invoices />
    </>
  );
}
