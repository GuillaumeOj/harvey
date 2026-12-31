import { useRef, useState } from "react";
import { focusMainHeading } from "@/app/shell/focusHeading";
import { useModalOpen } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t, tn } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { errorSlot, MessageSlot, type SlotMessage } from "./MessageSlot";
import { useOnboardingActions } from "./query";
import type { OnboardingStepDef } from "./registry";

export interface NewStepsDialogProps {
  /** The new steps, pending when the prompt opened, in order. */
  steps: readonly OnboardingStepDef[];
  /** « Configurer maintenant »: the container with only these steps. */
  onNow: () => void;
  /** « Plus tard » went through: every step is skipped, the app stays. */
  onLater: () => void;
}

/**
 * « Nouvelles étapes de configuration » (ux §7.1): shown once over the app. « Plus tard », `Échap` and the scrim skip
 * every new step, one after the other (a skipped one is a no-op on retry), so the prompt never returns by itself.
 */
export function NewStepsDialog({ steps, onNow, onLater }: NewStepsDialogProps) {
  const { completeStep } = useOnboardingActions();
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const [slot, setSlot] = useState<SlotMessage | null>(null);
  const nowRef = useRef<HTMLButtonElement>(null);
  /** Where focus goes once the dialog closes: the dashboard `h1` after « Plus tard », the container's otherwise. */
  const choice = useRef<"now" | "later">("later");
  useModalOpen(open);

  const later = async () => {
    if (pending) return;
    setPending(true);
    setSlot(null);
    try {
      for (const step of steps) await completeStep(step.id, { kind: "skip" });
      setOpen(false);
      onLater();
    } catch (error) {
      setSlot(errorSlot(error, t("onboarding.new_steps.error")));
    } finally {
      setPending(false);
    }
  };

  const now = () => {
    if (pending) return;
    choice.current = "now";
    setOpen(false);
    onNow();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && void later()}>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          nowRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (choice.current === "later") focusMainHeading();
        }}
        className="max-h-[85vh] w-(--kit-modale-largeur) min-w-80 max-w-[90vw] gap-4 bg-card p-6"
      >
        <div className="flex flex-col gap-2">
          <DialogTitle className="text-texte-principal">{t("onboarding.new_steps.title")}</DialogTitle>
          <DialogDescription className="text-texte-secondaire">
            {tn("onboarding.new_steps.description", steps.length)}
          </DialogDescription>
        </div>
        <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <li key={step.id} className="flex gap-3 rounded-(--rayon-moyen) border border-surface-bordure px-4 py-3">
                {Icon && (
                  <Icon className={cn(ICON, "mt-0.5 text-texte-secondaire")} strokeWidth={1.5} aria-hidden="true" />
                )}
                <div className="flex flex-col gap-0.5">
                  <span className="corps-fort text-texte-principal">{t(step.labelKey)}</span>
                  {step.summaryKey && <span className="corps text-texte-secondaire">{t(step.summaryKey)}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        {slot && <MessageSlot message={slot} />}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            aria-disabled={pending || undefined}
            onClick={() => void later()}
            className={SECONDARY_BUTTON}
          >
            {t("onboarding.new_steps.later")}
          </Button>
          <Button
            ref={nowRef}
            type="button"
            aria-disabled={pending || undefined}
            onClick={now}
            className={PRIMARY_BUTTON}
          >
            {t("onboarding.new_steps.now")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
