import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FirmProfile_Serialize as FirmProfile } from "@/bindings";
import { AnnounceContext } from "@/components/ui-kit/announce";
import { SAVED_FADE_MS, SAVED_VISIBLE_MS } from "@/components/ui-kit/form/saveTiming";
import { events } from "@/lib/ipc";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { EMPTY_PROFILE, FILLED_PROFILE } from "@/test/firm";
import { teardownTauriMocks } from "@/test/tauri";
import { MaintenanceContext } from "../context";
import { SAVING_VISIBLE_AFTER_MS } from "../firm/FirmProfileForm";
import { DEBOUNCE_MS } from "../SettingRow";
import { renderSettings } from "../testing";
import { General } from "./General";

const N = "\u00a0";

interface Update {
  patch: Record<string, string>;
  expectedUpdatedAt: string;
}

let stored: FirmProfile;
let updates: Update[];
let gets: number;
/** The answer of the next updates, in order; an empty queue merges the patch like the backend. */
let answers: ((update: Update) => unknown)[];
let version: number;
/** The stored identity-fields setting, its writes, and the failure of the next one. */
let identityFields: boolean;
let settingWrites: unknown[];
let settingFailure: unknown;

/** The backend's merge: "" clears, a newer `updated_at` only when something changed. */
function merge({ patch, expectedUpdatedAt }: Update): FirmProfile {
  if (expectedUpdatedAt !== stored.updated_at) throw { kind: "conflict", key: "conflict.stale" };
  const next = { ...stored } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) next[key] = value === "" ? null : value;
  const changed = Object.keys(patch).some((key) => next[key] !== (stored as Record<string, unknown>)[key]);
  if (!changed) return stored;
  version += 1;
  stored = { ...(next as FirmProfile), updated_at: `2026-12-21T10:00:0${version}.000Z` };
  return stored;
}

beforeEach(() => {
  stored = FILLED_PROFILE;
  updates = [];
  gets = 0;
  answers = [];
  version = 0;
  identityFields = false;
  settingWrites = [];
  settingFailure = undefined;
  mockIPC(
    (cmd, args) => {
      if (cmd === "settings_get") return { "contacts.person_identity_fields_enabled": identityFields };
      if (cmd === "settings_update") {
        settingWrites.push(args);
        if (settingFailure) throw settingFailure;
        identityFields = (args as { value: boolean }).value;
        return null;
      }
      if (cmd === "firm_profile_get") {
        gets += 1;
        return stored;
      }
      if (cmd === "firm_profile_update") {
        const update = args as unknown as Update;
        updates.push(update);
        const answer = answers.shift();
        return answer ? answer(update) : merge(update);
      }
    },
    { shouldMockEvents: true },
  );
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.useRealTimers();
});

const throwing = (error: unknown) => () => {
  throw error;
};

function renderGeneral({
  announce = () => {},
  maintenance = { active: false, markActive: () => {} },
}: {
  announce?: (message: string) => void;
  maintenance?: { active: boolean; markActive: () => void };
} = {}) {
  const ui = (m: typeof maintenance) => (
    <MaintenanceContext value={m}>
      <AnnounceContext value={announce}>
        <General />
        <button type="button">Ailleurs</button>
      </AnnounceContext>
    </MaintenanceContext>
  );
  const view = renderSettings(ui(maintenance));
  return { ...view, setMaintenance: (m: typeof maintenance) => view.rerender(ui(m)) };
}

/** The section under the window's `entity_changed` listener, as `SettingsApp` mounts it. */
function WithEvents() {
  useEntityChangedInvalidation();
  return <General />;
}

const field = (name: string) => screen.getByRole("textbox", { name });
const ready = () => screen.findByRole("textbox", { name: "Nom du cabinet" });

/** A paste: React reads `inputType` off the native event, which `fireEvent.change` cannot set. */
function paste(input: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
}

/** Replaces the text of a field the way typing does (one change event). */
const typeInto = (name: string, text: string) => fireEvent.change(field(name), { target: { value: text } });

describe("Général: display", () => {
  it("shows the skeleton, then the empty profile with its placeholders and « France »", async () => {
    stored = EMPTY_PROFILE;
    renderGeneral();
    // One for the profile cards, one for the contacts switch.
    expect(screen.getAllByText("Chargement des réglages")).toHaveLength(2);
    expect(screen.getByText(/Les informations du cabinet figurent sur vos factures/)).toBeInTheDocument();
    await ready();
    expect(screen.getByRole("group", { name: "Cabinet" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Adresse" })).toBeInTheDocument();
    const identifiers = screen.getByRole("group", { name: "Identifiants" });
    expect(identifiers).toHaveAccessibleDescription(/Ces trois numéros sont vérifiés ensemble/);
    expect(field("Nom du cabinet")).toHaveValue("");
    expect(field("Nom du cabinet")).toHaveAttribute("placeholder", "Cabinet Martin & Associés");
    expect(field("Nom du cabinet")).toHaveAccessibleDescription("Tel qu’il doit apparaître sur vos factures.");
    expect(field("SIREN")).toHaveAttribute("placeholder", "123 456 789");
    const country = field("Pays");
    expect(country).toHaveValue("France");
    expect(country).toHaveAttribute("readonly");
    expect(country).toHaveAttribute("aria-readonly", "true");
    expect(screen.queryByText("(facultatif)")).toBeNull();
    expect(screen.queryByText("Enregistré")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a filled profile, identifiers grouped with no-break spaces", async () => {
    renderGeneral();
    await ready();
    expect(field("Nom du cabinet")).toHaveValue("Cabinet Martin & Associés");
    expect(field("Barreau")).toHaveValue("Paris");
    expect(field("Adresse")).toHaveValue("12 rue des Archives");
    expect(field("Complément d’adresse")).toHaveValue("");
    expect(field("Code postal")).toHaveValue("75003");
    expect(field("Ville")).toHaveValue("Paris");
    expect(field("SIREN")).toHaveValue(`732${N}829${N}320`);
    expect(field("SIRET")).toHaveValue(`732${N}829${N}320${N}00074`);
    expect(field("N° de TVA intracommunautaire")).toHaveValue(`FR44${N}732${N}829${N}320`);
  });

  it("shows the counter from 80 % of the limit and blocks typing past it", async () => {
    renderGeneral();
    await ready();
    typeInto("Ville", "x".repeat(80));
    expect(screen.getByText("80 / 100")).toBeInTheDocument();
    typeInto("Ville", "x".repeat(101));
    expect(field("Ville")).toHaveValue("x".repeat(80));
  });
});

describe("Général: autosave", () => {
  it("saves a text field 600 ms after the last keystroke, with only that field, then shows « Enregistré »", async () => {
    const announce = vi.fn();
    renderGeneral({ announce });
    await ready();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    typeInto("Barreau", "Lyo");
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100));
    typeInto("Barreau", "Lyon");
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100));
    expect(updates).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(200));
    await waitFor(() =>
      expect(updates).toEqual([{ patch: { bar: "Lyon" }, expectedUpdatedAt: FILLED_PROFILE.updated_at }]),
    );
    const saved = await screen.findByText("Enregistré");
    expect(saved.closest("[aria-hidden]")).not.toBeNull();
    expect(announce).toHaveBeenCalledWith(`Barreau${N}: enregistré`);
    // Real time also runs (`shouldAdvanceTime`): check the ends of the 2 s window, not the 150 ms fade itself.
    await act(() => vi.advanceTimersByTimeAsync(SAVED_VISIBLE_MS - 500));
    expect(screen.getByText("Enregistré").closest("span")).not.toHaveClass("opacity-0");
    await act(() => vi.advanceTimersByTimeAsync(500 + SAVED_FADE_MS + 1));
    expect(screen.queryByText("Enregistré")).toBeNull();
  });

  it('saves at once on blur and on ↩, trims, and sends "" to clear', async () => {
    renderGeneral();
    await ready();
    typeInto("Ville", "  Lyon ");
    fireEvent.blur(field("Ville"));
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0]?.patch).toEqual({ city: "Lyon" });
    expect(field("Ville")).toHaveValue("Lyon");
    typeInto("Adresse", "");
    fireEvent.keyDown(field("Adresse"), { key: "Enter" });
    await waitFor(() => expect(updates).toHaveLength(2));
    expect(updates[1]?.patch).toEqual({ address_line1: "" });
    expect(stored.address_line1).toBeNull();
  });

  it("sends nothing when the text is the stored one, and shows nothing for a save that changes nothing", async () => {
    renderGeneral();
    await ready();
    fireEvent.blur(field("Ville"));
    typeInto("Ville", "Paris ");
    fireEvent.blur(field("Ville"));
    expect(updates).toEqual([]);
    // The backend normalizes differently: it answers the stored row unchanged.
    answers = [() => stored];
    typeInto("Ville", "Lyon");
    fireEvent.blur(field("Ville"));
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(screen.queryByText("Enregistré")).toBeNull();
  });

  it("turns line breaks of the name into spaces and never inserts one on ↩", async () => {
    renderGeneral();
    await ready();
    const name = field("Nom du cabinet");
    typeInto("Nom du cabinet", "Cabinet\nDupont");
    expect(name).toHaveValue("Cabinet Dupont");
    const enter = fireEvent.keyDown(name, { key: "Enter" });
    expect(enter).toBe(false); // default prevented
    await waitFor(() => expect(updates[0]?.patch).toEqual({ name: "Cabinet Dupont" }));
  });

  it("saves an identifier on blur or ↩ only, never on the debounce, and re-formats it", async () => {
    renderGeneral();
    await ready();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    typeInto("SIREN", "552081317");
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 2));
    expect(updates).toEqual([]);
    answers = [() => ({ ...stored, siren: "552081317", updated_at: "2026-12-21T11:00:00.000Z" })];
    fireEvent.blur(field("SIREN"));
    expect(field("SIREN")).toHaveValue(`552${N}081${N}317`);
    await waitFor(() => expect(updates[0]?.patch).toEqual({ siren: "552081317" }));
  });

  it("strips every kind of space from a pasted identifier before sending it", async () => {
    renderGeneral();
    await ready();
    typeInto("N° de TVA intracommunautaire", "fr03\u202f552\u00a0081\t317");
    fireEvent.keyDown(field("N° de TVA intracommunautaire"), { key: "Enter" });
    await waitFor(() => expect(updates[0]?.patch).toEqual({ vat_number: "FR03552081317" }));
  });

  it("runs one save at a time, the next against the version the previous one returned", async () => {
    let release: () => void = () => {};
    answers = [
      (update) =>
        new Promise((resolve) => {
          release = () => resolve(merge(update));
        }),
    ];
    renderGeneral();
    await ready();
    typeInto("Ville", "Lyon");
    fireEvent.blur(field("Ville"));
    await waitFor(() => expect(updates).toHaveLength(1));
    typeInto("Barreau", "Lyon");
    fireEvent.blur(field("Barreau"));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(updates).toHaveLength(1); // the second waits for the first
    const first = stored.updated_at;
    await act(async () => release());
    await waitFor(() => expect(updates).toHaveLength(2));
    expect(first).toBe(FILLED_PROFILE.updated_at);
    expect(updates[1]).toEqual({ patch: { bar: "Lyon" }, expectedUpdatedAt: "2026-12-21T10:00:01.000Z" });
    await waitFor(() => expect(screen.getAllByText("Enregistré")).toHaveLength(2));
  });

  it("keeps a keystroke typed while its field's save is in flight", async () => {
    let release: () => void = () => {};
    answers = [
      (update) =>
        new Promise((resolve) => {
          release = () => resolve(merge(update));
        }),
    ];
    renderGeneral();
    await ready();
    typeInto("Ville", "Lyon");
    fireEvent.blur(field("Ville"));
    await waitFor(() => expect(updates).toHaveLength(1));
    typeInto("Ville", "Lyon 2e");
    await act(async () => release());
    expect(field("Ville")).toHaveValue("Lyon 2e");
    expect(screen.queryByText("Enregistré")).toBeNull();
  });

  it("shows « Enregistrement… » for a save slower than 400 ms", async () => {
    let release: () => void = () => {};
    answers = [
      (update) =>
        new Promise((resolve) => {
          release = () => resolve(merge(update));
        }),
    ];
    renderGeneral();
    await ready();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    typeInto("Ville", "Lyon");
    fireEvent.blur(field("Ville"));
    expect(screen.queryByText("Enregistrement…")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(SAVING_VISIBLE_AFTER_MS + 1));
    expect(screen.getByText("Enregistrement…")).toBeInTheDocument();
    await act(async () => release());
    await waitFor(() => expect(screen.queryByText("Enregistrement…")).toBeNull());
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
  });

  it("saves what waits for its debounce when the section unmounts", async () => {
    const view = renderGeneral();
    await ready();
    typeInto("Ville", "Lyon");
    view.unmount();
    await waitFor(() => expect(updates[0]?.patch).toEqual({ city: "Lyon" }));
  });

  it("saves the focused identifier when the section unmounts with no blur", async () => {
    const view = renderGeneral();
    await ready();
    act(() => field("SIREN").focus());
    typeInto("SIREN", "552081317");
    view.unmount();
    await waitFor(() => expect(updates[0]?.patch).toEqual({ siren: "552081317" }));
  });
});

describe("Général: identifiers saved together", () => {
  it("holds the new SIREN under a SIRET mismatch, then sends the group's dirty fields together", async () => {
    const announce = vi.fn();
    answers = [throwing({ kind: "validation", field: "siret", key: "firm.siret_siren_mismatch" })];
    renderGeneral({ announce });
    await ready();
    typeInto("SIREN", "552 081 317");
    fireEvent.blur(field("SIREN"));
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0]?.patch).toEqual({ siren: "552081317" });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Erreur : Les 9 premiers chiffres du SIRET doivent être le SIREN.");
    expect(field("SIRET")).toHaveAttribute("aria-invalid", "true");
    expect(field("SIRET")).toHaveValue(`732${N}829${N}320${N}00074`);
    expect(field("SIREN")).toHaveValue(`552${N}081${N}317`);
    expect(field("SIREN")).not.toHaveAttribute("aria-invalid");
    expect(field("SIREN")).toHaveAccessibleDescription(
      "9 chiffres, sur votre extrait Kbis ou l’avis de situation Insee. Pas encore enregistré. Corrigez d’abord le champ en erreur.",
    );
    // Focus is never moved by a failed save.
    expect(field("SIRET")).not.toHaveFocus();

    // Fixing the SIRET clears its error as soon as it is edited, and its save sends SIREN + SIRET.
    answers = [throwing({ kind: "validation", field: "vat_number", key: "firm.vat_siren_mismatch" })];
    typeInto("SIRET", "55208131700018");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.blur(field("SIRET"));
    await waitFor(() => expect(updates).toHaveLength(2));
    expect(updates[1]?.patch).toEqual({ siren: "552081317", siret: "55208131700018" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Les 9 derniers chiffres du numéro de TVA doivent être le SIREN.",
    );
    expect(screen.getAllByText("Pas encore enregistré. Corrigez d’abord le champ en erreur.")).toHaveLength(2);

    // Fixing the TVA sends the three; all succeed.
    typeInto("N° de TVA intracommunautaire", "FR03 552 081 317");
    fireEvent.keyDown(field("N° de TVA intracommunautaire"), { key: "Enter" });
    await waitFor(() => expect(updates).toHaveLength(3));
    expect(updates[2]?.patch).toEqual({ siren: "552081317", siret: "55208131700018", vat_number: "FR03552081317" });
    await waitFor(() => expect(screen.getAllByText("Enregistré")).toHaveLength(3));
    expect(screen.queryByText(/Pas encore enregistré/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(announce).toHaveBeenLastCalledWith(`SIREN, SIRET, N° de TVA intracommunautaire${N}: enregistrés`);
    expect(field("SIRET")).toHaveValue(`552${N}081${N}317${N}00018`);
  });

  it("clears the error of a stored identifier on Échap", async () => {
    answers = [throwing({ kind: "validation", field: "siret", key: "firm.siret_siren_mismatch" })];
    renderGeneral();
    await ready();
    typeInto("SIREN", "552081317");
    fireEvent.blur(field("SIREN"));
    await screen.findByRole("alert");
    fireEvent.keyDown(field("SIRET"), { key: "Escape" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Général: errors", () => {
  it("shows a validation message under its field, keeps the typed value unsaved, and Échap reverts", async () => {
    const invalid = throwing({ kind: "validation", field: "siren", key: "firm.siren_invalid" });
    answers = [invalid, invalid];
    renderGeneral();
    await ready();
    typeInto("SIREN", "123 456 788");
    fireEvent.blur(field("SIREN"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce SIREN n’est pas valide. Il comporte 9 chiffres.");
    expect(field("SIREN")).toHaveValue(`123${N}456${N}788`);
    expect(field("SIREN")).toHaveAttribute("aria-invalid", "true");
    // Blur does not clear it (the unsaved value stays next to its message).
    fireEvent.blur(field("SIREN"));
    await waitFor(() => expect(updates).toHaveLength(2));
    const escaped = fireEvent.keyDown(field("SIREN"), { key: "Escape" });
    expect(escaped).toBe(false);
    expect(field("SIREN")).toHaveValue(`732${N}829${N}320`);
    expect(screen.queryByRole("alert")).toBeNull();
    // Nothing to revert: Échap is left alone.
    expect(fireEvent.keyDown(field("SIREN"), { key: "Escape" })).toBe(true);
  });

  it("maps an unknown validation key to the generic message", async () => {
    answers = [throwing({ kind: "validation", field: "city", key: "firm.something_new" })];
    renderGeneral();
    await ready();
    typeInto("Ville", "Lyon");
    fireEvent.blur(field("Ville"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Certaines informations ne sont pas valides.");
  });

  it("shows a write failure on the saved field and holds the rest of the group", async () => {
    answers = [throwing({ kind: "storage" })];
    stored = { ...FILLED_PROFILE };
    renderGeneral();
    await ready();
    typeInto("SIREN", "552081317");
    typeInto("SIRET", "55208131700018");
    fireEvent.blur(field("SIRET"));
    expect(await screen.findByRole("alert")).toHaveTextContent("L’enregistrement a échoué. Réessayez.");
    expect(field("SIREN")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Pas encore enregistré. Corrigez d’abord le champ en erreur.")).toBeInTheDocument();
  });

  it("flags a pasted overflow on save and sends nothing", async () => {
    renderGeneral();
    await ready();
    paste(field("Ville") as HTMLInputElement, "x".repeat(120));
    expect(field("Ville")).toHaveValue("x".repeat(120));
    fireEvent.blur(field("Ville"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce champ ne peut pas dépasser 100 caractères.");
    expect(updates).toEqual([]);
  });
});

describe("Général: freshness", () => {
  it("on a conflict refetches, keeps the user's value with the notice, and saves it against the fresh version", async () => {
    renderGeneral();
    await ready();
    // Another window (onboarding) changed the address meanwhile.
    stored = { ...FILLED_PROFILE, address_line1: "14 rue des Archives", updated_at: "2026-12-21T09:00:00.000Z" };
    typeInto("SIREN", "552081317");
    fireEvent.blur(field("SIREN"));
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("Cet élément a été modifié entre-temps.");
    expect(screen.getByText("Votre saisie n’est pas encore enregistrée.")).toBeInTheDocument();
    await waitFor(() => expect(field("Adresse")).toHaveValue("14 rue des Archives"));
    expect(field("SIREN")).toHaveValue(`552${N}081${N}317`);
    expect(field("SIREN")).not.toHaveAttribute("aria-invalid");
    expect(field("SIREN")).toHaveClass("border-statut-attention");

    await userEvent.click(screen.getByRole("button", { name: "Enregistrer ma saisie" }));
    await waitFor(() => expect(updates).toHaveLength(2));
    expect(updates[1]).toEqual({ patch: { siren: "552081317" }, expectedUpdatedAt: "2026-12-21T09:00:00.000Z" });
    await waitFor(() => expect(screen.queryByText("Cet élément a été modifié entre-temps.")).toBeNull());
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
  });

  it("drops the conflict notice when the fresh value equals the user's", async () => {
    renderGeneral();
    await ready();
    stored = { ...FILLED_PROFILE, bar: "Lyon", updated_at: "2026-12-21T09:00:00.000Z" };
    typeInto("Barreau", "Lyon");
    fireEvent.blur(field("Barreau"));
    await waitFor(() => expect(gets).toBeGreaterThan(1));
    await waitFor(() => expect(screen.queryByText("Cet élément a été modifié entre-temps.")).toBeNull());
    expect(field("Barreau")).toHaveValue("Lyon");
  });

  it("refetches on entity_changed for firm_profile, refreshing untouched fields and keeping edited ones", async () => {
    renderSettings(<WithEvents />);
    await ready();
    const before = gets;
    typeInto("SIREN", "552081317"); // being edited, not saved (identifiers wait for blur)
    stored = { ...FILLED_PROFILE, city: "Lyon", siren: "111111118", updated_at: "2026-12-21T09:00:00.000Z" };
    await act(() => events.entityChanged.emit({ entity: "firm_profile", ids: ["firm"], source: "app" }));
    await waitFor(() => expect(gets).toBeGreaterThan(before));
    await waitFor(() => expect(field("Ville")).toHaveValue("Lyon"));
    expect(field("SIREN")).toHaveValue("552081317");
  });
  it("keeps the form and the typed value when a refetch fails", async () => {
    const { client } = renderGeneral();
    await ready();
    typeInto("SIREN", "552081317");
    mockIPC((cmd) => {
      if (cmd === "firm_profile_get") {
        gets += 1;
        throw { kind: "storage" };
      }
    });
    const before = gets;
    await act(() => client.invalidateQueries({ queryKey: ["firm_profile"] }));
    await waitFor(() => expect(gets).toBeGreaterThan(before));
    expect(screen.queryByText("Impossible d’afficher cette section")).toBeNull();
    expect(field("SIREN")).toHaveValue("552081317");
  });
});

describe("Général: maintenance", () => {
  it("disables every control, drops a pending save and holds its value, then saves it on blur once over", async () => {
    const view = renderGeneral();
    await ready();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    typeInto("Barreau", "Lyon");
    view.setMaintenance({ active: true, markActive: () => {} });
    await act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 2));
    expect(updates).toEqual([]);
    for (const box of within(screen.getByRole("group", { name: "Cabinet" })).getAllByRole("textbox"))
      expect(box).toBeDisabled();
    expect(field("SIREN")).toBeDisabled();
    expect(field("Barreau")).toHaveValue("Lyon");
    expect(screen.getByText("Pas encore enregistré.")).toBeInTheDocument();
    view.setMaintenance({ active: false, markActive: () => {} });
    expect(field("Barreau")).toBeEnabled();
    fireEvent.blur(field("Barreau"));
    await waitFor(() => expect(updates[0]?.patch).toEqual({ bar: "Lyon" }));
    await waitFor(() => expect(screen.queryByText("Pas encore enregistré.")).toBeNull());
  });

  it("raises the banner when a save answers Maintenance, with no field error", async () => {
    const markActive = vi.fn();
    answers = [throwing({ kind: "maintenance" })];
    renderGeneral({ maintenance: { active: false, markActive } });
    await ready();
    typeInto("Ville", "Lyon");
    fireEvent.blur(field("Ville"));
    await waitFor(() => expect(markActive).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Pas encore enregistré.")).toBeInTheDocument();
  });

  it("raises the banner when the read answers Maintenance, and keeps the skeleton", async () => {
    const markActive = vi.fn();
    mockIPC((cmd) => {
      if (cmd === "firm_profile_get" || cmd === "settings_get") throw { kind: "maintenance" };
    });
    renderGeneral({ maintenance: { active: false, markActive } });
    await waitFor(() => expect(markActive).toHaveBeenCalled());
    expect(screen.getAllByText("Chargement des réglages")).toHaveLength(2);
  });
});

describe("Général: contacts", () => {
  const toggle = () => screen.findByRole("switch", { name: "Date et lieu de naissance, nationalité" });

  it("is off by default, with its help, after the identifiers", async () => {
    renderGeneral();
    const control = await toggle();
    await ready();
    expect(control).not.toBeChecked();
    expect(control).toHaveAccessibleDescription(/Masqués par défaut.*sans les supprimer\./);
    expect(screen.getByRole("group", { name: "Contacts" })).toContainElement(control);
    expect(screen.getByRole("group", { name: "Identifiants" }).compareDocumentPosition(control)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("saves at once from the keyboard and announces it, both ways", async () => {
    const user = userEvent.setup();
    const announce = vi.fn();
    renderGeneral({ announce });
    const control = await toggle();
    control.focus();
    await user.keyboard(" ");
    await waitFor(() =>
      expect(settingWrites).toEqual([{ key: "contacts.person_identity_fields_enabled", value: true }]),
    );
    expect(control).toBeChecked();
    await waitFor(() =>
      expect(announce).toHaveBeenCalledWith(`Date et lieu de naissance, nationalité${N}: enregistré`),
    );
    await user.keyboard(" ");
    await waitFor(() => expect(identityFields).toBe(false));
    expect(control).not.toBeChecked();
  });

  it("rolls back a refused write", async () => {
    settingFailure = { kind: "internal", key: "error.internal" };
    renderGeneral();
    const control = await toggle();
    fireEvent.click(control);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(control).not.toBeChecked();
  });

  it("is disabled during maintenance", async () => {
    renderGeneral({ maintenance: { active: true, markActive: () => {} } });
    expect(await toggle()).toBeDisabled();
  });
});
