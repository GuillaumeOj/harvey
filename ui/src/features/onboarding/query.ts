import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type {
  OnboardingPayload_Deserialize as OnboardingPayload,
  OnboardingState_Serialize as OnboardingState,
  OnboardingStep,
} from "@/bindings";
import { appErrorOf } from "@/lib/errors";
import { commands, type IpcError, unwrap } from "@/lib/ipc";
import { DERIVED } from "@/lib/query/entityEvents";

export type { OnboardingPayload, OnboardingState };

/** `entity_changed` for what the state derives from (below) invalidates this root. */
export const onboardingQueryKey = ["onboarding"] as const;

// `onboarding_state` derives from the onboarding keys (`settings`), the firm profile, and the matter numbering: its
// scheme, and its counters, which a new matter moves without an event of their own (api-contract.md of #46 and #72).
// Idempotent: a re-evaluated module (HMR) must not list the root twice.
for (const entity of ["settings", "firm_profile", "numbering_scheme", "numbering_counter", "matter"]) {
  const roots = DERIVED[entity] ?? [];
  if (!roots.includes("onboarding")) DERIVED[entity] = [...roots, "onboarding"];
}

/**
 * `onboarding_state`. No retry: the gate must never wait on it (spec 8, a failure shows the app). Never stale by
 * time: every stored input invalidates it through `entity_changed`; FileVault, which has no event, only shows on a
 * first run, read fresh by the gate.
 */
export const onboardingQuery = queryOptions<OnboardingState, IpcError>({
  queryKey: onboardingQueryKey,
  queryFn: () => unwrap(commands.onboardingState()),
  retry: false,
  staleTime: Number.POSITIVE_INFINITY,
});

/** The kind of a failure, for logs: never a value (spec 13). */
export const kindOf = (error: unknown): string => appErrorOf(error)?.kind ?? "internal";

/**
 * The onboarding writes. Each answer is the fresh state and replaces the cache; a `Conflict` refetches it, so the
 * profile form receives the stored version and keeps the typed values. Failures are logged by step and kind only.
 */
export function useOnboardingActions() {
  const client = useQueryClient();
  const settle = useCallback(
    (promise: Promise<OnboardingState>, what: string) =>
      promise.then(
        async (state) => {
          // A refetch still in flight (an `entity_changed` of an earlier write) may have read the state before this
          // write; cancel it so it cannot put the older state back over this answer.
          await client.cancelQueries({ queryKey: onboardingQueryKey });
          client.setQueryData(onboardingQueryKey, state);
          return state;
        },
        (error: unknown) => {
          const kind = kindOf(error);
          console.warn(`onboarding: ${what} failed (${kind})`);
          if (kind === "conflict") void client.invalidateQueries({ queryKey: onboardingQueryKey });
          throw error;
        },
      ),
    [client],
  );
  const completeStep = useCallback(
    (step: OnboardingStep, payload: OnboardingPayload) =>
      settle(unwrap(commands.onboardingCompleteStep(step, payload)), `${step} ${payload.kind}`),
    [settle],
  );
  const dismissReminder = useCallback(
    () => settle(unwrap(commands.onboardingDismissReminder()), "dismiss reminder"),
    [settle],
  );
  return { completeStep, dismissReminder };
}
