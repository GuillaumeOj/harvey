/**
 * Test helpers for the onboarding: a state builder, a small backend that applies `onboarding_complete_step` like the
 * Rust service (api-contract.md rules), and a render under a query client that does not retry.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import type {
  FileVaultStatus,
  FirmProfile_Serialize as FirmProfile,
  OnboardingStep,
  OnboardingStepInfo_Serialize as OnboardingStepInfo,
  SettingsSection,
  StepState,
} from "@/bindings";
import { t } from "@/i18n";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { EMPTY_PROFILE } from "@/test/firm";
import { OnboardingGate } from "./OnboardingGate";
import type { OnboardingPayload, OnboardingState } from "./query";

const SECTION: Partial<Record<OnboardingStep, SettingsSection>> = {
  firm_profile: "general",
  backup: "backup",
  calendar: "calendar",
  numbering: "numbering",
};

export function info(step: OnboardingStep, state: StepState = "pending", needs?: boolean): OnboardingStepInfo {
  const section = SECTION[step] ?? null;
  return {
    step,
    state,
    settings_section: section,
    needs_attention: needs ?? (state === "skipped" && section !== null),
  };
}

/** A state with `steps` (default: the M1 flow, all pending); `current` and `reminder` derived as the server does. */
export function makeState(
  steps: OnboardingStepInfo[] = [info("welcome"), info("firm_profile"), info("done")],
  extra: Partial<OnboardingState> = {},
): OnboardingState {
  const current = steps.find((s) => s.state === "pending")?.step ?? "done";
  const finished = steps.find((s) => s.step === "done")?.state === "completed";
  const mode = finished ? (steps.some((s) => s.state === "pending") ? "new_steps" : "none") : "first_run";
  return {
    mode,
    steps,
    current,
    filevault: "active" satisfies FileVaultStatus,
    reminder: mode === "none" ? steps.filter((s) => s.needs_attention).map((s) => s.step) : [],
    firm_profile: steps.some((s) => s.step === "firm_profile") ? EMPTY_PROFILE : null,
    numbering: null,
    ...extra,
  };
}

export interface Call {
  step: OnboardingStep;
  payload: OnboardingPayload;
}

export interface Backend {
  state: OnboardingState;
  calls: Call[];
  reads: number;
  /** Answers of the next writes, in order: return a state, or throw an `AppError`. Empty: apply the rules. */
  answers: ((call: Call) => unknown)[];
  /** Other commands, by name. */
  other: Record<string, (args: unknown) => unknown>;
  /** `onboarding_state` throws this when set. */
  readError: unknown;
}

const withState = (s: OnboardingStepInfo, state: StepState): OnboardingStepInfo => ({
  ...s,
  state,
  needs_attention: state === "skipped" && s.settings_section !== null,
});

/** The service's rules: skip never downgrades, a firm profile without a name is recorded skipped, done ends it. */
export function apply(state: OnboardingState, { step, payload }: Call): OnboardingState {
  let profile: FirmProfile | null = state.firm_profile;
  let steps = state.steps.map((s) => {
    if (s.step !== step) return s;
    if (payload.kind === "skip") return s.state === "completed" ? s : withState(s, "skipped");
    if (payload.kind === "firm_profile" && profile) {
      if (payload.expected_updated_at !== profile.updated_at && Object.keys(payload.patch).length > 0) {
        throw { kind: "conflict", key: "conflict.stale" };
      }
      profile = { ...profile, ...payload.patch, updated_at: "2026-12-21T10:00:00.000Z" } as FirmProfile;
      return withState(s, profile.name ? "completed" : s.state === "completed" ? "completed" : "skipped");
    }
    return withState(s, "completed");
  });
  if (step === "done") steps = steps.map((s) => (s.state === "pending" ? withState(s, "skipped") : s));
  const next = makeState(steps, {
    filevault: state.filevault,
    firm_profile: profile,
    numbering: state.numbering,
  });
  return next;
}

/** Mocks the onboarding commands against a live `Backend`; returns it. */
export function mockOnboarding(initial: OnboardingState = makeState()): Backend {
  const backend: Backend = {
    state: initial,
    calls: [],
    reads: 0,
    answers: [],
    other: {},
    readError: null,
  };
  mockIPC(
    async (cmd, args) => {
      if (cmd === "onboarding_state") {
        backend.reads += 1;
        if (backend.readError) throw backend.readError;
        return backend.state;
      }
      if (cmd === "onboarding_complete_step") {
        const call = args as unknown as Call;
        backend.calls.push(call);
        const answer = backend.answers.shift();
        backend.state = answer ? ((await answer(call)) as OnboardingState) : apply(backend.state, call);
        return backend.state;
      }
      if (cmd === "onboarding_dismiss_reminder") {
        backend.state = { ...backend.state, reminder: [] };
        return backend.state;
      }
      const handler = backend.other[cmd];
      return handler ? handler(args) : null;
    },
    { shouldMockEvents: true },
  );
  return backend;
}

/** Renders `ui` under a query client with retries off. */
export function renderWithClient(
  ui: ReactElement,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return { client, ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>) };
}

export { deferred } from "@/test/autosave";

/** The gate over a stand-in dashboard, against `backend`. */
export function renderGate(backend: Backend) {
  return {
    backend,
    ...renderWithClient(
      <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
        <OnboardingGate>
          <main>
            <h1 tabIndex={-1}>{t("dashboard.title")}</h1>
          </main>
        </OnboardingGate>
      </BackupCommandsProvider>,
    ),
  };
}
