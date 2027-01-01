import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NumberingPresetId } from "@/bindings";
import { payload, renderDashboard } from "@/features/dashboard/testing";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { PRESETS } from "@/test/numbering";
import { teardownTauriMocks } from "@/test/tauri";
import { OnboardingGate } from "../OnboardingGate";
import { type Backend, info, makeState, mockOnboarding, renderWithClient } from "../testing";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.useRealTimers();
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const CUSTOM = "{YY}-{AREA}-{SEQ:4}";

const atStep = (current: NumberingPresetId | null = "year") =>
  mockOnboarding(
    makeState([info("welcome", "completed"), info("numbering"), info("done")], {
      numbering: { presets: PRESETS, current, pattern: current ? "{YYYY}-{SEQ:4}" : CUSTOM },
    }),
  );

function renderFlow(backend: Backend) {
  const user = userEvent.setup();
  const view = renderWithClient(
    <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
      <OnboardingGate>
        <main>
          <h1 tabIndex={-1}>Tableau de bord</h1>
        </main>
      </OnboardingGate>
    </BackupCommandsProvider>,
  );
  return { user, backend, ...view };
}

async function open(current?: NumberingPresetId | null) {
  const view = renderFlow(atStep(current));
  await screen.findByRole("heading", { level: 1, name: "Numérotation des dossiers" });
  return view;
}

const button = (name: string) => screen.getByRole("button", { name });
const radio = (name: string) => within(screen.getByRole("radiogroup", { name: "Format" })).getByRole("radio", { name });
const checked = () => screen.queryAllByRole("radio", { checked: true });
const sent = (preset: NumberingPresetId | null) => ({ step: "numbering", payload: { kind: "numbering", preset } });

describe("onboarding numbering step", () => {
  it("shows the three presets with their example, the one in force selected", async () => {
    const { container } = await open("short_year");
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(radio("Format court")).toBeChecked();
    expect(radio("Année et numéro")).toHaveAccessibleDescription(/^Repart à 1 chaque année\. Exemple\s: 2027-0042$/);
    expect(radio("Domaine et année")).toHaveAccessibleDescription(
      /Utilise le code du domaine d’activité.*Exemple\s: FAM-2027-001/,
    );
    expect(screen.queryByText("Votre format actuel")).toBeNull();
    expect((await axe.run(container, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
  });

  it("reads the examples again when the local day changes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 31, 23, 59, 50) });
    const { backend } = await open();
    const reads = backend.reads;
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(backend.reads).toBeGreaterThan(reads));
  });

  it("« Continuer » sends the preset in force", async () => {
    const { user, backend } = await open();
    await user.click(button("Continuer"));
    await waitFor(() => expect(backend.calls).toEqual([sent("year")]));
  });

  it("sends the preset picked, by its row or with the arrows", async () => {
    const { user, backend } = await open();
    await user.click(screen.getByText("27/042"));
    expect(radio("Format court")).toBeChecked();
    await user.keyboard("{ArrowDown>}");
    await user.keyboard("{/ArrowDown}");
    await waitFor(() => expect(radio("Domaine et année")).toBeChecked());
    await user.click(button("Continuer"));
    await waitFor(() => expect(backend.calls).toEqual([sent("area_year")]));
  });

  it("« Passer cette étape » changes nothing", async () => {
    const { user, backend } = await open();
    await user.click(radio("Format court"));
    await user.click(button("Passer cette étape"));
    await waitFor(() => expect(backend.calls).toEqual([{ step: "numbering", payload: { kind: "skip" } }]));
  });

  it("is dirty only with another selection than the first", async () => {
    const { user } = await open();
    const hint = () => button("Passer cette étape").getAttribute("aria-describedby");
    expect(hint()).toBeNull();
    await user.click(radio("Format court"));
    expect(hint()).not.toBeNull();
    await user.click(radio("Année et numéro"));
    expect(hint()).toBeNull();
  });

  it("keeps a custom format unless a preset is picked", async () => {
    const { user, backend } = await open(null);
    expect(screen.getByText(CUSTOM)).toBeInTheDocument();
    expect(screen.getByText("Continuer le conserve.")).toBeInTheDocument();
    expect(checked()).toEqual([]);
    await user.click(radio("Format court"));
    expect(screen.getByText("Continuer remplacera ce format.")).toBeInTheDocument();
    await user.click(button("Conserver mon format actuel"));
    expect(checked()).toEqual([]);
    expect(radio("Année et numéro")).toHaveFocus();
    await user.click(button("Continuer"));
    await waitFor(() => expect(backend.calls).toEqual([sent(null)]));
  });

  it("names « Terminer » when it is the only new step", async () => {
    renderFlow(
      mockOnboarding(
        makeState([info("welcome", "completed"), info("numbering"), info("done", "completed")], {
          numbering: { presets: PRESETS, current: null, pattern: CUSTOM },
        }),
      ),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Configurer maintenant" }));
    expect(await screen.findByText("Terminer le conserve.")).toBeInTheDocument();
    expect(button("Terminer")).toBeInTheDocument();
  });

  it("keeps the selection after a failed save, with the focus on « Continuer »", async () => {
    const { user, backend } = await open();
    backend.answers.push(() => {
      throw { kind: "maintenance", key: "error.maintenance" };
    });
    await user.click(radio("Format court"));
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Cette étape n’a pas pu être enregistrée.");
    expect(radio("Format court")).toBeChecked();
    expect(button("Continuer")).toHaveFocus();
  });

  it("once it has its screen, a finished onboarding can skip it and see its reminders again", async () => {
    const backend = mockOnboarding(
      makeState(
        [info("welcome", "completed"), info("firm_profile", "skipped"), info("numbering"), info("done", "completed")],
        { numbering: { presets: PRESETS, current: "year", pattern: "{YYYY}-{SEQ:4}" } },
      ),
    );
    const first = renderFlow(backend);
    await first.user.click(await screen.findByRole("button", { name: "Plus tard" }));
    await waitFor(() => expect(backend.state.mode).toBe("none"));
    expect(backend.calls).toEqual([{ step: "numbering", payload: { kind: "skip" } }]);
    first.unmount();
    backend.other.dashboard_get = () => payload();

    renderDashboard();
    const banner = await screen.findByRole("group", { name: "Terminer la configuration" });
    expect(within(banner).getByText("Renseigner le profil du cabinet")).toBeInTheDocument();
  });
});
