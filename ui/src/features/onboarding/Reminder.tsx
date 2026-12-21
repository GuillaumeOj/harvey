import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon, ListChecksIcon } from "lucide-react";
import { useId, useState } from "react";
import { openSettings } from "@/app/settingsWindow";
import type { SettingsSection } from "@/bindings";
import { Button } from "@/components/ui/button";
import { GHOST_BUTTON } from "@/components/ui-kit/buttons";
import { useFocusDashboardTitle } from "@/features/dashboard/element";
import { type MessageKey, t } from "@/i18n";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { onboardingQuery, useOnboardingActions } from "./query";

const sectionLabel = (section: SettingsSection): string => t(`settings.section.${section}` as MessageKey);

/**
 * « Terminer la configuration » (ux §9): a slim banner on the dashboard, one entry per skipped step that still needs
 * attention, each opening Réglages at its section, and « Masquer ». Fed by `onboarding_state.reminder`; it renders
 * nothing while loading, on error or with nothing to list.
 */
export function OnboardingReminder() {
  const { data } = useQuery(onboardingQuery);
  const { dismissReminder } = useOnboardingActions();
  const [pending, setPending] = useState(false);
  const focusTitle = useFocusDashboardTitle();
  const titleId = useId();
  if (data?.mode !== "none") return null;
  const entries = data.reminder.flatMap((step) => {
    const section = data.steps.find((s) => s.step === step)?.settings_section;
    return section ? [{ step, section }] : [];
  });
  if (entries.length === 0) return null;

  const dismiss = () => {
    if (pending) return;
    setPending(true);
    dismissReminder().then(
      () => focusTitle(),
      () => setPending(false),
    );
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a group named by its heading (ux §9.1); a fieldset needs a legend.
    <div
      role="group"
      aria-labelledby={titleId}
      data-dashboard-element="onboarding_reminder"
      className="@container rounded-(--rayon-moyen) border border-surface-bordure bg-surface-surface px-4 py-2"
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="flex min-h-7 items-center">
          <ListChecksIcon className={cn(ICON, "text-texte-secondaire")} strokeWidth={1.5} aria-hidden="true" />
        </div>
        <div className="corps flex min-w-0 flex-1 flex-wrap items-center gap-x-3 text-texte-principal">
          <span>
            <h2 id={titleId} className="corps-fort inline">
              {t("onboarding.reminder.title")}
            </h2>
            <span aria-hidden="true">{"\u00a0:"}</span>
          </span>
          {entries.map(({ step, section }) => {
            const entry = t(`onboarding.reminder.step.${step}` as MessageKey);
            return (
              <button
                key={step}
                type="button"
                aria-label={t("onboarding.reminder.step_label", { entry, section: sectionLabel(section) })}
                onClick={() => openSettings(section)}
                className={cn(
                  "inline-flex min-h-7 items-center gap-0.5 rounded-(--rayon-petit) text-marque-primaire hover:underline",
                  FOCUS_RING,
                )}
              >
                {entry}
                <ChevronRightIcon className="size-[0.75rem] shrink-0" aria-hidden="true" />
              </button>
            );
          })}
        </div>
        {/* Under 30 rem of box « Masquer » takes its own row, right-aligned (ux §9.1). */}
        <div className="flex justify-end @max-[30rem]:w-full">
          <Button
            type="button"
            variant="ghost"
            aria-label={t("onboarding.reminder.dismiss_label")}
            aria-disabled={pending || undefined}
            onClick={dismiss}
            className={cn(GHOST_BUTTON, "h-7 px-2")}
          >
            {t("onboarding.reminder.dismiss")}
          </Button>
        </div>
      </div>
    </div>
  );
}
