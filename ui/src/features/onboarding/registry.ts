import type { LucideIcon } from "lucide-react";
import { type ComponentType, type ReactNode, useEffect, useRef } from "react";
import { createRegistry } from "@/app/registry";
import type { OnboardingStep } from "@/bindings";
import type { MessageKey } from "@/i18n";
import type { OnboardingPayload, OnboardingState } from "./query";

/** What the container gives a step's component. */
export interface StepProps {
  /** The live state (later refetches update it; they never move the container's step). */
  state: OnboardingState;
  /** The step's `h1`: focused on step change, described by « Étape n sur N ». The step places it. */
  Heading: ComponentType<{ children: ReactNode; className?: string }>;
  /** The error of the last primary action on this step, for a field-level display (validation). */
  error: unknown;
  /** The label of the primary button, for a sentence that says what it will do. */
  primaryLabel: string;
  /** What « Continuer » sends; without one, `{ kind: "complete" }`. */
  setPayload: (payload: OnboardingPayload | null) => void;
  /** The step holds typed values that « Passer » / « Retour » would drop (D15). */
  setDirty: (dirty: boolean) => void;
  /** For a step of several screens, or one with something to do before it is saved; `null` when it leaves. */
  setActions: (actions: StepActions | null) => void;
  /** Says `message` in the container's live region. */
  announce: (message: string) => void;
  /** The step shows another screen: back to the top, focus on its `h1` (as on a step change). */
  focusHeading: () => void;
}

/** What « Continuer » and « Retour » do on the screen a step shows. */
export interface StepActions {
  /**
   * Runs before « Continuer » saves the step (never before « Passer »). `false`: the step stays, on another screen or with
   * something missing. A thrown `StepError` shows in the message slot.
   */
  next: () => boolean | Promise<boolean>;
  /** « Retour » within the step; without it the button goes to the previous step. */
  back?: () => void;
  /** The primary action does not end the step: it reads « Continuer », also where the flow ends. */
  continues?: boolean;
}

/** Gives the container the actions of the screen that calls it, and takes them back with the screen. */
export function useStepActions(setActions: StepProps["setActions"], { next, back, continues }: StepActions): void {
  // The latest functions, registered once: a registration per render would render the container, then the step again.
  const latest = useRef({ next, back });
  latest.current = { next, back };
  const goesBack = back !== undefined;
  useEffect(() => {
    setActions({
      next: () => latest.current.next(),
      ...(goesBack && { back: () => latest.current.back?.() }),
      ...(continues !== undefined && { continues }),
    });
    return () => setActions(null);
  }, [setActions, goesBack, continues]);
}

/** `next` failed: `message` says why, under « Cette étape n’a pas pu être enregistrée. ». */
export class StepError extends Error {}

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
  /** A failed save puts the focus on the primary button, which is the retry (a step with no field to go back to). */
  retryOnFailure?: boolean;
  component: ComponentType<StepProps>;
  /** Around the whole flow while it holds this step: what must outlive the step's screen. */
  Provider?: ComponentType<{ children: ReactNode }>;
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
