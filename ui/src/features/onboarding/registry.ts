import type { LucideIcon } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { createRegistry } from "@/app/registry";
import type { OnboardingStep, OnboardingStepInfo_Serialize as OnboardingStepInfo } from "@/bindings";
import type { MessageKey } from "@/i18n";
import type { OnboardingPayload, OnboardingState } from "./query";

/** What the container gives a step's component. */
export interface StepProps {
  /** The live state (later refetches update it; they never move the container's step). */
  state: OnboardingState;
  /** This step's entry in `state.steps`. */
  info: OnboardingStepInfo;
  /** The step's `h1`: focused on step change, described by « Étape n sur N ». The step places it. */
  Heading: ComponentType<{ children: ReactNode; className?: string }>;
  /** The error of the last primary action on this step, for a field-level display (validation). */
  error: unknown;
  /** What « Continuer » sends; without one, `{ kind: "complete" }`. */
  setPayload: (payload: OnboardingPayload | null) => void;
  /** The step holds typed values that « Passer » / « Retour » would drop (D15). */
  setDirty: (dirty: boolean) => void;
}

/** One onboarding step of the UI, registered at import time by its file under `steps/`. */
export interface OnboardingStepDef {
  id: OnboardingStep;
  /** Progress labels, the done summary and the new-steps card (`onboarding.step.<id>.label`). */
  labelKey: MessageKey;
  /** The new-steps prompt's card: one line under the label, and the settings section's icon. */
  summaryKey?: MessageKey;
  icon?: LucideIcon;
  /** `↩` with focus on the page runs the primary action (welcome, done: D10); a form step leaves it inert. */
  enterSubmits?: boolean;
  component: ComponentType<StepProps>;
}

const registry = createRegistry<OnboardingStepDef>();

/** Adds a step's UI; returns its remover (tests). Recipe: api-contract.md « Adding a step later ». */
export function registerOnboardingStep(def: OnboardingStepDef): () => void {
  return registry.add(def);
}

export const useOnboardingStepDefs = registry.useEntries;

/**
 * The steps the flow shows: `steps` (the server's available ones, in its order) that have a registered component.
 * One without is skipped and logged by name, never shown blank (spec 8).
 */
export function resolveFlow(steps: readonly OnboardingStep[], defs: readonly OnboardingStepDef[]): OnboardingStepDef[] {
  const flow: OnboardingStepDef[] = [];
  for (const step of steps) {
    const def = defs.findLast((d) => d.id === step);
    if (def) flow.push(def);
    else console.warn(`onboarding: no component for step ${step}`);
  }
  return flow;
}
