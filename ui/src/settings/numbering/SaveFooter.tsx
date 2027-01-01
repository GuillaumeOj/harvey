import { InfoIcon } from "lucide-react";
import { type Ref, useId } from "react";
import { Button } from "@/components/ui/button";
import { PRIMARY_BUTTON, SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { InlineError } from "@/components/ui-kit/InlineError";
import { SavedFeedback } from "@/components/ui-kit/SavedFeedback";
import { t } from "@/i18n";
import { ICON, ICON_SLOT } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { NumberingFormState } from "./useNumberingForm";

const FOOTER_BUTTON = `${WRAPPING_BUTTON} aria-disabled:cursor-not-allowed aria-disabled:opacity-50 @max-[22rem]:w-full`;

/** The notice, the status and the two buttons of a format (numbering-ux.md §4.2). */
export function SaveFooter({
  form,
  onCancel,
  saveRef,
}: {
  form: NumberingFormState;
  onCancel: () => void;
  saveRef?: Ref<HTMLButtonElement> | undefined;
}) {
  const statusId = useId();
  const { dirty, invalid, canSave, saving, savingShown, saved, saveError, disabled } = form;
  const cancelOff = saving || disabled;
  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="corps flex items-start gap-2 text-muted-foreground">
        <span className={ICON_SLOT}>
          <InfoIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </span>
        <span className="min-w-0">{t("settings.numbering.notice")}</span>
      </p>
      <div className="flex min-h-(--coque-controle) items-center gap-x-4 gap-y-2 @max-[25.5rem]:flex-col @max-[25.5rem]:items-stretch">
        <div className="min-w-0 flex-1 text-[0.75rem]/[1rem] text-muted-foreground empty:hidden">
          {saving ? null : saveError ? (
            <InlineError id={statusId} message={saveError} className="mt-0" />
          ) : dirty ? (
            <p id={statusId}>{t(`settings.numbering.status.${invalid ? "invalid" : "dirty"}`)}</p>
          ) : (
            saved && <SavedFeedback label={t("settings.saved")} check fading={saved === "fading"} />
          )}
        </div>
        <div className="ml-auto flex shrink-0 flex-wrap justify-end gap-2 @max-[25.5rem]:ml-0 @max-[22rem]:flex-col">
          {dirty && (
            <Button
              variant="outline"
              className={cn(SECONDARY_BUTTON, FOOTER_BUTTON)}
              aria-disabled={cancelOff || undefined}
              onClick={() => !cancelOff && onCancel()}
            >
              {t("settings.numbering.cancel")}
            </Button>
          )}
          <Button
            ref={saveRef}
            className={cn(PRIMARY_BUTTON, FOOTER_BUTTON, !canSave && "hover:bg-primary")}
            aria-disabled={!canSave || undefined}
            aria-describedby={dirty && !saving ? statusId : undefined}
            onClick={form.save}
          >
            {t(savingShown ? "settings.numbering.saving" : "settings.numbering.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}
