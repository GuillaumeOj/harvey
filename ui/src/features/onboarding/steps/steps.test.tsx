import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileVaultStatus } from "@/bindings";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { EMPTY_PROFILE } from "@/test/firm";
import { teardownTauriMocks } from "@/test/tauri";
import { OnboardingGate } from "../OnboardingGate";
import { type Backend, info, makeState, mockOnboarding, renderWithClient } from "../testing";

/** Testing Library collapses every white space, NBSP included, before matching. */
const N = " ";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const h1 = (name: string) => screen.findByRole("heading", { level: 1, name });
const button = (name: string) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByRole("textbox", { name });

function renderFlow(backend: Backend) {
  return {
    backend,
    ...renderWithClient(
      <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
        <OnboardingGate>
          <main>
            <h1 tabIndex={-1}>Tableau de bord</h1>
          </main>
        </OnboardingGate>
      </BackupCommandsProvider>,
    ),
  };
}

describe("welcome", () => {
  const welcome = (filevault: FileVaultStatus) => renderFlow(mockOnboarding(makeState(undefined, { filevault })));

  it("shows the brand icon, the promise and the closing line", async () => {
    const view = welcome("active");
    await h1("Bienvenue dans Harvey");
    expect(screen.getByText("Vos données restent sur ce Mac.").tagName).toBe("STRONG");
    expect(screen.getByText(/Quelques réglages rapides vont suivre/)).toBeInTheDocument();
    const images = view.container.querySelectorAll("img");
    expect(images).toHaveLength(2);
    for (const img of images) expect(img).toHaveAttribute("alt", "");
  });

  it("FileVault active: the quiet reassurance", async () => {
    welcome("active");
    const group = await screen.findByRole("group", { name: "Le chiffrement du disque FileVault est activé." });
    expect(group).toHaveTextContent("Vos données sont protégées si votre Mac est perdu ou volé.");
  });

  it("FileVault inactive: the warning, its hidden prefix and the path; Continuer still works", async () => {
    const user = userEvent.setup();
    const { backend } = welcome("inactive");
    await h1("Bienvenue dans Harvey");
    const group = screen.getByRole("group", { name: /^Avertissement\s*:\s*FileVault n’est pas activé sur ce Mac\.$/ });
    expect(group).toHaveClass("bg-statut-attention-fond");
    const path = within(group).getByText(`Réglages Système${N}›${N}Confidentialité et sécurité${N}›${N}FileVault`);
    expect(path.tagName).toBe("STRONG");
    expect(group).toHaveTextContent(/Vous pouvez continuer sans l’activer\./);
    await user.click(button("Continuer"));
    await h1("Profil du cabinet");
    expect(backend.calls).toEqual([{ step: "welcome", payload: { kind: "complete" } }]);
  });

  it("FileVault unknown: the neutral notice", async () => {
    welcome("unknown");
    const group = await screen.findByRole("group", { name: "Harvey n’a pas pu vérifier l’état de FileVault." });
    expect(group).toHaveClass("bg-surface-surface");
    expect(group).toHaveTextContent(/assurez-vous qu’il est activé/);
  });
});

describe("firm profile", () => {
  const atProfile = () => mockOnboarding(makeState([info("welcome", "completed"), info("firm_profile"), info("done")]));

  it("shows its header once, then the #43 form", async () => {
    renderFlow(atProfile());
    await h1("Profil du cabinet");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(/Ces informations figurent sur vos factures/)).toBeInTheDocument();
    expect(field("Nom du cabinet")).toHaveValue("");
  });

  it("Continuer saves the typed fields once, against the shown version, and moves on", async () => {
    const user = userEvent.setup();
    const { backend } = renderFlow(atProfile());
    await h1("Profil du cabinet");
    await user.type(field("Nom du cabinet"), "Cabinet Martin");
    await user.click(button("Continuer"));
    await h1("Tout est en place");
    expect(backend.calls).toEqual([
      {
        step: "firm_profile",
        payload: {
          kind: "firm_profile",
          patch: { name: "Cabinet Martin" },
          expected_updated_at: EMPTY_PROFILE.updated_at,
        },
      },
    ]);
  });

  it("Continuer with nothing typed sends an empty patch; the server records it skipped", async () => {
    const user = userEvent.setup();
    const { backend } = renderFlow(atProfile());
    await h1("Profil du cabinet");
    await user.click(button("Continuer"));
    await h1("Presque terminé");
    expect(backend.calls[0]?.payload).toEqual({
      kind: "firm_profile",
      patch: {},
      expected_updated_at: EMPTY_PROFILE.updated_at,
    });
  });

  it("a validation error shows under its field, which takes focus; the step stays", async () => {
    const user = userEvent.setup();
    const backend = atProfile();
    backend.answers = [
      () => {
        throw { kind: "validation", field: "siren", key: "firm.siren_invalid" };
      },
    ];
    renderFlow(backend);
    await h1("Profil du cabinet");
    await user.type(field("SIREN"), "123");
    await user.click(button("Continuer"));
    await waitFor(() => expect(field("SIREN")).toHaveFocus());
    expect(field("SIREN")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/Ce SIREN n’est pas valide/)).toBeInTheDocument();
    expect(screen.getByText("1 champ à corriger")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Profil du cabinet" })).toBeInTheDocument();
  });

  it("a conflict refetches: the slot shows, typed values stay, untouched ones update, the retry uses the new version", async () => {
    const user = userEvent.setup();
    const backend = atProfile();
    const fresh = { ...EMPTY_PROFILE, city: "Lyon", updated_at: "2026-12-20T09:00:00.000Z" };
    backend.answers = [
      () => {
        backend.state = { ...backend.state, firm_profile: fresh };
        throw { kind: "conflict", key: "conflict.stale" };
      },
    ];
    renderFlow(backend);
    await h1("Profil du cabinet");
    await user.type(field("Nom du cabinet"), "Cabinet Martin");
    await user.click(button("Continuer"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Le profil du cabinet a été modifié entre-temps.");
    expect(alert).toHaveTextContent(/Vos saisies sont conservées/);
    await waitFor(() => expect(field("Ville")).toHaveValue("Lyon"));
    expect(field("Nom du cabinet")).toHaveValue("Cabinet Martin");
    await user.click(button("Continuer"));
    await h1("Tout est en place");
    expect(backend.calls[1]?.payload).toEqual({
      kind: "firm_profile",
      patch: { name: "Cabinet Martin" },
      expected_updated_at: fresh.updated_at,
    });
  });

  it("a dirty form: Passer and Retour say the values will be dropped; Passer sends skip only", async () => {
    const user = userEvent.setup();
    const { backend } = renderFlow(atProfile());
    await h1("Profil du cabinet");
    expect(button("Passer cette étape")).not.toHaveAccessibleDescription();
    await user.type(field("Barreau"), "Paris");
    const hint = "Les informations saisies ne seront pas enregistrées.";
    expect(button("Passer cette étape")).toHaveAccessibleDescription(hint);
    expect(button("Retour")).toHaveAccessibleDescription(hint);
    fireEvent.focus(button("Passer cette étape"));
    await user.hover(button("Passer cette étape"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(hint);
    await user.click(button("Passer cette étape"));
    await h1("Presque terminé");
    expect(backend.calls).toEqual([{ step: "firm_profile", payload: { kind: "skip" } }]);
  });

  it("back to the step shows the stored profile", async () => {
    const user = userEvent.setup();
    renderFlow(atProfile());
    await h1("Profil du cabinet");
    await user.type(field("Nom du cabinet"), "Cabinet Martin");
    await user.click(button("Continuer"));
    await h1("Tout est en place");
    await user.click(button("Retour"));
    await h1("Profil du cabinet");
    expect(field("Nom du cabinet")).toHaveValue("Cabinet Martin");
  });
});

describe("done", () => {
  const atDone = (steps: ReturnType<typeof info>[], filevault: FileVaultStatus = "active") => {
    const backend = mockOnboarding(makeState([...steps, info("done")], { filevault }));
    const opened = vi.fn();
    backend.other.settings_window_open = (args) => {
      opened(args);
      return null;
    };
    return { backend, opened };
  };

  it("nothing skipped: « Tout est en place » and no list", async () => {
    renderFlow(atDone([info("welcome", "skipped"), info("firm_profile", "completed")]).backend);
    await h1("Tout est en place");
    expect(screen.getByText(/Votre cabinet est prêt/)).toBeInTheDocument();
    expect(screen.queryByText("À compléter plus tard")).not.toBeInTheDocument();
  });

  it("one skipped: its row opens Réglages at its section and the step stays", async () => {
    const user = userEvent.setup();
    const { backend, opened } = atDone([info("welcome", "completed"), info("firm_profile", "skipped")]);
    renderFlow(backend);
    await h1("Presque terminé");
    expect(screen.getByText(/Il reste une étape que vous avez passée/)).toBeInTheDocument();
    const group = screen.getByRole("group", { name: "À compléter plus tard" });
    const rows = within(group).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(`Profil du cabinetRéglages${N}›${N}Général`);
    await user.click(within(group).getByRole("button", { name: "Ouvrir Réglages, section Général" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith({ section: "general" }));
    expect(screen.getByRole("heading", { level: 1, name: "Presque terminé" })).toBeInTheDocument();
  });

  it("several skipped, in step order, plural lead; a satisfied skip is not listed", async () => {
    const { backend } = atDone([
      info("welcome", "skipped"),
      info("firm_profile", "skipped"),
      info("backup", "skipped"),
      info("calendar", "completed"),
      info("numbering", "skipped"),
    ]);
    renderFlow(backend);
    await h1("Presque terminé");
    expect(screen.getByText(/Il reste 3 étapes que vous avez passées/)).toBeInTheDocument();
    const rows = within(screen.getByRole("group", { name: "À compléter plus tard" })).getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector(".corps-fort")?.textContent)).toEqual([
      "Profil du cabinet",
      "Sauvegarde",
      "Numérotation des dossiers",
    ]);
    cleanup();
    renderFlow(atDone([info("firm_profile", "skipped", false)]).backend);
    await h1("Tout est en place");
  });

  it("FileVault inactive adds the reminder row above the summary; unknown does not", async () => {
    renderFlow(atDone([info("firm_profile", "skipped")], "inactive").backend);
    await h1("Presque terminé");
    const row = screen.getByText(`Rappel${N}: FileVault n’est pas activé sur ce Mac.`);
    const list = screen.getByRole("group", { name: "À compléter plus tard" });
    expect(row.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
    renderFlow(atDone([info("firm_profile", "skipped")], "unknown").backend);
    await h1("Presque terminé");
    expect(screen.queryByText(/Rappel/)).not.toBeInTheDocument();
  });

  it("↩ on the page is « Commencer »; a failure keeps the step with the slot", async () => {
    const user = userEvent.setup();
    const { backend } = atDone([info("welcome", "completed"), info("firm_profile", "completed")]);
    backend.answers = [
      () => {
        throw { kind: "maintenance" };
      },
    ];
    renderFlow(backend);
    await waitFor(async () => expect(await h1("Tout est en place")).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Harvey est en maintenance.");
    await act(async () => {});
    expect(backend.calls).toEqual([{ step: "done", payload: { kind: "complete" } }]);
  });
});
