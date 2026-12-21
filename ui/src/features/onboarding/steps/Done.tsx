import { ArrowUpRightIcon, CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import { useId } from "react";
import { openSettings } from "@/app/settingsWindow";
import type { OnboardingStepInfo_Serialize as OnboardingStepInfo, SettingsSection } from "@/bindings";
import { Button } from "@/components/ui/button";
import { GHOST_BUTTON } from "@/components/ui-kit/buttons";
import { type MessageKey, t, tn } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { withPath } from "../FileVaultText";
import type { OnboardingState } from "../query";
import { registerOnboardingStep, type StepProps } from "../registry";

export const stepLabel = (step: string): string => t(`onboarding.step.${step}.label` as MessageKey);
export const sectionLabel = (section: SettingsSection): string => t(`settings.section.${section}` as MessageKey);

/** The steps still to do later: skipped, not satisfied meanwhile, with a settings section (ux §5.1, §14). */
export function pendingLater(state: OnboardingState): (OnboardingStepInfo & { settings_section: SettingsSection })[] {
  return state.steps.filter(
    (s): s is OnboardingStepInfo & { settings_section: SettingsSection } =>
      s.state === "skipped" && s.needs_attention && s.settings_section !== null,
  );
}

function DoneRow({ step, section }: { step: string; section: SettingsSection }) {
  const label = sectionLabel(section);
  return (
    <li className="flex min-h-12 items-center gap-3 border-b border-surface-separateur py-3 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="corps-fort text-texte-principal">{stepLabel(step)}</span>
        <span className="corps text-texte-secondaire">{t("onboarding.done.destination", { section: label })}</span>
      </div>
      <Button
        type="button"
        variant="ghost"
        aria-label={t("onboarding.done.open_label", { section: label })}
        onClick={() => openSettings(section)}
        className={cn(GHOST_BUTTON, "h-7 gap-1 px-2")}
      >
        {t("onboarding.done.open")}
        <ArrowUpRightIcon className="size-[0.875rem] text-texte-secondaire" aria-hidden="true" />
      </Button>
    </li>
  );
}

/** Terminé (ux §5): the summary of what was skipped, each with a way to Réglages; « Commencer » ends the flow. */
function Done({ state, Heading }: StepProps) {
  const later = pendingLater(state);
  const listId = useId();
  const complete = later.length === 0;
  return (
    <div className="flex flex-col gap-6">
      {complete && (
        <div aria-hidden="true" className="flex size-18 items-center justify-center rounded-full bg-statut-succes-fond">
          <CircleCheckIcon className="size-10 text-statut-succes" strokeWidth={1.5} />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Heading>{t(complete ? "onboarding.done.title.complete" : "onboarding.done.title.pending")}</Heading>
        <p className="corps text-texte-secondaire">
          {complete ? t("onboarding.done.lead.complete") : tn("onboarding.done.lead.pending", later.length)}
        </p>
      </div>
      {state.filevault === "inactive" && (
        <div className="flex gap-3 rounded-(--rayon-moyen) border border-statut-attention bg-statut-attention-fond px-4 py-3">
          <TriangleAlertIcon
            className={cn(ICON, "mt-0.5 text-statut-attention")}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="flex flex-col gap-0.5">
            <p className="corps-fort text-texte-principal">{t("onboarding.done.filevault.title")}</p>
            <p className="corps text-texte-principal">{withPath("onboarding.done.filevault.body")}</p>
          </div>
        </div>
      )}
      {!complete && (
        // biome-ignore lint/a11y/useSemanticElements: a group named by its heading (ux §12); it is not a form.
        <div role="group" aria-labelledby={listId}>
          <h2 id={listId} className="corps-fort border-b border-surface-separateur pb-2 text-texte-principal">
            {t("onboarding.done.list.title")}
          </h2>
          <ul>
            {later.map((s) => (
              <DoneRow key={s.step} step={s.step} section={s.settings_section} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

registerOnboardingStep({
  id: "done",
  labelKey: "onboarding.step.done.label",
  enterSubmits: true,
  component: Done,
});
