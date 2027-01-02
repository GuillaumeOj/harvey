import { mockIPC } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CalendarClockIcon, HashIcon } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useShortcutHandler, useShortcutListener } from "@/app/shortcuts";
import { teardownTauriMocks, unmount } from "@/test/tauri";
import { OnboardingGate } from "./OnboardingGate";
import { registerOnboardingStep, type StepProps } from "./registry";
import { info, makeState, mockOnboarding, renderWithClient } from "./testing";

function App() {
  return (
    <main>
      <h1 tabIndex={-1}>Tableau de bord</h1>
    </main>
  );
}

/** What the shell and a mounted `FocusMode` do: the one keydown listener and the page-scoped `⇧⌘↩` handler. */
function AppWithEditor({ onToggle }: { onToggle: () => void }) {
  useShortcutListener();
  useShortcutHandler("focus_mode", onToggle, "page");
  return <App />;
}

const renderGate = () => renderWithClient(<OnboardingGate>{<App />}</OnboardingGate>);
const app = () => screen.queryByRole("heading", { name: "Tableau de bord" });
const container = () => screen.queryByRole("main", { name: "Configuration de Harvey" });

/** A later step (#102 calendar, #72 numbering) as a fixture: the one registration a new step needs on the UI side. */
function FixtureStep({ Heading }: StepProps) {
  return <Heading>Agenda de test</Heading>;
}
let removers: (() => void)[] = [];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  removers = [
    registerOnboardingStep({
      id: "calendar",
      labelKey: "onboarding.step.calendar.label",
      summaryKey: "onboarding.step.calendar.summary",
      icon: CalendarClockIcon,
      component: FixtureStep,
    }),
    registerOnboardingStep({
      id: "numbering",
      labelKey: "onboarding.step.numbering.label",
      summaryKey: "onboarding.step.numbering.summary",
      icon: HashIcon,
      component: FixtureStep,
    }),
  ];
});
afterEach(async () => {
  unmount();
  for (const remove of removers) remove();
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const COMPLETED = [info("welcome", "completed"), info("firm_profile", "completed"), info("done", "completed")];

describe("OnboardingGate", () => {
  it("shows only the window background until the state answers", () => {
    // The read never answers: neither the app nor the container is drawn.
    mockIPC(() => new Promise(() => {}));
    const view = renderGate();
    expect(app()).not.toBeInTheDocument();
    expect(container()).not.toBeInTheDocument();
    expect(view.container.firstElementChild).toHaveClass("bg-background");
  });

  it("first run: the container instead of the app, at the welcome step", async () => {
    mockOnboarding();
    renderGate();
    expect(await screen.findByRole("heading", { level: 1, name: "Bienvenue dans Harvey" })).toBeInTheDocument();
    expect(container()).toBeInTheDocument();
    expect(app()).not.toBeInTheDocument();
  });

  it("none: the app, with no prompt", async () => {
    mockOnboarding(makeState(COMPLETED));
    renderGate();
    expect(await screen.findByRole("heading", { name: "Tableau de bord" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("a failed read shows the app and logs the kind only", async () => {
    const backend = mockOnboarding();
    backend.readError = { kind: "storage" };
    renderGate();
    expect(await screen.findByRole("heading", { name: "Tableau de bord" })).toBeInTheDocument();
    expect(console.warn).toHaveBeenCalledWith("onboarding: state failed (storage), showing the app");
  });

  it("first run with no registered step at all shows the app", async () => {
    for (const remove of removers) remove();
    mockOnboarding(makeState([info("calendar")]));
    renderGate();
    expect(await screen.findByRole("heading", { name: "Tableau de bord" })).toBeInTheDocument();
    expect(console.warn).toHaveBeenCalledWith("onboarding: no component for step calendar");
  });

  it("runs the whole flow, then shows the app with focus on its h1", async () => {
    const user = userEvent.setup();
    const backend = mockOnboarding();
    renderGate();
    await screen.findByRole("heading", { level: 1, name: "Bienvenue dans Harvey" });
    await user.click(screen.getByRole("button", { name: "Continuer" }));
    await screen.findByRole("heading", { level: 1, name: "Profil du cabinet" });
    await user.click(screen.getByRole("button", { name: "Passer cette étape" }));
    await screen.findByRole("heading", { level: 1, name: "Presque terminé" });
    await user.click(screen.getByRole("button", { name: "Commencer" }));
    await waitFor(() => expect(app()).toHaveFocus());
    expect(container()).not.toBeInTheDocument();
    expect(backend.calls.map((c) => [c.step, c.payload.kind])).toEqual([
      ["welcome", "complete"],
      ["firm_profile", "skip"],
      ["done", "complete"],
    ]);
  });
});

describe("new steps prompt", () => {
  const newSteps = (...steps: Parameters<typeof info>[0][]) =>
    makeState([
      info("welcome", "completed"),
      info("firm_profile", "completed"),
      ...steps.map((s) => info(s)),
      info("done", "completed"),
    ]);

  it("shows the app with the dialog listing the new step, focus on « Configurer maintenant »", async () => {
    mockOnboarding(newSteps("calendar"));
    renderGate();
    const dialog = await screen.findByRole("dialog", { name: "Nouvelles étapes de configuration" });
    // The app stays behind the modal (hidden from the accessibility tree while it is open).
    expect(screen.getByText("Tableau de bord")).toBeInTheDocument();
    expect(dialog).toHaveAccessibleDescription(/Cette version de Harvey ajoute une étape de configuration/);
    expect(within(dialog).getByText("Agenda")).toBeInTheDocument();
    expect(within(dialog).getByText(/Connectez votre agenda/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Fermer" })).not.toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Configurer maintenant" })).toHaveFocus());
  });

  it("uses the plural lead for two steps", async () => {
    mockOnboarding(newSteps("calendar", "numbering"));
    renderGate();
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleDescription(/ajoute 2 étapes de configuration/);
  });

  it("« Configurer maintenant »: the container with only the new step, « Étape 1 sur 1 » and « Terminer »", async () => {
    const user = userEvent.setup();
    const backend = mockOnboarding(newSteps("calendar"));
    renderGate();
    await user.click(await screen.findByRole("button", { name: "Configurer maintenant" }));
    const heading = await screen.findByRole("heading", { level: 1, name: "Agenda de test" });
    expect(heading).toHaveAccessibleDescription("Étape 1 sur 1");
    expect(app()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retour" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Passer cette étape" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Terminer" }));
    await waitFor(() => expect(app()).toHaveFocus());
    expect(backend.calls).toEqual([{ step: "calendar", payload: { kind: "complete" } }]);
  });

  it("« Plus tard » skips every new step and closes; focus goes to the app h1", async () => {
    const user = userEvent.setup();
    const backend = mockOnboarding(newSteps("calendar", "numbering"));
    renderGate();
    await user.click(await screen.findByRole("button", { name: "Plus tard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(backend.calls).toEqual([
      { step: "calendar", payload: { kind: "skip" } },
      { step: "numbering", payload: { kind: "skip" } },
    ]);
    await waitFor(() => expect(app()).toHaveFocus());
  });

  it("Échap is « Plus tard »", async () => {
    const user = userEvent.setup();
    const backend = mockOnboarding(newSteps("calendar"));
    renderGate();
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(backend.calls).toEqual([{ step: "calendar", payload: { kind: "skip" } }]);
  });

  it("focus mode (#53) cannot start from behind the dialog, and Échap stays « Plus tard »", async () => {
    const user = userEvent.setup();
    const toggled = vi.fn();
    const backend = mockOnboarding(newSteps("calendar"));
    renderWithClient(
      <OnboardingGate>
        <AppWithEditor onToggle={toggled} />
      </OnboardingGate>,
    );
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Configurer maintenant" })).toHaveFocus());
    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
    expect(toggled).not.toHaveBeenCalled();
    // The dialog kept the focus and the key did not press its focused button either.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(backend.calls).toEqual([]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(backend.calls).toEqual([{ step: "calendar", payload: { kind: "skip" } }]);
    // Closed: the handler is live again.
    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
    expect(toggled).toHaveBeenCalledTimes(1);
  });

  it("a failed skip keeps the dialog with the error slot; the retry goes on", async () => {
    const user = userEvent.setup();
    const backend = mockOnboarding(newSteps("calendar", "numbering"));
    backend.answers = [
      (call) => {
        backend.state = { ...backend.state };
        return mockSkip(backend.state, call.step);
      },
      () => {
        throw { kind: "storage" };
      },
    ];
    renderGate();
    await user.click(await screen.findByRole("button", { name: "Plus tard" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Les étapes n’ont pas pu être mises de côté.");
    expect(alert).toHaveTextContent("L’enregistrement a échoué. Réessayez.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Plus tard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The retry sends both again: the first is a no-op on the server (skip never downgrades, keeps its `at`).
    expect(backend.calls.map((c) => c.step)).toEqual(["calendar", "numbering", "calendar", "numbering"]);
  });

  it("a new-steps state whose pending steps have no component shows the app, no prompt", async () => {
    for (const remove of removers) remove();
    mockOnboarding(newSteps("calendar"));
    renderGate();
    expect(await screen.findByRole("heading", { name: "Tableau de bord" })).toBeInTheDocument();
    await act(async () => {});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

function mockSkip(state: ReturnType<typeof makeState>, step: string) {
  return {
    ...state,
    steps: state.steps.map((s) => (s.step === step ? { ...s, state: "skipped" as const, needs_attention: true } : s)),
  };
}
