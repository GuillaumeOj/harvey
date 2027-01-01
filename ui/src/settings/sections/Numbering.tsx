import { ReceiptIcon } from "lucide-react";
import { useRef } from "react";
import { SettingGroup } from "@/components/ui-kit/SettingGroup";
import { t } from "@/i18n";
import { CARD } from "@/lib/controlClasses";
import { canFocus, currentFocus } from "@/lib/focus";
import type { NumberingState_Serialize as NumberingState, RefValue_Serialize as RefValue } from "@/lib/ipc";
import { useRefList } from "@/lib/reference/useRefList";
import { cn } from "@/lib/utils";
import { useLeaveGuard } from "../leaveGuard";
import { throwFirstRead, useReportMaintenanceRead } from "../loading";
import { FormatCard } from "../numbering/FormatCard";
import { LeaveDialog, useLeaveQuestion } from "../numbering/LeaveDialog";
import { NextNumberCard } from "../numbering/NextNumberCard";
import { ReferenceSkeleton } from "../numbering/PreviewBlock";
import { useNumberingDayRefresh, useNumberingState } from "../numbering/query";
import { useNextNumber } from "../numbering/useNextNumber";
import { useNumberingForm } from "../numbering/useNumberingForm";
import { useSaveShortcut } from "../numbering/useSaveShortcut";

const BAR = "rounded-full bg-surface-separateur motion-safe:animate-pulse";

/** « Dossiers » while its first read lasts. */
function MattersSkeleton() {
  return (
    <SettingGroup title={t("settings.numbering.group.matters")} card={false}>
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{t("settings.a11y.loading")}</span>
        <div aria-hidden="true" className={cn(CARD, "divide-y divide-border")}>
          <div className="flex flex-col gap-3 p-4">
            <div className="flex h-[1.125rem] items-center">
              <div className={cn(BAR, "h-2.5 w-14")} />
            </div>
            <div className="grid grid-cols-2 gap-3 @max-[22rem]:grid-cols-1">
              {["a", "b", "c", "d"].map((key) => (
                <div key={key} className={cn(BAR, "h-[6.5rem] rounded-(--rayon-moyen)")} />
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1 p-4">
            <div className="flex h-4 items-center">
              <div className={cn(BAR, "h-2 w-28")} />
            </div>
            <ReferenceSkeleton />
          </div>
        </div>
        <div aria-hidden="true" className={cn(CARD, "flex flex-col gap-3 p-4")}>
          <div className={cn(BAR, "h-2.5 w-[6.5rem]")} />
          <div className={cn(BAR, "h-2 w-[13.75rem] max-w-full")} />
        </div>
      </div>
    </SettingGroup>
  );
}

/** « Dossiers »: the format, « Prochain numéro », and the question before unsaved changes are left. */
function Matters({ state, areas }: { state: NumberingState; areas: readonly RefValue[] }) {
  const form = useNumberingForm("matter", state, areas);
  const next = useNextNumber(form);
  const question = useLeaveQuestion();
  const saveButton = useRef<HTMLButtonElement>(null);
  useSaveShortcut(() => void form.saveWhenChecked());

  const focusSave = () => {
    saveButton.current?.focus();
    saveButton.current?.scrollIntoView({ block: "nearest" });
  };
  useLeaveGuard({ unsaved: form.dirty, confirming: next.confirming }, async (focusTab) => {
    for (;;) {
      const leave = await form.checkLeave();
      if (leave === "clean") return true;
      const from = currentFocus();
      const answer = await question.ask(leave === "can_save");
      if (answer === "discard") return true;
      if (answer === "cancel") {
        // From the list, the focus may be on the tab that was clicked.
        if (canFocus(from) && from.getAttribute("role") !== "tab") from.focus();
        else focusTab();
        return false;
      }
      focusSave();
      if (!(await form.store())) {
        focusSave();
        return false;
      }
      // What was typed during the save is a new change: it is asked about too.
    }
  });

  return (
    <SettingGroup title={t("settings.numbering.group.matters")} card={false}>
      <div className="flex flex-col gap-3">
        <FormatCard form={form} saveRef={saveButton} />
        <NextNumberCard next={next} disabled={form.disabled} />
      </div>
      <LeaveDialog question={question} locked={form.disabled} />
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
