import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRef, useState } from "react";
import { useModalOpen } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t, tn } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { appErrorOf, messageFor } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { focusMainHeading } from "./focus";
import { MessageSlot, type SlotMessage } from "./MessageSlot";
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
      choice.current = "later";
      setOpen(false);
      onLater();
    } catch (error) {
      const app = appErrorOf(error);
      setSlot({
        kind: "error",
        title: t("onboarding.new_steps.error"),
        detail: app && app.kind !== "validation" ? messageFor(app) : t("error.internal"),
      });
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
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && void later()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-translucide-voile" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            nowRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (choice.current === "later") focusMainHeading();
          }}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] w-(--kit-modale-largeur) min-w-80 max-w-[90vw] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-(--rayon-grand) border border-border bg-card p-6 shadow-flottant outline-none"
        >
          <div className="flex flex-col gap-2">
            <DialogPrimitive.Title className="titre-section text-texte-principal">
              {t("onboarding.new_steps.title")}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="corps text-texte-secondaire">
              {tn("onboarding.new_steps.description", steps.length)}
            </DialogPrimitive.Description>
          </div>
          <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
            {steps.map((step) => {
              const Icon = step.icon;
              return (
                <li
                  key={step.id}
                  className="flex gap-3 rounded-(--rayon-moyen) border border-surface-bordure px-4 py-3"
                >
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
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
