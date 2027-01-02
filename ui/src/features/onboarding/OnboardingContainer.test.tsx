import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RestoreScreen } from "@/features/backup/RestoreScreen";
import { teardownTauriMocks } from "@/test/tauri";
import { SAVING_VISIBLE_AFTER_MS } from "./OnboardingContainer";
import { OnboardingGate } from "./OnboardingGate";
import { onboardingQueryKey } from "./query";
import { type Backend, deferred, info, makeState, mockOnboarding, renderWithClient } from "./testing";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const h1 = (name: string) => screen.findByRole("heading", { level: 1, name });
const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });

function renderFlow(backend: Backend = mockOnboarding()) {
  const view = renderWithClient(
    <OnboardingGate>
      <main>
        <h1 tabIndex={-1}>Tableau de bord</h1>
      </main>
    </OnboardingGate>,
  );
  return { backend, ...view };
}

/** The progress items' hidden labels, in order. */
const progress = () =>
  within(screen.getByRole("group", { name: "Progression de la configuration" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

describe("container: layout and progress", () => {
  it("names the main region, shows « Étape 1 sur 3 », and the welcome pied (no Retour)", async () => {
    renderFlow();
    const heading = await h1("Bienvenue dans Harvey");
    expect(screen.getByRole("main", { name: "Configuration de Harvey" })).toBeInTheDocument();
    expect(heading).toHaveAccessibleDescription("Étape 1 sur 3");
    expect(progress()).toEqual(["1Bienvenue, étape en cours", "2Profil du cabinet, à venir", "3Terminé, à venir"]);
    const actions = screen.getByRole("group", { name: "Actions de l’étape" });
    expect(
      within(actions)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Passer cette étape", "Continuer"]);
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it("resumes at the server's current step; past steps show completed or skipped", async () => {
    renderFlow(mockOnboarding(makeState([info("welcome", "skipped"), info("firm_profile"), info("done")])));
    const heading = await h1("Profil du cabinet");
    expect(heading).toHaveAccessibleDescription("Étape 2 sur 3");
    expect(progress()).toEqual(["Bienvenue, passée", "2Profil du cabinet, étape en cours", "3Terminé, à venir"]);
    const current = screen.getAllByRole("listitem")[1];
    expect(current).toHaveAttribute("aria-current", "step");
    expect(button("Retour")).toBeInTheDocument();
  });

  it("resumes at done when every other step is past", async () => {
    renderFlow(
      mockOnboarding(makeState([info("welcome", "completed"), info("firm_profile", "completed"), info("done")])),
    );
    await h1("Tout est en place");
    expect(progress()[0]).toBe("Bienvenue, terminée");
    expect(queryButton("Passer cette étape")).not.toBeInTheDocument();
    expect(button("Commencer")).toBeInTheDocument();
  });
});

describe("container: navigation", () => {
  it("Continuer completes the step and moves on, focus on the new h1", async () => {
    const user = userEvent.setup();
    const { backend } = renderFlow();
    await h1("Bienvenue dans Harvey");
    await user.click(button("Continuer"));
    const heading = await h1("Profil du cabinet");
    await waitFor(() => expect(heading).toHaveFocus());
    expect(backend.calls).toEqual([{ step: "welcome", payload: { kind: "complete" } }]);
    expect(progress()[0]).toBe("Bienvenue, terminée");
  });

  it("Passer sends skip and moves on; the skipped circle shows", async () => {
    const user = userEvent.setup();
    const { backend } = renderFlow();
    await h1("Bienvenue dans Harvey");
    await user.click(button("Passer cette étape"));
    await h1("Profil du cabinet");
    expect(backend.calls).toEqual([{ step: "welcome", payload: { kind: "skip" } }]);
    expect(progress()[0]).toBe("Bienvenue, passée");
  });

  it("Retour shows the previous step; a refetch never moves the step back", async () => {
    const user = userEvent.setup();
    const { backend, client } = renderFlow(
      mockOnboarding(makeState([info("welcome", "completed"), info("firm_profile"), info("done")])),
    );
    await h1("Profil du cabinet");
    await user.click(button("Retour"));
    await h1("Bienvenue dans Harvey");
    expect(queryButton("Retour")).not.toBeInTheDocument();
    await act(() => client.invalidateQueries({ queryKey: onboardingQueryKey }));
    await waitFor(() => expect(backend.reads).toBe(2));
    expect(screen.getByRole("heading", { level: 1, name: "Bienvenue dans Harvey" })).toBeInTheDocument();
    // Completing it again is allowed.
    await user.click(button("Continuer"));
    await h1("Profil du cabinet");
    expect(backend.calls).toEqual([{ step: "welcome", payload: { kind: "complete" } }]);
  });

  it("resets the body's scroll on a step change", async () => {
    const user = userEvent.setup();
    renderFlow();
    const heading = await h1("Bienvenue dans Harvey");
    const body = heading.closest(".overflow-y-auto") as HTMLElement;
    body.scrollTop = 120;
    await user.click(button("Continuer"));
    await h1("Profil du cabinet");
    expect(body.scrollTop).toBe(0);
  });
});

describe("container: keyboard", () => {
  it("↩ on the page continues on welcome; on a focused button it is the button's own", async () => {
    const user = userEvent.setup();
    const { backend } = renderFlow();
    await waitFor(async () => expect(await h1("Bienvenue dans Harvey")).toHaveFocus());
    await user.keyboard("{Enter}");
    await h1("Profil du cabinet");
    expect(backend.calls.at(-1)).toEqual({ step: "welcome", payload: { kind: "complete" } });
    await user.click(button("Retour"));
    await h1("Bienvenue dans Harvey");
    act(() => button("Passer cette étape").focus());
    await user.keyboard("{Enter}");
    await h1("Profil du cabinet");
    expect(backend.calls.at(-1)).toEqual({ step: "welcome", payload: { kind: "skip" } });
  });

  it("↩ in a profile field is inert; ⌘↩ continues from anywhere; ⌘[ goes back", async () => {
    const user = userEvent.setup();
    const { backend } = renderFlow(
      mockOnboarding(makeState([info("welcome", "completed"), info("firm_profile"), info("done")])),
    );
    await h1("Profil du cabinet");
    await user.click(screen.getByRole("textbox", { name: "Nom du cabinet" }));
    await user.keyboard("{Enter}");
    await act(async () => {});
    expect(backend.calls).toEqual([]);
    await user.keyboard("{Meta>}[BracketLeft]{/Meta}");
    await h1("Bienvenue dans Harvey");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await h1("Profil du cabinet");
    expect(backend.calls).toEqual([{ step: "welcome", payload: { kind: "complete" } }]);
  });

  it("under the restore screen (#66) no key moves or sends the step", async () => {
    const { backend } = renderFlow(
      mockOnboarding(makeState([info("welcome", "completed"), info("firm_profile"), info("done")])),
    );
    await h1("Profil du cabinet");
    renderWithClient(<RestoreScreen restart={false} />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "[", code: "BracketLeft", metaKey: true });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter", code: "Enter", metaKey: true });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter", code: "Enter" });
    await act(async () => {});
    expect(screen.getByRole("heading", { name: "Profil du cabinet", hidden: true })).toBeInTheDocument();
    expect(backend.calls).toEqual([]);
  });

  it("⌘[ does nothing on the first step; Échap does nothing", async () => {
    const user = userEvent.setup();
    const { backend } = renderFlow();
    await h1("Bienvenue dans Harvey");
    await user.keyboard("{Meta>}[BracketLeft]{/Meta}");
    await user.keyboard("{Escape}");
    await act(async () => {});
    expect(screen.getByRole("heading", { level: 1, name: "Bienvenue dans Harvey" })).toBeInTheDocument();
    expect(backend.calls).toEqual([]);
  });

  it("⌘, opens Réglages; the app's other chords are swallowed", async () => {
    const backend = mockOnboarding();
    const opened = vi.fn();
    backend.other.settings_window_open = (args) => {
      opened(args);
      return null;
    };
    renderFlow(backend);
    // The heading has focus once the container's effects (the shortcut listener among them) have run.
    const heading = await h1("Bienvenue dans Harvey");
    await waitFor(() => expect(heading).toHaveFocus());
    fireEvent.keyDown(window, { key: ",", code: "Comma", metaKey: true });
    await waitFor(() => expect(opened).toHaveBeenCalledWith({ section: null }), { timeout: 3000 });
    // ⌘K has no handler here: the keystroke is still taken from WebKit (no native menu) and does nothing.
    expect(fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true })).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("editor focus mode (#53) cannot start: ⇧⌘↩ is swallowed and is not ⌘↩; so are ⌘1…9, ⌘N and ⌃⌘S", async () => {
    const backend = mockOnboarding();
    renderFlow(backend);
    const heading = await h1("Bienvenue dans Harvey");
    await waitFor(() => expect(heading).toHaveFocus());
    // No editor is mounted behind the container, so no `focus_mode` handler exists; the chord is still taken.
    expect(fireEvent.keyDown(window, { key: "Enter", code: "Enter", metaKey: true, shiftKey: true })).toBe(false);
    expect(fireEvent.keyDown(window, { key: "1", code: "Digit1", metaKey: true })).toBe(false);
    expect(fireEvent.keyDown(window, { key: "n", code: "KeyN", metaKey: true })).toBe(false);
    expect(fireEvent.keyDown(window, { key: "s", code: "KeyS", metaKey: true, ctrlKey: true })).toBe(false);
    await act(async () => {});
    // None of them continued the step (only a plain ⌘↩ does) and nothing was sent.
    expect(screen.getByRole("heading", { level: 1, name: "Bienvenue dans Harvey" })).toBeInTheDocument();
    expect(backend.calls).toEqual([]);
  });
});

describe("container: saving and failures", () => {
  it("while a save runs the buttons are aria-disabled and ignore clicks; « Enregistrement… » after 400 ms", async () => {
    const user = userEvent.setup();
    const backend = mockOnboarding();
    const hold = deferred<unknown>();
    backend.answers = [
      async (call) => {
        await hold.promise;
        return applyComplete(backend, call);
      },
    ];
    renderFlow(backend);
    await h1("Bienvenue dans Harvey");
    await user.click(button("Continuer"));
    expect(button("Continuer")).toHaveAttribute("aria-disabled", "true");
    expect(button("Passer cette étape")).toHaveAttribute("aria-disabled", "true");
    expect(button("Continuer")).not.toBeDisabled();
    await user.click(button("Passer cette étape"));
    expect(backend.calls).toHaveLength(1);
    await act(() => new Promise((resolve) => setTimeout(resolve, SAVING_VISIBLE_AFTER_MS + 50)));
    expect(button("Enregistrement…")).toBeInTheDocument();
    hold.resolve(undefined);
    await h1("Profil du cabinet");
    expect(button("Continuer")).not.toHaveAttribute("aria-disabled");
  });

  it("a failed save shows the error slot, keeps the step and focus; the next Continuer retries", async () => {
    const user = userEvent.setup();
    const backend = mockOnboarding();
    backend.answers = [
      () => {
        throw { kind: "storage" };
      },
    ];
    renderFlow(backend);
    await h1("Bienvenue dans Harvey");
    await user.click(button("Continuer"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Cette étape n’a pas pu être enregistrée.");
    expect(alert).toHaveTextContent("L’enregistrement a échoué. Réessayez.");
    expect(button("Continuer")).toHaveFocus();
    expect(console.warn).toHaveBeenCalledWith("onboarding: welcome complete failed (storage)");
    await user.click(button("Continuer"));
    await h1("Profil du cabinet");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("an unexpected error (a wrong call) shows the generic sentence", async () => {
    const user = userEvent.setup();
    const backend = mockOnboarding();
    backend.answers = [
      () => {
        throw { kind: "validation", field: "step", key: "onboarding.step_unavailable" };
      },
    ];
    renderFlow(backend);
    await h1("Bienvenue dans Harvey");
    await user.click(button("Continuer"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Une erreur inattendue est survenue.");
  });
});

/** The default rule for a held answer. */
function applyComplete(backend: Backend, call: Parameters<Backend["answers"][number]>[0]) {
  return {
    ...backend.state,
    steps: backend.state.steps.map((s) => (s.step === call.step ? { ...s, state: "completed" as const } : s)),
    current: "firm_profile" as const,
  };
}
