import type { OnboardingStep, SettingsSection } from "@/bindings";
import { type MessageKey, t } from "@/i18n";

/** A step's label (`onboarding.step.<step>.label`), for steps with or without a registered component. */
export const stepLabel = (step: OnboardingStep): string => t(`onboarding.step.${step}.label` as MessageKey);

/** A settings section's #42 label (« Général », « Sauvegarde »…). */
export const sectionLabel = (section: SettingsSection): string => t(`settings.section.${section}` as MessageKey);

/** The onboarding's System Settings path, for `withPath`. */
export const ONBOARDING_PATH: MessageKey = "onboarding.filevault.path";
