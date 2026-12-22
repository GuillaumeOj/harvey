import { useCallback, useEffect, useRef } from "react";
import type { FirmProfilePatch_Deserialize as FirmProfilePatch } from "@/bindings";
import { t } from "@/i18n";
import { FirmProfileForm } from "@/settings/firm/FirmProfileForm";
import { registerOnboardingStep, type StepProps } from "../registry";

/**
 * Profil du cabinet (ux §4): the #43 onboarding form under the step's header. « Continuer » saves the typed fields
 * once, against the version the form shows (an empty patch only completes the step). A refetched profile (after a
 * conflict) moves `expected_updated_at` and keeps the typed values.
 */
function FirmProfileStep({ state, Heading, error, setPayload, setDirty }: StepProps) {
  const profile = state.firm_profile;
  const patch = useRef<FirmProfilePatch>({});

  const publish = useCallback(() => {
    if (!profile) return;
    setPayload({ kind: "firm_profile", patch: patch.current, expected_updated_at: profile.updated_at });
  }, [profile, setPayload]);

  useEffect(publish, [publish]);

  const onChange = useCallback(
    (next: FirmProfilePatch) => {
      patch.current = next;
      setDirty(Object.keys(next).length > 0);
      publish();
    },
    [publish, setDirty],
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Heading>{t("firm.onboarding.title")}</Heading>
        <p className="corps text-texte-secondaire">{t("firm.onboarding.intro")}</p>
      </div>
      {profile && <FirmProfileForm variant="onboarding" profile={profile} onChange={onChange} serverError={error} />}
    </div>
  );
}

registerOnboardingStep({
  id: "firm_profile",
  labelKey: "onboarding.step.firm_profile.label",
  component: FirmProfileStep,
});
