import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NumberingPreviewInput_Serialize as NumberingPreviewInput } from "@/bindings";
import { AnnounceContext } from "@/components/ui-kit/announce";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { settle } from "@/test/backup";
import { mockNumberingBackend, referenceOf, refused, scheme, seedAreas } from "@/test/numbering";
import { teardownTauriMocks } from "@/test/tauri";
import { MaintenanceContext, OpenSectionContext } from "../context";
import { renderSettings } from "../testing";
import { Numbering } from "./Numbering";

const YEAR = "{YYYY}-{SEQ:4}";
const CUSTOM = scheme({ pattern: "{YYYY}-{MM}-{SEQ:3}", reset: "monthly", scope: "global" });

let backend: ReturnType<typeof mockNumberingBackend>;
beforeEach(() => {
  backend = mockNumberingBackend();
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

function WithEvents() {
  useEntityChangedInvalidation();
  return <Numbering />;
}

function renderSection(maintenance = false) {
  const announced: string[] = [];
  const markActive = vi.fn();
  const openSection = vi.fn();
  const ui = (active: boolean) => (
    <MaintenanceContext value={{ active, markActive }}>
      <OpenSectionContext value={openSection}>
        <AnnounceContext value={(message) => announced.push(message.replaceAll("\u00a0", " "))}>
          <WithEvents />
        </AnnounceContext>
      </OpenSectionContext>
    </MaintenanceContext>
  );
  const view = renderSettings(ui(maintenance));
  return {
    ...view,
    announced,
    markActive,
    openSection,
    setMaintenance: (active: boolean) => view.rerender(ui(active)),
  };
}

/** Renders and waits for the first preview. */
async function open(stored = backend.stored) {
  backend.stored = stored;
  const view = renderSection();
  await answered(stored.pattern);
  // Everything is read a second time once the listener of `entity_changed` is registered.
  await waitFor(() => expect(backend.previews.length).toBeGreaterThan(1));
  await waitFor(() => expect(view.client.isFetching()).toBe(0));
  return { ...view, user: userEvent.setup() };
}

const card = (name: string) => screen.getByRole("radio", { name });
const pattern = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Modèle" });
const chip = (name: string) => within(screen.getByRole("toolbar")).getByRole("button", { name });
const width = () => screen.getByRole("spinbutton", { name: "Chiffres du numéro" });
const button = (name: string) => screen.getByRole("button", { name });
const save = () => button("Enregistrer");
const canSave = () => waitFor(() => expect(save()).not.toHaveAttribute("aria-disabled"));
const cannotSave = () => expect(save()).toHaveAttribute("aria-disabled", "true");
const type = (value: string) => fireEvent.change(pattern(), { target: { value } });
const pressSave = () => fireEvent.keyDown(window, { key: "s", metaKey: true });
const inPreview = () => within(screen.getByRole("region", { name: "Prochaine référence" }));
const inNext = () => within(screen.getByRole("heading", { name: "Prochain numéro" }).closest("div.p-4") as HTMLElement);
/** The reference of the preview: « Prochain numéro » repeats it. */
const shows = (reference: string) => waitFor(() => expect(inPreview().getByText(reference)).toBeInTheDocument());
const answered = (value: string) => shows(referenceOf(value));
const noViolations = async (container: HTMLElement) =>
  expect((await axe.run(container, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);

describe("Numérotation: first read", () => {
  it("shows a skeleton, then the stored preset, its preview and the place of the invoices", async () => {
    const release = backend.hold("numbering_get");
    const { container } = renderSection();
    expect(screen.getByText("Chargement des réglages")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    release();
    await answered(YEAR);
    expect(screen.getAllByRole("radio").map((radio) => radio.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
      "false",
      "false",
    ]);
    expect(card("Année et numéro")).toHaveAccessibleDescription(/Repart à 1 chaque année\. Exemple\s: 2027-0042/);
    expect(screen.getByText(/Réinitialisation\s: chaque année\. Portée\s: globale\./)).toBeInTheDocument();
    expect(screen.getByText("Modifier le schéma ne renumérote pas les dossiers existants.")).toBeInTheDocument();
    expect(screen.getByText("Disponible avec la facturation")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Modèle" })).toBeNull();
    cannotSave();
    await noViolations(container);
  });

  it("opens on « Personnalisé » for a scheme that is no preset", async () => {
    const { container } = await open(CUSTOM);
    expect(card("Personnalisé")).toBeChecked();
    expect(pattern()).toHaveValue(CUSTOM.pattern);
    expect(pattern()).toHaveAccessibleDescription(/année, tiret, mois, tiret, numéro sur 3 chiffres/);
    expect(screen.getByRole("radio", { name: "Chaque mois" })).toBeChecked();
    await noViolations(container);
  });
});

describe("Numérotation: presets", () => {
  it("takes the three values of a preset, and « Personnalisé » keeps them", async () => {
    const { user } = await open();
    await user.click(card("Domaine et année"));
    await answered("{AREA}-{YYYY}-{SEQ:3}");
    expect(backend.previews.at(-1)).toMatchObject({
      target: "matter",
      reset: "yearly",
      scope: "practice_area",
      practice_area_id: seedAreas()[0]?.id,
      client_short_code: null,
      start_at: null,
    });
    expect(screen.getByText("Modifications non enregistrées.")).toBeInTheDocument();
    await user.click(card("Personnalisé"));
    expect(pattern()).toHaveValue("{AREA}-{YYYY}-{SEQ:3}");
    expect(screen.getByRole("radio", { name: "Par domaine d’activité" })).toBeChecked();
  });

  it("holds no change after « Personnalisé » alone, and stays on it when a preset's values are typed", async () => {
    const { user } = await open();
    await user.click(card("Personnalisé"));
    expect(screen.queryByText("Modifications non enregistrées.")).toBeNull();
    cannotSave();
    type("{YY}/{SEQ:3}");
    await canSave();
    expect(card("Personnalisé")).toBeChecked();
  });
});

describe("Numérotation: pattern editor", () => {
  it("inserts a chip at the caret, then after it", async () => {
    const { user, announced } = await open(CUSTOM);
    await user.click(pattern());
    pattern().setSelectionRange(6, 6);
    await user.click(chip("Domaine"));
    expect(pattern()).toHaveValue("{YYYY}{AREA}-{MM}-{SEQ:3}");
    expect(pattern()).toHaveFocus();
    expect(pattern().selectionStart).toBe(12);
    expect(announced).toContain("Domaine ajouté au modèle.");
    await user.click(chip("Client"));
    expect(pattern()).toHaveValue("{YYYY}{AREA}{CLIENT}-{MM}-{SEQ:3}");
  });

  it("replaces the selection", async () => {
    const { user } = await open(CUSTOM);
    await user.click(pattern());
    pattern().setSelectionRange(0, 6);
    await user.click(chip("Année courte"));
    expect(pattern()).toHaveValue("{YY}-{MM}-{SEQ:3}");
    expect(pattern().selectionStart).toBe(4);
    expect(pattern().selectionEnd).toBe(4);
  });

  it("adds at the end of a field that never had the focus, the number with its current width", async () => {
    const { user } = await open(CUSTOM);
    await user.click(chip("Numéro"));
    expect(pattern()).toHaveValue("{YYYY}-{MM}-{SEQ:3}{SEQ:3}");
  });

  it("adds at the end once the text was changed from elsewhere: the caret's place is another text's", async () => {
    const { user } = await open(CUSTOM);
    type(`AB${CUSTOM.pattern}`);
    await user.click(pattern());
    pattern().setSelectionRange(2, 2);
    await user.click(button("Annuler les modifications"));
    await user.click(chip("Domaine"));
    expect(pattern()).toHaveValue(`${CUSTOM.pattern}{AREA}`);
  });

  it("is one Tab stop for the chips, with arrows, Début and Fin", async () => {
    const { user } = await open(CUSTOM);
    await user.click(pattern());
    await user.tab();
    expect(chip("Année")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(chip("Année courte")).toHaveFocus();
    await user.keyboard("{End}");
    expect(chip("Client")).toHaveFocus();
    await user.keyboard("{Home}");
    expect(chip("Année")).toHaveFocus();
    await user.tab();
    expect(width()).toHaveFocus();
  });

  it("rewrites the width with the keyboard and the buttons, and keeps the caret's place", async () => {
    const { user } = await open(CUSTOM);
    await user.click(pattern());
    pattern().setSelectionRange(19, 19);
    act(() => width().focus());
    await user.keyboard("{ArrowUp}");
    expect(pattern()).toHaveValue("{YYYY}-{MM}-{SEQ:4}");
    expect(width()).toHaveAttribute("aria-valuenow", "4");
    await user.keyboard("{End}{ArrowUp}");
    expect(pattern()).toHaveValue("{YYYY}-{MM}-{SEQ:8}");
    const [less, more] = [...(width().parentElement?.querySelectorAll("button") ?? [])] as HTMLButtonElement[];
    expect(more).toBeDisabled();
    await user.click(less as HTMLButtonElement);
    expect(pattern()).toHaveValue("{YYYY}-{MM}-{SEQ:7}");
    await user.click(chip("Client"));
    expect(pattern()).toHaveValue("{YYYY}-{MM}-{SEQ:7}{CLIENT}");
  });

  it("steps a typed width out of range back into it", async () => {
    const { user } = await open(CUSTOM);
    type("{SEQ:12}");
    act(() => width().focus());
    await user.keyboard("{ArrowDown}");
    expect(pattern()).toHaveValue("{SEQ:8}");
  });

  it("has no width to change without exactly one number; an escaped one does not count", async () => {
    await open(CUSTOM);
    for (const value of ["{YYYY}", "{SEQ:3}{SEQ:4}", "{{SEQ:3}"]) {
      type(value);
      expect(width()).toHaveAttribute("aria-disabled", "true");
      expect(width()).toHaveAccessibleDescription("Le modèle doit contenir un seul numéro.");
    }
    type("{{SEQ:3}{SEQ:4}");
    expect(width()).toHaveAttribute("aria-valuenow", "4");
  });

  it("disables the options the pattern cannot carry, with the reason, and never changes the chosen one", async () => {
    await open(CUSTOM);
    const area = screen.getByRole("radio", { name: "Par domaine d’activité" });
    expect(area).toBeDisabled();
    expect(area).toHaveAccessibleDescription("Ajoutez le domaine d’activité au modèle.");
    type("{SEQ:3}");
    const yearly = screen.getByRole("radio", { name: "Chaque année" });
    expect(yearly).toBeDisabled();
    expect(yearly).toHaveAccessibleDescription("Ajoutez l’année au modèle.");
    const monthly = screen.getByRole("radio", { name: "Chaque mois" });
    expect(monthly).toBeChecked();
    expect(monthly).toBeEnabled();
    type("{AREA}{SEQ:3}");
    expect(area).toBeEnabled();
  });

  it("says that {CLIENT} needs a code, and previews with the sample one", async () => {
    await open(CUSTOM);
    type("{CLIENT}{SEQ:3}");
    expect(screen.getByText("Nécessite un code client sur chaque client.")).toBeInTheDocument();
    await answered("{CLIENT}{SEQ:3}");
    expect(backend.previews.at(-1)?.client_short_code).toBe("DUPONT");
    expect(screen.getByText("Aperçu avec le code client d’exemple DUPONT.")).toBeInTheDocument();
  });
});

describe("Numérotation: preview", () => {
  it("asks once for a burst of changes, and keeps the last reference meanwhile", async () => {
    await open(CUSTOM);
    const before = backend.previews.length;
    for (const value of ["A", "AB", "AB{SEQ:3}"]) type(value);
    expect(screen.getByText(referenceOf(CUSTOM.pattern))).toBeInTheDocument();
    cannotSave();
    await answered("AB{SEQ:3}");
    expect(backend.previews.slice(before).map((input) => input.pattern)).toEqual(["AB{SEQ:3}"]);
  });

  it("drops an answer that comes after the values changed again", async () => {
    await open(CUSTOM);
    const late = backend.hold("numbering_preview");
    type("A{SEQ:3}");
    await waitFor(() => expect(backend.previews.at(-1)?.pattern).toBe("A{SEQ:3}"));
    type("B{SEQ:3}");
    await answered("B{SEQ:3}");
    await act(async () => late());
    expect(screen.getByText(referenceOf("B{SEQ:3}"))).toBeInTheDocument();
    expect(screen.queryByText(referenceOf("A{SEQ:3}"))).toBeNull();
  });

  it("shows every error under its field, and blocks the save", async () => {
    const { container, user } = await open(CUSTOM);
    backend.preview = () =>
      refused(
        ["pattern", "numbering.pattern.unknown_token"],
        ["pattern", "numbering.pattern.seq_multiple"],
        ["reset", "numbering.reset.requires_year"],
        ["scope", "numbering.scope.requires_area"],
      );
    type("{DOSSIER}{SEQ:3}{SEQ:3}");
    await screen.findByText("Corrigez le format pour voir la prochaine référence.");
    expect(pattern()).toBeInvalid();
    expect(pattern()).toHaveAccessibleDescription(/n’est pas reconnu.*qu’un seul numéro/);
    expect(screen.getByRole("radiogroup", { name: "Réinitialisation" })).toHaveAccessibleDescription(
      "Pour repartir à 1, le modèle doit contenir l’année.",
    );
    expect(screen.getByRole("radiogroup", { name: "Portée" })).toHaveAccessibleDescription(
      "Pour numéroter par domaine, le modèle doit contenir le domaine d’activité.",
    );
    expect(save()).toHaveAccessibleDescription("Corrigez les erreurs pour enregistrer.");
    cannotSave();
    await user.click(save());
    pressSave();
    expect(backend.updates).toEqual([]);
    await noViolations(container);
  });

  it("warns about an area without a code, opens its list, and can still save", async () => {
    const { container, user, openSection } = await open();
    const social = seedAreas().find(({ code }) => !code)?.id;
    backend.preview = ({ practice_area_id, pattern: asked }: NumberingPreviewInput) =>
      practice_area_id === social
        ? refused(["practice_area_id", "numbering.area_code_missing"])
        : { reference: referenceOf(asked), next_value: 1, errors: [] };
    await user.click(card("Domaine et année"));
    await answered("{AREA}-{YYYY}-{SEQ:3}");
    await user.click(screen.getByRole("combobox", { name: "Domaine d’activité" }));
    await user.click(await screen.findByRole("option", { name: "Droit social (sans code)" }));
    await screen.findByText(/Le domaine «\sDroit social\s» n’a pas de code/);
    await canSave();
    await noViolations(container);
    await user.click(button("Ouvrir Listes de choix"));
    expect(openSection).toHaveBeenCalledWith("reference_lists", { list: "practice_area" });
  });

  it("has no picker and a warning when no area is active", async () => {
    backend.areas = seedAreas().map((area) => ({ ...area, active: false }));
    const { user } = await open();
    backend.preview = () => refused(["practice_area_id", "numbering.area_required"]);
    await user.click(card("Domaine et année"));
    expect(await screen.findByText("Aucun domaine d’activité n’est actif.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(backend.previews.at(-1)?.practice_area_id).toBeNull();
    await canSave();
  });

  it("says that a preview failed, and retries", async () => {
    const { user } = await open(CUSTOM);
    backend.fail("numbering_preview", { kind: "storage" });
    type("A{SEQ:3}");
    await screen.findByText("Impossible de calculer l’aperçu.");
    cannotSave();
    await user.click(button("Réessayer"));
    await answered("A{SEQ:3}");
    await canSave();
  });

  it("announces the reference a second after the last change, not on the first load", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { announced } = await open(CUSTOM);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(announced).toEqual([]);
    type("A{SEQ:3}");
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(announced).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1200));
    expect(announced).toEqual([`Prochaine référence : ${referenceOf("A{SEQ:3}")}`]);
  });
});

describe("Numérotation: save", () => {
  it("saves the trimmed scheme and says so", async () => {
    const { user, announced } = await open(CUSTOM);
    type(" A{SEQ:3} ");
    await user.click(screen.getByRole("radio", { name: "Jamais" }));
    await canSave();
    await user.click(save());
    expect(await screen.findByText("Enregistré")).toBeInTheDocument();
    expect(backend.updates).toEqual([{ target: "matter", pattern: "A{SEQ:3}", reset: "never", scope: "global" }]);
    expect(announced).toContain("Numérotation des dossiers : enregistré");
    expect(pattern()).toHaveValue("A{SEQ:3}");
    expect(screen.queryByRole("button", { name: "Annuler les modifications" })).toBeNull();
    cannotSave();
  });

  it("shows « Enregistrement… » for a slow save only, and refuses a second one", async () => {
    const { user } = await open();
    await user.click(card("Format court"));
    await canSave();
    const release = backend.hold("numbering_update");
    await user.click(save());
    cannotSave();
    await user.click(await screen.findByRole("button", { name: "Enregistrement…" }));
    pressSave();
    expect(button("Annuler les modifications")).toHaveAttribute("aria-disabled", "true");
    release();
    await screen.findByText("Enregistré");
    expect(backend.updates).toHaveLength(1);
  });

  it("keeps what was typed during a save, as a new change", async () => {
    const { user } = await open(CUSTOM);
    type("A{SEQ:3}");
    await canSave();
    const release = backend.hold("numbering_update");
    await user.click(save());
    await waitFor(() => expect(backend.updates).toHaveLength(1));
    type("AB{SEQ:3}");
    release();
    await canSave();
    expect(pattern()).toHaveValue("AB{SEQ:3}");
    expect(screen.getByText("Modifications non enregistrées.")).toBeInTheDocument();
  });

  it("keeps the former scheme when it is chosen again during a save", async () => {
    const { user } = await open();
    await user.click(card("Format court"));
    await canSave();
    const release = backend.hold("numbering_update");
    await user.click(save());
    await waitFor(() => expect(backend.updates).toHaveLength(1));
    await user.click(card("Année et numéro"));
    release();
    await screen.findByText("Modifications non enregistrées.");
    await canSave();
    expect(card("Année et numéro")).toBeChecked();
  });

  it("keeps the values after a failed save", async () => {
    const { user } = await open();
    await user.click(card("Format court"));
    await canSave();
    backend.fail("numbering_update", { kind: "storage" });
    await user.click(save());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(card("Format court")).toBeChecked();
    await user.click(save());
    await screen.findByText("Enregistré");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("previews again when the server refuses the scheme", async () => {
    const { user, announced } = await open(CUSTOM);
    type("A{SEQ:3}");
    await canSave();
    backend.fail("numbering_update", { kind: "validation", field: "pattern", key: "numbering.pattern.seq_missing" });
    backend.preview = () => refused(["pattern", "numbering.pattern.seq_missing"]);
    await user.click(save());
    // Once: under its field, not beside the button too.
    expect(await screen.findByText("Ajoutez le numéro au modèle.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(save()).toHaveFocus();
    expect(announced).toContain("Ajoutez le numéro au modèle.");
    cannotSave();
  });

  it("says the refusal beside the button when the new preview finds nothing", async () => {
    const { user } = await open(CUSTOM);
    type("A{SEQ:3}");
    await canSave();
    backend.fail("numbering_update", { kind: "validation", field: "pattern", key: "numbering.pattern.seq_missing" });
    await user.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("Ajoutez le numéro au modèle.");
  });

  it("gives back the stored scheme with « Annuler les modifications », the focus on its card", async () => {
    const { user, announced } = await open();
    await user.click(card("Format court"));
    await user.click(button("Annuler les modifications"));
    expect(card("Année et numéro")).toBeChecked();
    expect(card("Année et numéro")).toHaveFocus();
    expect(announced).toContain("Modifications annulées.");
    cannotSave();
  });
});

describe("Numérotation: ⌘S and ↩", () => {
  it("waits for the pending preview, then saves", async () => {
    await open(CUSTOM);
    type("A{SEQ:3}");
    const release = backend.hold("numbering_preview");
    pressSave();
    pressSave();
    await waitFor(() => expect(backend.previews.at(-1)?.pattern).toBe("A{SEQ:3}"));
    expect(backend.updates).toEqual([]);
    release();
    await screen.findByText("Enregistré");
    expect(backend.updates.map((update) => update.pattern)).toEqual(["A{SEQ:3}"]);
  });

  it("does the same with ↩ in « Modèle »", async () => {
    const { user } = await open(CUSTOM);
    await user.click(pattern());
    await user.keyboard("A{Enter}");
    await screen.findByText("Enregistré");
    expect(backend.updates.map((update) => update.pattern)).toEqual([`${CUSTOM.pattern}A`]);
  });

  it("moves the focus to the preset's card when the saved format is one, as the field goes", async () => {
    const { user } = await open(scheme({ pattern: "{YY}/{SEQ:}", reset: "yearly", scope: "global" }));
    await user.click(pattern());
    pattern().setSelectionRange(10, 10);
    await user.keyboard("3{Enter}");
    await screen.findByText("Enregistré");
    expect(screen.queryByRole("textbox", { name: "Modèle" })).toBeNull();
    expect(card("Format court")).toBeChecked();
    expect(card("Format court")).toHaveFocus();
  });

  it("does not save when the awaited preview refuses the format", async () => {
    await open(CUSTOM);
    backend.preview = () => refused(["pattern", "numbering.pattern.seq_missing"]);
    type("A");
    pressSave();
    await screen.findByText("Ajoutez le numéro au modèle.");
    expect(backend.updates).toEqual([]);
  });

  it("gives up when the format changes while it waits", async () => {
    await open(CUSTOM);
    const release = backend.hold("numbering_preview");
    type("A{SEQ:3}");
    pressSave();
    await waitFor(() => expect(backend.previews.at(-1)?.pattern).toBe("A{SEQ:3}"));
    type("B{SEQ:3}");
    release();
    await answered("B{SEQ:3}");
    await canSave();
    expect(backend.updates).toEqual([]);
  });

  it("takes ⌘S from WebKit even with nothing to save", async () => {
    await open();
    expect(pressSave()).toBe(false);
    expect(backend.updates).toEqual([]);
  });
});

describe("Numérotation: changes from elsewhere", () => {
  it("follows the stored scheme while the form holds no change", async () => {
    await open();
    backend.stored = CUSTOM;
    await act(() => backend.changed("numbering_scheme"));
    await answered(CUSTOM.pattern);
    expect(card("Personnalisé")).toBeChecked();
  });

  it("keeps the changes of the user", async () => {
    const { user } = await open();
    await user.click(card("Format court"));
    await answered("{YY}/{SEQ:3}");
    const reads = backend.reads;
    backend.stored = CUSTOM;
    await act(() => backend.changed("numbering_scheme"));
    await waitFor(() => expect(backend.reads).toBe(reads + 1));
    await canSave();
    expect(card("Format court")).toBeChecked();
    await user.click(button("Annuler les modifications"));
    expect(pattern()).toHaveValue(CUSTOM.pattern);
  });

  it.each(["numbering_counter", "ref_value", "matter"])(
    "reads the state and the preview again on %s",
    async (entity) => {
      await open();
      const { reads } = backend;
      backend.preview = () => ({ reference: "2027-0043", next_value: 43, errors: [] });
      await act(() => backend.changed(entity));
      await shows("2027-0043");
      expect(backend.reads).toBe(reads + 1);
    },
  );

  it("reads again when the local day changes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 31, 23, 59, 50) });
    await open();
    backend.preview = () => ({ reference: "2027-0001", next_value: 1, errors: [] });
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await shows("2027-0001");
  });
});

describe("Numérotation: « Prochain numéro »", () => {
  const AREA = scheme({ pattern: "{AREA}-{YYYY}-{SEQ:3}", reset: "yearly", scope: "practice_area" });
  const number = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Prochain numéro" });
  const apply = () => inNext().getByRole("button", { name: "Appliquer" });
  const enter = (value: string) => fireEvent.change(number(), { target: { value } });
  const canApply = () => waitFor(() => expect(apply()).not.toHaveAttribute("aria-disabled"));
  const cannotApply = () => expect(apply()).toHaveAttribute("aria-disabled", "true");
  const result = (text: string | RegExp) => waitFor(() => expect(number()).toHaveAccessibleDescription(text));
  const dialog = () => screen.findByRole("alertdialog");
  const starts = () => backend.previews.filter(({ start_at }) => start_at !== null);

  /** The counter as the server keeps it: a preview with `start_at`, and what refuses it. */
  let counter: number;
  beforeEach(() => {
    counter = 42;
    backend.preview = ({ pattern, start_at }) => {
      if (start_at === null) return { reference: referenceOf(pattern), next_value: counter, errors: [] };
      const key =
        start_at < 1
          ? "numbering.next_below_one"
          : start_at > 99_999_999
            ? "numbering.next_too_large"
            : start_at < counter
              ? "numbering.next_below_current"
              : null;
      return key
        ? { ...refused(["value", key]), next_value: counter }
        : { reference: `N-${start_at}`, next_value: counter, errors: [] };
    };
  });

  it("shows the current number and its reference, with nothing to apply", async () => {
    const { container, user } = await open();
    expect(number()).toHaveValue("42");
    await result(/Référence obtenue\s: REF \{YYYY\}-\{SEQ:4\}$/);
    cannotApply();
    enter("0042");
    await user.click(apply());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(starts()).toEqual([]);
    await noViolations(container);
  });

  it("previews a typed number once for a burst, keeping the line meanwhile, then confirms and applies it", async () => {
    const { user, announced } = await open();
    enter("4");
    enter("43");
    expect(inNext().getByText(referenceOf(YEAR))).toBeInTheDocument();
    cannotApply();
    await result(/Référence obtenue\s: N-43$/);
    expect(starts().map(({ start_at }) => start_at)).toEqual([43]);
    await user.click(apply());
    const question = await dialog();
    expect(question).toHaveAccessibleName("Passer au numéro 43\u00a0?");
    expect(question).toHaveTextContent("Le prochain dossier aura la référence N-43.");
    expect(question).toHaveTextContent("La numérotation repartira à 1 l’année prochaine.");
    expect(question).toHaveTextContent("Le compteur ne pourra pas revenir en arrière.");
    expect(question).not.toHaveTextContent(/Domaine|DUPONT/);
    expect(within(question).getByRole("button", { name: "Annuler" })).toHaveFocus();
    await noViolations(question);
    expect(backend.nexts).toEqual([]);
    await user.click(within(question).getByRole("button", { name: "Appliquer" }));
    await waitFor(() => expect(number()).toHaveFocus());
    expect(backend.nexts).toEqual([{ target: "matter", value: 43, practice_area_id: null }]);
    expect(number()).toHaveValue("43");
    await shows("N-43");
    expect(inNext().getByText("Enregistré")).toBeInTheDocument();
    cannotApply();
    expect(announced).toContain("Prochain numéro : 43. Prochaine référence : N-43.");
  });

  it("asks with ↩, and « Annuler » changes nothing and goes back to « Appliquer »", async () => {
    const { user } = await open();
    await user.clear(number());
    await user.type(number(), "50");
    await canApply();
    await user.keyboard("{Enter}");
    await user.click(within(await dialog()).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(apply()).toHaveFocus());
    expect(number()).toHaveValue("50");
    expect(backend.nexts).toEqual([]);
  });

  it.each([
    ["12", "Le numéro ne peut pas être inférieur au numéro actuel, 42."],
    ["0", "Le numéro doit être au moins égal à 1."],
    ["999999999", "Le numéro ne peut pas dépasser 99999999."],
  ])("says why %s is refused", async (value, message) => {
    const { container } = await open();
    enter(value);
    expect(await inNext().findByText(message)).toBeInTheDocument();
    expect(number()).toBeInvalid();
    expect(inNext().queryByText(/Référence obtenue/)).toBeNull();
    cannotApply();
    await noViolations(container);
  });

  it("asks nothing for what is no whole number, nor for an empty field, which takes the number back", async () => {
    const { user } = await open();
    enter("4,5");
    await result(/Saisissez un nombre entier\.$/);
    enter("");
    expect(number()).toBeValid();
    expect(inNext().queryByText(/Référence obtenue/)).toBeNull();
    cannotApply();
    await user.click(number());
    await user.tab();
    expect(number()).toHaveValue("42");
    expect(starts()).toEqual([]);
  });

  it("says that the preview of a number failed, and retries", async () => {
    const { user } = await open();
    backend.fail("numbering_preview", { kind: "storage" });
    enter("43");
    await user.click(await inNext().findByRole("button", { name: "Réessayer" }));
    await result(/N-43$/);
    await canApply();
  });

  it("announces a number left alone for a second, and the same error once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { announced } = await open();
    const leaveAlone = async () => {
      // The preview and its answer, then the announcement.
      await act(() => vi.advanceTimersByTimeAsync(600));
      await act(() => vi.advanceTimersByTimeAsync(1200));
    };
    for (const value of ["12", "13", "43"]) {
      enter(value);
      await leaveAlone();
    }
    expect(announced).toEqual([
      "Le numéro ne peut pas être inférieur au numéro actuel, 42.",
      "Référence obtenue : N-43",
    ]);
  });

  it("says the same error again once it had gone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { announced } = await open();
    const leaveAlone = () => act(() => vi.advanceTimersByTimeAsync(1800));
    for (const value of ["abc", "", "abc"]) {
      enter(value);
      await leaveAlone();
    }
    expect(announced).toEqual(["Saisissez un nombre entier.", "Saisissez un nombre entier."]);
  });

  it("names the area of a per-area counter, and moves that one", async () => {
    const { user } = await open(AREA);
    expect(inNext().getByText(/Compteur du domaine «\sDroit de la famille\s»/)).toBeInTheDocument();
    enter("50");
    await canApply();
    expect(starts()[0]?.practice_area_id).toBe(seedAreas()[0]?.id);
    await user.click(apply());
    const question = await dialog();
    expect(question).toHaveTextContent(/Domaine d’activité\s: Droit de la famille\. Les autres domaines/);
    await user.click(within(question).getByRole("button", { name: "Appliquer" }));
    await waitFor(() => expect(backend.nexts).toHaveLength(1));
    expect(backend.nexts[0]?.practice_area_id).toBe(seedAreas()[0]?.id);
  });

  it("does not show one area's counter under another's name", async () => {
    const { user } = await open(AREA);
    expect(number()).toHaveValue("42");
    const release = backend.hold("numbering_preview");
    await user.click(screen.getByRole("combobox", { name: "Domaine d’activité" }));
    await user.click(await screen.findByRole("option", { name: "Droit pénal" }));
    expect(number()).toHaveValue("");
    counter = 7;
    release();
    await waitFor(() => expect(number()).toHaveValue("7"));
  });

  it("says in the confirmation that the client code is a sample, and that a month starts again", async () => {
    const { user } = await open(scheme({ pattern: "{CLIENT}-{YYYY}-{MM}-{SEQ:3}", reset: "monthly", scope: "global" }));
    enter("43");
    await canApply();
    await user.click(apply());
    expect(await dialog()).toHaveTextContent(/code client d’exemple DUPONT\..*repartira à 1 le mois prochain/);
  });

  it.each([
    ["the area has no code", "Ajoutez un code à ce domaine pour changer le prochain numéro."],
    ["no area is active", "Activez un domaine d’activité pour changer le prochain numéro."],
  ])("is disabled and empty when %s", async (when, reason) => {
    backend.stored = AREA;
    if (when === "no area is active") for (const area of backend.areas) area.active = false;
    backend.preview = () => refused(["practice_area_id", "numbering.area_code_missing"]);
    renderSection();
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(number()).toBeDisabled();
    expect(number()).toHaveValue("");
    cannotApply();
  });

  it("waits for the format to be saved", async () => {
    const { user } = await open();
    await user.click(card("Format court"));
    expect(number()).toBeDisabled();
    expect(number()).toHaveValue("42");
    await result(/Enregistrez vos modifications avant de changer le prochain numéro\.$/);
    await canSave();
    await user.click(save());
    await waitFor(() => expect(number()).toBeEnabled());
  });

  it("follows a counter that moves elsewhere, and checks again a number that was typed", async () => {
    await open();
    counter = 45;
    await act(() => backend.changed("numbering_counter"));
    await waitFor(() => expect(number()).toHaveValue("45"));
    enter("46");
    await canApply();
    counter = 60;
    await act(() => backend.changed("matter"));
    expect(await inNext().findByText(/inférieur au numéro actuel, 60\.$/)).toBeInTheDocument();
    expect(number()).toHaveValue("46");
  });

  it("shows at the field that the counter moved during the confirmation", async () => {
    const { user } = await open();
    enter("43");
    await canApply();
    await user.click(apply());
    counter = 60;
    backend.fail("numbering_set_next", {
      kind: "validation",
      field: "value",
      key: "numbering.next_below_current",
    });
    await user.click(within(await dialog()).getByRole("button", { name: "Appliquer" }));
    expect(await inNext().findByText(/inférieur au numéro actuel, 60\.$/)).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(number()).toHaveFocus());
    expect(inNext().queryByText("Enregistré")).toBeNull();
  });

  it.each([
    [
      "the scheme changes",
      () => {
        backend.stored = scheme({ pattern: "{YY}/{SEQ:3}", reset: "yearly", scope: "global" });
        return backend.changed("numbering_scheme");
      },
      "N-43",
    ],
    [
      "the reference changes",
      () => {
        backend.preview = ({ start_at }) => ({ reference: `M-${start_at ?? 42}`, next_value: 42, errors: [] });
        return backend.changed("matter");
      },
      "M-43",
    ],
  ])("applies nothing when %s during the confirmation, and shows the new result", async (_, change, reference) => {
    const { user } = await open();
    enter("43");
    await canApply();
    await user.click(apply());
    const question = await dialog();
    const { length } = starts();
    await act(change);
    await waitFor(() => expect(starts().length).toBeGreaterThan(length));
    await settle();
    await user.click(within(question).getByRole("button", { name: "Appliquer" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(backend.nexts).toEqual([]);
    expect(number()).toHaveValue("43");
    await result(new RegExp(`Référence obtenue\\s: ${reference}$`));
  });

  it("keeps any other failure in the dialog, and can apply again", async () => {
    const { user } = await open();
    enter("43");
    await canApply();
    await user.click(apply());
    const question = await dialog();
    backend.fail("numbering_set_next", { kind: "storage" });
    await user.click(within(question).getByRole("button", { name: "Appliquer" }));
    expect(await within(question).findByRole("alert")).toBeInTheDocument();
    await user.click(within(question).getByRole("button", { name: "Appliquer" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(backend.nexts).toHaveLength(2);
  });

  it("cannot be applied in maintenance", async () => {
    const { user, setMaintenance } = await open();
    enter("43");
    await canApply();
    await user.click(apply());
    setMaintenance(true);
    expect(within(await dialog()).getByRole("button", { name: "Appliquer" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(number()).toBeDisabled();
    cannotApply();
  });
});

describe("Numérotation: maintenance", () => {
  it("disables every control and keeps what was typed", async () => {
    const { container, setMaintenance } = await open(CUSTOM);
    type("A{SEQ:3}");
    await canSave();
    setMaintenance(true);
    expect(pattern()).toBeDisabled();
    expect(pattern()).toHaveValue("A{SEQ:3}");
    for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
    expect(chip("Année")).toBeDisabled();
    expect(width()).toHaveAttribute("aria-disabled", "true");
    cannotSave();
    pressSave();
    expect(backend.updates).toEqual([]);
    await noViolations(container);
    setMaintenance(false);
    await canSave();
  });

  it("does not announce the former reference for values whose preview it refused", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { announced, markActive } = await open(CUSTOM);
    backend.fail("numbering_preview", { kind: "maintenance" });
    type("A{SEQ:3}");
    await act(() => vi.advanceTimersByTimeAsync(600));
    await act(() => vi.advanceTimersByTimeAsync(1200));
    expect(markActive).toHaveBeenCalled();
    expect(announced).toEqual([]);
  });

  it("shows the banner, not an error, when a save meets it", async () => {
    const { user, markActive } = await open();
    await user.click(card("Format court"));
    await canSave();
    backend.fail("numbering_update", { kind: "maintenance" });
    await user.click(save());
    await waitFor(() => expect(markActive).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(card("Format court")).toBeChecked();
  });
});
