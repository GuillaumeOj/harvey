import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RefList, RefValue_Serialize as RefValue } from "@/bindings";
import { AnnounceContext } from "@/components/ui-kit/announce";
import { events } from "@/lib/ipc";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { mockRefBackend, seedLists } from "@/test/reference";
import { MaintenanceContext } from "../context";
import { renderSettings } from "../testing";
import { ReferenceLists, resetSessionList } from "./ReferenceLists";

/** The catalog's typography: a no-break space before `: ? ! ;` and inside « ». */
const fr = (text: string) =>
  text
    .replace(/ ([:?!;])/g, "\u00a0$1")
    .replace(/« /g, "«\u00a0")
    .replace(/ »/g, "\u00a0»");

let lists: Partial<Record<RefList, RefValue[]>>;
let backend: ReturnType<typeof mockRefBackend>;

beforeEach(() => {
  resetSessionList();
  lists = seedLists();
  backend = mockRefBackend(lists);
});
afterEach(() => {
  cleanup();
  clearMocks();
  vi.restoreAllMocks();
});

const idOf = (list: RefList, label: string) => (lists[list] ?? []).find((v) => v.label === label)?.id as string;

function WithEvents() {
  useEntityChangedInvalidation();
  return <ReferenceLists />;
}

function renderSection({ maintenance = false, events: withEvents = false } = {}) {
  const announced: string[] = [];
  const markActive = vi.fn();
  const ui = (active: boolean) => (
    <MaintenanceContext value={{ active, markActive }}>
      <AnnounceContext value={(message) => announced.push(message)}>
        {withEvents ? <WithEvents /> : <ReferenceLists />}
        <button type="button">Ailleurs</button>
      </AnnounceContext>
    </MaintenanceContext>
  );
  const view = renderSettings(ui(maintenance));
  return { ...view, announced, markActive, setMaintenance: (active: boolean) => view.rerender(ui(active)) };
}

const grid = () => screen.findByRole("grid", { name: /Valeurs de la liste/, busy: false });
const rowOf = (label: string): HTMLElement => {
  const row = screen.getAllByRole("row").find((r) => within(r).queryByRole("button", { name: label }) !== null);
  if (!row) throw new Error(`no row ${label}`);
  return row;
};
const labels = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0))
    .map((r) => (r.querySelector("[data-cell=label]") as HTMLElement | null)?.textContent);

async function chooseList(name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Liste" }));
  await user.click(await screen.findByRole("option", { name }));
  await screen.findByRole("grid", { name: fr(`Valeurs de la liste « ${name} »`), busy: false });
}

describe("Listes de choix: display", () => {
  it("shows the intro, the chooser on Statuts de prospect with its description, and the values", async () => {
    renderSection();
    expect(screen.getByText(/Renommez, recolorez et réordonnez vos valeurs/)).toBeInTheDocument();
    const chooser = screen.getByRole("combobox", { name: "Liste" });
    expect(chooser).toHaveTextContent("Statuts de prospect");
    expect(chooser).toHaveAccessibleDescription("Les étapes d’un prospect, du premier contact à la décision.");
    await grid();
    expect(labels()).toEqual(["Nouveau", "Contacté", "Rendez-vous fixé", "Proposition envoyée", "Converti", "Perdu"]);
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Réordonner",
      "Couleur",
      "Libellé",
      "Équivaut à",
      "Par défaut",
      "Actif",
      "Actions",
    ]);
    const nouveau = rowOf("Nouveau");
    expect(within(nouveau).getByText("Équivaut à : En cours")).toBeInTheDocument();
    expect(
      within(nouveau).getByRole("button", { name: fr("Définir « Nouveau » comme valeur par défaut") }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(rowOf("Contacté")).getByRole("button", { name: fr("Définir « Contacté » comme valeur par défaut") }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(backend.calls).toEqual([{ cmd: "ref_list", args: { list: "prospect_status" } }]);
  });

  it("shows six skeleton rows while loading, then the grid", async () => {
    const release = backend.hold("ref_list");
    renderSection();
    const busy = screen.getByRole("grid", { name: /Statuts de prospect/ });
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Chargement de la liste")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ajouter une valeur" })).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.getByRole("grid")).not.toHaveAttribute("aria-busy"));
  });

  it("shows the read error in the card's place, by cause, and retries", async () => {
    backend.fail("ref_list", { kind: "storage" });
    renderSection();
    expect(await screen.findByText("Impossible d’afficher cette liste")).toBeInTheDocument();
    expect(
      screen.getByText("Harvey ne parvient pas à lire cette liste. Réessayez dans un instant."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Liste" })).toBeEnabled();
    await userEvent.setup().click(screen.getByRole("button", { name: "Réessayer" }));
    await grid();
  });

  it("an unexpected read error has its own sentence; a maintenance refusal keeps loading and raises the banner", async () => {
    backend.fail("ref_list", { kind: "internal" });
    const { unmount } = renderSection();
    expect(
      await screen.findByText("Une erreur inattendue est survenue. Réessayez dans un instant."),
    ).toBeInTheDocument();
    unmount();
    backend.fail("ref_list", { kind: "maintenance" });
    const { markActive } = renderSection();
    await waitFor(() => expect(markActive).toHaveBeenCalled());
    expect(screen.queryByText("Impossible d’afficher cette liste")).not.toBeInTheDocument();
    expect(screen.getByRole("grid")).toHaveAttribute("aria-busy", "true");
  });

  it("marks computed statuses and the équivalence badge's tooltip text", async () => {
    renderSection();
    await grid();
    await chooseList("Statuts de facture");
    expect(within(rowOf("Émise")).getByText("Statut calculé automatiquement")).toBeInTheDocument();
    expect(within(rowOf("Payée")).getByText("Statut calculé automatiquement")).toBeInTheDocument();
    expect(within(rowOf("Brouillon")).queryByText("Statut calculé automatiquement")).not.toBeInTheDocument();
    const badge = rowOf("Émise").querySelector("[data-cell=semantic]") as HTMLElement;
    expect(badge).toHaveAccessibleDescription(
      fr("Harvey traite cette valeur comme « Émise ». Cette équivalence ne peut pas être modifiée."),
    );
  });

  it("lists the 13 lists in two groups and keeps the chosen list for the session", async () => {
    const user = userEvent.setup();
    const { unmount } = renderSection();
    await grid();
    await user.click(screen.getByRole("combobox", { name: "Liste" }));
    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getAllByRole("option")).toHaveLength(13);
    expect(within(listbox).getByText("Statuts")).toBeInTheDocument();
    expect(within(listbox).getByText("Autres listes")).toBeInTheDocument();
    await user.click(within(listbox).getByRole("option", { name: "Activités" }));
    await screen.findByRole("grid", { name: fr("Valeurs de la liste « Activités »") });
    expect(screen.getByText("Les activités que vous pouvez saisir dans votre temps passé.")).toBeInTheDocument();
    expect(backend.calls.at(-1)).toEqual({ cmd: "ref_list", args: { list: "activity" } });
    unmount();
    renderSection();
    expect(screen.getByRole("combobox", { name: "Liste" })).toHaveTextContent("Activités");
  });

  it("shows practice-area codes as editable cells and payment codes read-only", async () => {
    renderSection();
    await grid();
    await chooseList("Domaines d’activité");
    expect(within(rowOf("Droit de la famille")).getByRole("button", { name: "Code FAM" })).toBeInTheDocument();
    expect(within(rowOf("Droit social")).getByRole("button", { name: "Aucun code" })).toHaveAccessibleDescription(
      /Code court facultatif/,
    );
    await chooseList("Moyens de paiement");
    const row = rowOf("Espèces");
    expect(within(row).getByText("ESP")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /ESP/ })).not.toBeInTheDocument();
    expect(row.querySelector("[data-cell=code]")).toHaveAccessibleDescription(
      fr("Ce code est utilisé par les règles de Harvey ; il ne peut pas être modifié."),
    );
  });
});

describe("Listes de choix: rename", () => {
  it("opens the field on click, saves on ↩ with the trimmed label, shows « Enregistré » and announces", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    const field = screen.getByRole("textbox", { name: "Nom de la valeur" });
    expect(field).toHaveValue("Contacté");
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, "  Premier contact  {Enter}");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Nom de la valeur" })).not.toBeInTheDocument());
    expect(backend.writes()).toEqual([
      {
        cmd: "ref_update",
        args: { id: idOf("prospect_status", "Premier contact"), patch: { label: "Premier contact" } },
      },
    ]);
    const button = within(rowOf("Premier contact")).getByRole("button", { name: "Premier contact" });
    expect(button).toHaveFocus();
    expect(within(rowOf("Premier contact")).getByText("Enregistré")).toBeInTheDocument();
    expect(announced).toContain(fr("Premier contact : enregistré"));
  });

  it("sends nothing for an unchanged label, and Échap cancels", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("textbox", { name: "Nom de la valeur" })).not.toBeInTheDocument();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), "zzz");
    await user.keyboard("{Escape}");
    expect(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" })).toHaveFocus();
    expect(backend.writes()).toEqual([]);
  });

  it("an empty label shows its error at once and sends nothing; the counter shows from 80 characters", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    const field = screen.getByRole("textbox", { name: "Nom de la valeur" });
    await user.clear(field);
    await user.keyboard("{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Saisissez un nom pour cette valeur.");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(/100 caractères au maximum\..*Saisissez un nom/);
    fireEvent.change(field, { target: { value: "a".repeat(85) } });
    expect(screen.getByText("85/100")).toBeInTheDocument();
    expect(backend.writes()).toEqual([]);
  });

  it("a refused rename keeps the field open with the typed text and the message under it", async () => {
    const user = userEvent.setup();
    backend.fail("ref_update", { kind: "conflict", key: "ref.label_taken" });
    renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    const field = screen.getByRole("textbox", { name: "Nom de la valeur" });
    await user.clear(field);
    await user.type(field, "Nouveau{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Une autre valeur de cette liste porte déjà ce nom.");
    expect(field).toHaveValue("Nouveau");
    expect(field).toHaveFocus();
  });

  it("blur saves; Tab saves and moves to the next cell of the row", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), " bis");
    await user.click(screen.getByRole("button", { name: "Ailleurs" }));
    await waitFor(() => expect(backend.writes()).toHaveLength(1));
    await user.click(await within(rowOf("Contacté bis")).findByRole("button", { name: "Contacté bis" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), " ter");
    await user.keyboard("{Tab}");
    await waitFor(() => expect(backend.writes()).toHaveLength(2));
    await waitFor(() => expect(rowOf("Contacté bis ter").querySelector("[data-cell=semantic]")).toHaveFocus());
  });

  it("an open rename is saved when the section goes away (⌘⇧] to another section)", async () => {
    const user = userEvent.setup();
    const { unmount } = renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), " bis");
    unmount();
    await waitFor(() =>
      expect(backend.writes()).toEqual([
        { cmd: "ref_update", args: { id: idOf("prospect_status", "Contacté bis"), patch: { label: "Contacté bis" } } },
      ]),
    );
  });

  it("a blur save that answers after another label was opened leaves that field open", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    const release = backend.hold("ref_update");
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), " bis");
    await user.click(within(rowOf("Converti")).getByRole("button", { name: "Converti" }));
    const field = screen.getByRole("textbox", { name: "Nom de la valeur" });
    expect(field).toHaveValue("Converti");
    release();
    await waitFor(() => expect(within(rowOf("Contacté bis")).getByText("Enregistré")).toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Nom de la valeur" })).toBe(field);
    expect(field).toHaveFocus();
  });

  it("a server error that is not the label's stays under the field too; maintenance closes it", async () => {
    const user = userEvent.setup();
    backend.fail("ref_update", { kind: "storage" });
    backend.fail("ref_update", { kind: "maintenance" });
    const { markActive } = renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), "!{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("L’enregistrement a échoué. Réessayez.");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(markActive).toHaveBeenCalled());
    expect(screen.queryByRole("textbox", { name: "Nom de la valeur" })).not.toBeInTheDocument();
  });
});

describe("Listes de choix: colour", () => {
  it("opens the ten colours on the current one, moves with the arrows and saves on ↩", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    const chip = within(rowOf("Contacté")).getByRole("button", {
      name: fr("Couleur de « Contacté » : Rouille. Modifier"),
    });
    await user.click(chip);
    const group = await screen.findByRole("radiogroup", { name: fr("Couleur de « Contacté »") });
    expect(within(group).getAllByRole("radio")).toHaveLength(10);
    expect(within(group).getByRole("radio", { name: "Rouille" })).toHaveFocus();
    expect(within(group).getByRole("radio", { name: "Rouille" })).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{ArrowRight}{ArrowDown}");
    expect(within(group).getByRole("radio", { name: "Indigo" })).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}");
    expect(within(group).getByRole("radio", { name: "Taupe" })).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowLeft}{Enter}");
    await waitFor(() =>
      expect(backend.writes()).toEqual([
        { cmd: "ref_update", args: { id: idOf("prospect_status", "Contacté"), patch: { color: "olive" } } },
      ]),
    );
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(
      await within(rowOf("Contacté")).findByRole("button", { name: fr("Couleur de « Contacté » : Olive. Modifier") }),
    ).toBeInTheDocument();
    expect(announced).toContain(fr("Contacté : enregistré"));
  });

  it("picking the current colour only closes; a failure shows under the row", async () => {
    const user = userEvent.setup();
    backend.fail("ref_update", { kind: "validation", field: "x", key: "ref.wrong_list" });
    renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: /Couleur de/ }));
    await user.click(await screen.findByRole("radio", { name: "Rouille" }));
    expect(backend.writes()).toEqual([]);
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: /Couleur de/ }));
    await user.click(await screen.findByRole("radio", { name: "Pin" }));
    expect(await within(rowOf("Contacté")).findByRole("alert")).toHaveTextContent(
      "Cette valeur n’est pas disponible pour ce champ.",
    );
    await user.keyboard("{Escape}");
  });
});

describe("Listes de choix: practice-area code", () => {
  it("uppercases as typed, saves the code, clears it with an empty field, refuses a duplicate", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await chooseList("Domaines d’activité");
    await user.click(within(rowOf("Droit social")).getByRole("button", { name: "Aucun code" }));
    const field = screen.getByRole("textbox", { name: "Code" });
    expect(field).toHaveAccessibleDescription(/Code court facultatif/);
    await user.type(field, "soc{Enter}");
    await waitFor(() =>
      expect(backend.writes()).toEqual([
        { cmd: "ref_update", args: { id: idOf("practice_area", "Droit social"), patch: { code: "SOC" } } },
      ]),
    );
    await user.click(await within(rowOf("Droit social")).findByRole("button", { name: "Code SOC" }));
    await user.clear(screen.getByRole("textbox", { name: "Code" }));
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(backend.writes().at(-1)?.args).toEqual({ id: idOf("practice_area", "Droit social"), patch: { code: "" } }),
    );
    await user.click(await within(rowOf("Droit social")).findByRole("button", { name: "Aucun code" }));
    await user.type(screen.getByRole("textbox", { name: "Code" }), "fam{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ce code est déjà utilisé par une autre valeur de cette liste.",
    );
    expect(backend.writes()).toHaveLength(2);
  });

  it("shows the server's invalid-code message under the field", async () => {
    const user = userEvent.setup();
    backend.fail("ref_update", { kind: "validation", field: "code", key: "ref.code_invalid" });
    renderSection();
    await grid();
    await chooseList("Domaines d’activité");
    await user.click(within(rowOf("Droit pénal")).getByRole("button", { name: "Code PEN" }));
    await user.type(screen.getByRole("textbox", { name: "Code" }), "AL{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Ce code n’est pas valide/);
  });
});

describe("Listes de choix: default", () => {
  it("moves the ★ at once, sends is_default, and announces", async () => {
    const user = userEvent.setup();
    const release = backend.hold("ref_update");
    const { announced } = renderSection();
    await grid();
    const star = (label: string) =>
      within(rowOf(label)).getByRole("button", { name: fr(`Définir « ${label} » comme valeur par défaut`) });
    await user.click(star("Contacté"));
    expect(star("Contacté")).toHaveAttribute("aria-pressed", "true");
    expect(star("Nouveau")).toHaveAttribute("aria-pressed", "false");
    release();
    await waitFor(() =>
      expect(announced).toContain(
        fr("« Contacté » est maintenant la valeur par défaut de la liste « Statuts de prospect »."),
      ),
    );
    expect(backend.writes()).toEqual([
      { cmd: "ref_update", args: { id: idOf("prospect_status", "Contacté"), patch: { is_default: true } } },
    ]);
    expect(screen.getAllByRole("button", { pressed: true, name: /comme valeur par défaut/ })).toHaveLength(1);
  });

  it("the ★ made default from the keyboard keeps the focus", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    const star = () => within(rowOf("Contacté")).getByRole("button", { name: /comme valeur par défaut/ });
    act(() => star().focus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(backend.writes()).toHaveLength(1));
    await waitFor(() => expect(star()).toHaveAttribute("aria-pressed", "true"));
    expect(star()).toHaveFocus();
  });

  it("rolls both ★ back on failure and shows the row error", async () => {
    const user = userEvent.setup();
    backend.fail("ref_update", { kind: "validation", field: "is_default", key: "ref.default_inactive" });
    renderSection();
    await grid();
    await user.click(within(rowOf("Perdu")).getByRole("button", { name: /comme valeur par défaut/ }));
    expect(await within(rowOf("Perdu")).findByRole("alert")).toHaveTextContent(
      "Une valeur désactivée ne peut pas être la valeur par défaut. Réactivez-la d’abord.",
    );
    expect(within(rowOf("Nouveau")).getByRole("button", { name: /comme valeur par défaut/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(rowOf("Perdu")).getByRole("button", { name: /comme valeur par défaut/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("the current default's ★ and a deactivated value's ★ do nothing and say why", async () => {
    const user = userEvent.setup();
    (lists.prospect_status as RefValue[])[1] = { ...(lists.prospect_status?.[1] as RefValue), active: false };
    renderSection();
    await grid();
    const current = within(rowOf("Nouveau")).getByRole("button", { name: /comme valeur par défaut/ });
    expect(current).toHaveAttribute("aria-disabled", "true");
    expect(current).toHaveAccessibleDescription(
      "Valeur par défaut de la liste. Pour en changer, choisissez-en une autre.",
    );
    const inactive = within(rowOf("Contacté")).getByRole("button", { name: /comme valeur par défaut/ });
    expect(inactive).toHaveAccessibleDescription("Réactivez cette valeur pour la définir par défaut.");
    expect(within(rowOf("Contacté")).getByText("Désactivée")).toBeInTheDocument();
    await user.click(current);
    await user.click(inactive);
    expect(backend.writes()).toEqual([]);
  });
});

describe("Listes de choix: activation", () => {
  it("deactivates and reactivates with the switch and announces", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    const toggle = () => within(rowOf("Contacté")).getByRole("switch", { name: fr("Contacté : actif") });
    await user.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(within(rowOf("Contacté")).getByText("Désactivée")).toBeInTheDocument();
    expect(announced).toContain(fr("« Contacté » désactivée."));
    await user.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(announced).toContain(fr("« Contacté » réactivée."));
    const id = idOf("prospect_status", "Contacté");
    expect(backend.writes()).toEqual([
      { cmd: "ref_deactivate", args: { id, active: false } },
      { cmd: "ref_deactivate", args: { id, active: true } },
    ]);
  });

  it("is disabled with its reason on the default and on the last active value of an équivalence", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    const byDefault = within(rowOf("Nouveau")).getByRole("switch");
    expect(byDefault).toHaveAttribute("aria-disabled", "true");
    expect(byDefault).toHaveAccessibleDescription("Choisissez d’abord une autre valeur par défaut.");
    const last = within(rowOf("Converti")).getByRole("switch");
    expect(last).toHaveAccessibleDescription(
      fr("C’est la seule valeur active qui équivaut à « Converti ». Activez-en une autre d’abord."),
    );
    await user.click(byDefault);
    await user.click(last);
    expect(backend.writes()).toEqual([]);
    expect(last).toBeChecked();
  });

  it("a refused deactivation shows its message under the row, until Échap", async () => {
    const user = userEvent.setup();
    backend.fail("ref_deactivate", { kind: "validation", field: "active", key: "ref.semantic_last_active" });
    renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("switch"));
    expect(await within(rowOf("Contacté")).findByRole("alert")).toHaveTextContent(
      "Une valeur au moins doit rester active pour cette équivalence.",
    );
    expect(within(rowOf("Contacté")).getByRole("switch")).toBeChecked();
    await user.keyboard("{Escape}");
    expect(within(rowOf("Contacté")).queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("Listes de choix: delete", () => {
  it("is disabled with the reason on an équivalence value and on the default (D16)", async () => {
    renderSection();
    await grid();
    for (const label of ["Nouveau", "Contacté"])
      expect(
        within(rowOf(label)).getByRole("button", { name: fr(`Supprimer « ${label} »`) }),
      ).toHaveAccessibleDescription(
        fr("Harvey s’appuie sur cette valeur : vous pouvez la renommer ou la désactiver, mais pas la supprimer."),
      );
    await chooseList("Activités");
    const trash = within(rowOf("Rendez-vous")).getByRole("button", { name: fr("Supprimer « Rendez-vous »") });
    expect(trash).toHaveAttribute("aria-disabled", "true");
    expect(trash).toHaveAccessibleDescription(
      "Cette valeur est la valeur par défaut. Choisissez-en d’abord une autre pour pouvoir la supprimer.",
    );
    await userEvent.setup().click(trash);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("confirms, deletes, announces and moves focus to the next value", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    await chooseList("Activités");
    const id = idOf("activity", "Recherche");
    await user.click(within(rowOf("Recherche")).getByRole("button", { name: fr("Supprimer « Recherche »") }));
    const dialog = await screen.findByRole("alertdialog", { name: fr("Supprimer « Recherche » ?") });
    expect(dialog).toHaveTextContent(
      "Cette valeur sera supprimée de la liste « Activités ». Cette action est définitive.",
    );
    expect(within(dialog).getByRole("button", { name: "Annuler" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(backend.writes()).toEqual([{ cmd: "ref_delete", args: { id } }]);
    expect(labels()).toEqual(["Rendez-vous", "Rédaction", "Négociation"]);
    expect(announced).toContain(fr("« Recherche » supprimée de la liste « Activités »."));
    await waitFor(() => expect(within(rowOf("Rédaction")).getByRole("button", { name: "Rédaction" })).toHaveFocus());
  });

  it("an add after a delete announces its rank, not its stored position", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    await chooseList("Activités");
    await user.click(within(rowOf("Recherche")).getByRole("button", { name: fr("Supprimer « Recherche »") }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), "Audience{Enter}");
    expect(await screen.findByRole("button", { name: "Audience" })).toBeInTheDocument();
    expect(announced).toContain(fr("« Audience » ajoutée à la liste « Activités », position 4 sur 4."));
  });

  it("Annuler closes without deleting", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await chooseList("Activités");
    await user.click(within(rowOf("Recherche")).getByRole("button", { name: /Supprimer/ }));
    await user.click(await screen.findByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(backend.writes()).toEqual([]);
  });

  it("a value used meanwhile: the message in the dialog and « Désactiver à la place »", async () => {
    const user = userEvent.setup();
    backend.fail("ref_delete", { kind: "conflict", key: "ref.in_use" });
    renderSection();
    await grid();
    await chooseList("Activités");
    await user.click(within(rowOf("Recherche")).getByRole("button", { name: /Supprimer/ }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/Cette valeur est utilisée/);
    expect(within(dialog).getByRole("button", { name: "Annuler" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Désactiver à la place" }));
    await waitFor(() =>
      expect(backend.writes().at(-1)).toEqual({
        cmd: "ref_deactivate",
        args: { id: idOf("activity", "Recherche"), active: false },
      }),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("a value deleted elsewhere: the dialog closes, the notice shows and the list reloads", async () => {
    const user = userEvent.setup();
    backend.fail("ref_delete", { kind: "not_found" });
    renderSection();
    await grid();
    await chooseList("Activités");
    const reads = backend.calls.filter((c) => c.cmd === "ref_list").length;
    await user.click(within(rowOf("Recherche")).getByRole("button", { name: /Supprimer/ }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Supprimer" }));
    const notice = await screen.findByText(
      "Cette valeur a été supprimée dans une autre fenêtre. La liste « Activités » a été rechargée.",
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(backend.calls.filter((c) => c.cmd === "ref_list").length).toBe(reads + 1));
    await user.click(screen.getByRole("button", { name: "Fermer l’information" }));
    expect(notice).not.toBeInTheDocument();
  });

  it("an in-use value offers « Valeur utilisée » with « Désactiver » instead of the trash", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await chooseList("Activités");
    const row = rowOf("Négociation");
    expect(within(row).queryByRole("button", { name: /Supprimer/ })).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Valeur utilisée" }));
    expect(await screen.findByText(/Cette valeur est utilisée dans vos fiches/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Désactiver" }));
    await waitFor(() =>
      expect(backend.writes()).toEqual([
        { cmd: "ref_deactivate", args: { id: idOf("activity", "Négociation"), active: false } },
      ]),
    );
  });
});

describe("Listes de choix: add", () => {
  it("adds a status value with the preselected équivalence and colour, stays open and announces", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    const label = screen.getByRole("textbox", { name: "Nom de la valeur" });
    expect(label).toHaveFocus();
    const semantic = screen.getByRole("combobox", { name: "Équivaut à" });
    expect(semantic).toHaveTextContent("En cours");
    expect(semantic).toHaveAccessibleDescription("Cette équivalence ne pourra plus être modifiée.");
    expect(screen.getByRole("button", { name: fr("Couleur de la nouvelle valeur : Ardoise") })).toBeInTheDocument();
    await user.type(label, "  Relance {Enter}");
    await waitFor(() =>
      expect(backend.writes()).toEqual([
        {
          cmd: "ref_create",
          args: {
            input: { list: "prospect_status", label: "Relance", color: "ardoise", semantic: "open", code: null },
          },
        },
      ]),
    );
    expect(await screen.findByRole("button", { name: "Relance" })).toBeInTheDocument();
    expect(labels().at(-1)).toBe("Relance");
    expect(label).toHaveValue("");
    expect(label).toHaveFocus();
    expect(screen.getByRole("button", { name: fr("Couleur de la nouvelle valeur : Indigo") })).toBeInTheDocument();
    expect(announced).toContain(fr("« Relance » ajoutée à la liste « Statuts de prospect », position 7 sur 7."));
  });

  it("sends the chosen équivalence; a computed one changes the help", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await chooseList("Statuts de facture");
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    await user.click(screen.getByRole("combobox", { name: "Équivaut à" }));
    await user.click(await screen.findByRole("option", { name: "Payée" }));
    expect(screen.getByRole("combobox", { name: "Équivaut à" })).toHaveAccessibleDescription(
      "Cette équivalence ne pourra plus être modifiée. Cette valeur sera un statut calculé automatiquement.",
    );
    await user.click(screen.getByRole("button", { name: /Couleur de la nouvelle valeur/ }));
    await user.click(await screen.findByRole("radio", { name: "Prune" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), "Soldée");
    await user.click(screen.getByRole("button", { name: "Ajouter" }));
    await waitFor(() =>
      expect(backend.writes()).toEqual([
        {
          cmd: "ref_create",
          args: { input: { list: "invoice_status", label: "Soldée", color: "prune", semantic: "paid", code: null } },
        },
      ]),
    );
  });

  it("checks the label first, shows the server's field errors in place, and Échap closes", async () => {
    const user = userEvent.setup();
    backend.fail("ref_create", { kind: "conflict", key: "ref.label_taken" });
    backend.fail("ref_create", { kind: "storage" });
    renderSection();
    await grid();
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    const label = screen.getByRole("textbox", { name: "Nom de la valeur" });
    await user.keyboard("{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Saisissez un nom pour cette valeur.");
    expect(label).toHaveAttribute("aria-invalid", "true");
    await user.type(label, "Nouveau{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Une autre valeur de cette liste porte déjà ce nom.");
    expect(label).toHaveValue("Nouveau");
    await user.type(label, " 2{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("L’enregistrement a échoué. Réessayez.");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Nom de la valeur" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ajouter une valeur" })).toHaveFocus();
  });

  it("on practice areas: an optional code, cleaned as typed, checked for duplicates", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await chooseList("Domaines d’activité");
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    expect(screen.queryByRole("combobox", { name: "Équivaut à" })).not.toBeInTheDocument();
    const code = screen.getByRole("textbox", { name: "Code" });
    expect(code).toHaveAccessibleDescription(/1 à 10 lettres majuscules ou chiffres/);
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), "Droit fiscal");
    await user.type(code, "fa-m");
    expect(code).toHaveValue("FAM");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Ce code est déjà utilisé");
    expect(code).toHaveFocus();
    await user.clear(code);
    await user.type(code, "fis{Enter}");
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), "Droit rural{Enter}");
    await waitFor(() => expect(backend.writes()).toHaveLength(2));
    expect(backend.writes().map((w) => (w.args.input as { code: unknown }).code)).toEqual(["FIS", null]);
  });

  it("other lists have no third field; a value deleted elsewhere during an add shows the notice", async () => {
    const user = userEvent.setup();
    backend.fail("ref_create", { kind: "not_found" });
    renderSection();
    await grid();
    await chooseList("Activités");
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    expect(screen.queryByRole("textbox", { name: "Code" })).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), "Audience{Enter}");
    expect(await screen.findByText(/a été supprimée dans une autre fenêtre/)).toBeInTheDocument();
  });
});

describe("Listes de choix: keyboard reorder", () => {
  const handle = (label: string) => within(rowOf(label)).getByRole("button", { name: fr(`Déplacer « ${label} »`) });

  it("picks up with Espace, moves with ↓ and drops with Espace: one ref_reorder with every id", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    act(() => handle("Contacté").focus());
    await user.keyboard(" ");
    expect(handle("Contacté")).toHaveAttribute("aria-pressed", "true");
    expect(rowOf("Contacté")).toHaveAttribute("aria-roledescription", "rangée déplaçable");
    expect(announced.at(-1)).toBe(
      fr("« Contacté » saisie, position 2 sur 6. ↑ et ↓ pour déplacer, Espace pour déposer, Échap pour annuler."),
    );
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(announced.at(-1)).toBe(fr("Statuts de prospect : Contacté, position 4 sur 6"));
    expect(labels()).toEqual(["Nouveau", "Rendez-vous fixé", "Proposition envoyée", "Contacté", "Converti", "Perdu"]);
    expect(handle("Contacté")).toHaveFocus();
    await user.keyboard(" ");
    expect(announced.at(-1)).toBe(fr("Statuts de prospect : Contacté déposée, position 4 sur 6."));
    const order = ["Nouveau", "Rendez-vous fixé", "Proposition envoyée", "Contacté", "Converti", "Perdu"];
    await waitFor(() =>
      expect(backend.writes()).toEqual([
        { cmd: "ref_reorder", args: { list: "prospect_status", ids: order.map((l) => idOf("prospect_status", l)) } },
      ]),
    );
    expect(labels()).toEqual(order);
    await waitFor(() => expect(handle("Contacté")).toHaveFocus());
  });

  it("Home / End move to the ends, ↑ stops at the top; Échap cancels with no write", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    act(() => handle("Converti").focus());
    await user.keyboard("{Enter}{Home}");
    expect(labels()[0]).toBe("Converti");
    await user.keyboard("{ArrowUp}{End}");
    expect(labels().at(-1)).toBe("Converti");
    await user.keyboard("{Escape}");
    expect(labels()[4]).toBe("Converti");
    expect(announced.at(-1)).toBe(fr("Déplacement annulé. Converti reste en position 5 sur 6."));
    expect(handle("Converti")).toHaveAttribute("aria-pressed", "false");
    expect(backend.writes()).toEqual([]);
  });

  it("dropping on its own position writes nothing; Tab or blur cancels", async () => {
    const user = userEvent.setup();
    const { announced } = renderSection();
    await grid();
    act(() => handle("Perdu").focus());
    await user.keyboard(" {ArrowUp}{ArrowDown} ");
    expect(announced.at(-1)).toBe(fr("Déplacement annulé. Perdu reste en position 6 sur 6."));
    await user.keyboard(" {ArrowUp}");
    await user.tab();
    expect(labels().at(-1)).toBe("Perdu");
    expect(backend.writes()).toEqual([]);
  });

  it("rolls back a failed drop, shows the row error and announces the failure", async () => {
    const user = userEvent.setup();
    const release = backend.hold("ref_reorder");
    backend.fail("ref_reorder", { kind: "storage" });
    const { announced } = renderSection();
    await grid();
    act(() => handle("Perdu").focus());
    await user.keyboard(" {Home} ");
    expect(labels()[0]).toBe("Perdu");
    release();
    expect(await within(rowOf("Perdu")).findByRole("alert")).toHaveTextContent("L’enregistrement a échoué. Réessayez.");
    expect(labels().at(-1)).toBe("Perdu");
    expect(announced.at(-1)).toBe("Déplacement annulé\u00a0: la liste n’a pas été modifiée.");
  });

  it("a reorder mismatch refetches and shows the list notice", async () => {
    const user = userEvent.setup();
    backend.fail("ref_reorder", { kind: "validation", field: "ids", key: "ref.reorder_mismatch" });
    renderSection();
    await grid();
    act(() => handle("Perdu").focus());
    await user.keyboard(" {ArrowUp} ");
    expect(
      await screen.findByText(
        "La liste « Statuts de prospect » a été modifiée dans une autre fenêtre pendant votre déplacement. Elle a été rechargée : recommencez si besoin.",
      ),
    ).toBeInTheDocument();
    expect(labels().at(-1)).toBe("Perdu");
  });

  it("a refetch that adds a value while a row is held cancels the pick-up with the notice", async () => {
    const user = userEvent.setup();
    renderSection({ events: true });
    await grid();
    act(() => handle("Perdu").focus());
    await user.keyboard(" {ArrowUp}");
    lists.prospect_status?.push({
      ...(lists.prospect_status[5] as RefValue),
      id: "0190-9999",
      label: "Ailleurs ajouté",
    });
    await act(() => events.entityChanged.emit({ entity: "ref_value", ids: ["0190-9999"], source: "app" }));
    expect(await screen.findByText(/pendant votre déplacement/)).toBeInTheDocument();
    expect(handle("Perdu")).toHaveAttribute("aria-pressed", "false");
  });
});

describe("Listes de choix: pointer reorder", () => {
  /** Lays the rows out 48 px apart (jsdom has no layout). */
  function layout() {
    const rows = screen.getAllByRole("row").slice(1);
    rows.forEach((row, i) => {
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue({
        top: 100 + i * 48,
        bottom: 148 + i * 48,
        left: 0,
        right: 500,
        height: 48,
        width: 500,
        x: 0,
        y: 100 + i * 48,
        toJSON: () => ({}),
      });
    });
    const gridNode = screen.getByRole("grid");
    vi.spyOn(gridNode, "getBoundingClientRect").mockReturnValue({
      top: 68,
      bottom: 100 + rows.length * 48,
      left: 0,
      right: 500,
      height: 400,
      width: 500,
      x: 0,
      y: 68,
      toJSON: () => ({}),
    });
  }
  const handle = (label: string) => within(rowOf(label)).getByRole("button", { name: fr(`Déplacer « ${label} »`) });

  it("drags by the handle past 4 px, shows the drop indicator and sends one ref_reorder on release", async () => {
    renderSection();
    await grid();
    layout();
    fireEvent.pointerDown(handle("Nouveau"), { button: 0, clientX: 10, clientY: 120 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 10, clientY: 122 });
    expect(document.querySelector("[data-drop-indicator]")).toBeNull();
    fireEvent.pointerMove(window, { buttons: 1, clientX: 10, clientY: 230 });
    expect(document.querySelector("[data-drop-indicator]")).not.toBeNull();
    expect(rowOf("Nouveau").style.transform).toBe("translateY(110px)");
    fireEvent.pointerUp(window, { clientX: 10, clientY: 230 });
    const order = ["Contacté", "Rendez-vous fixé", "Nouveau", "Proposition envoyée", "Converti", "Perdu"];
    await waitFor(() =>
      expect(backend.writes()).toEqual([
        { cmd: "ref_reorder", args: { list: "prospect_status", ids: order.map((l) => idOf("prospect_status", l)) } },
      ]),
    );
    expect(labels()).toEqual(order);
  });

  it("a click without movement, a release outside the card or Échap writes nothing", async () => {
    renderSection();
    await grid();
    layout();
    fireEvent.pointerDown(handle("Nouveau"), { button: 0, clientY: 120 });
    fireEvent.pointerUp(window, { clientY: 120 });
    fireEvent.pointerDown(handle("Nouveau"), { button: 0, clientX: 10, clientY: 120 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 10, clientY: 260 });
    fireEvent.pointerUp(window, { clientX: 900, clientY: 260 });
    fireEvent.pointerDown(handle("Nouveau"), { button: 0, clientX: 10, clientY: 120 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 10, clientY: 260 });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 260 });
    expect(document.querySelector("[data-drop-indicator]")).toBeNull();
    expect(backend.writes()).toEqual([]);
    expect(labels()[0]).toBe("Nouveau");
  });

  it("puts the row back when its release was lost, and the next press drags again", async () => {
    renderSection();
    await grid();
    layout();
    fireEvent.pointerDown(handle("Nouveau"), { button: 0, clientX: 10, clientY: 120 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 10, clientY: 230 });
    fireEvent.pointerMove(window, { buttons: 0, clientX: 10, clientY: 230 });
    expect(document.querySelector("[data-drop-indicator]")).toBeNull();
    fireEvent.pointerUp(window, { clientX: 10, clientY: 230 });
    expect(backend.writes()).toEqual([]);
    fireEvent.pointerDown(handle("Nouveau"), { button: 0, clientX: 10, clientY: 120 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 10, clientY: 230 });
    expect(document.querySelector("[data-drop-indicator]")).not.toBeNull();
    fireEvent.pointerUp(window, { clientX: 10, clientY: 230 });
    await waitFor(() => expect(backend.writes()).toHaveLength(1));
  });
});

describe("Listes de choix: grid keyboard", () => {
  it("has one tab stop; arrows, Home / End and ⌘↓ move between cells and rows", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    const stops = () => Array.from(screen.getByRole("grid").querySelectorAll("[tabindex='0']"));
    expect(stops()).toHaveLength(1);
    screen.getByRole("combobox", { name: "Liste" }).focus();
    await user.tab();
    const first = within(rowOf("Nouveau"));
    expect(first.getByRole("button", { name: /Déplacer/ })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(first.getByRole("button", { name: /Couleur de/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(within(rowOf("Contacté")).getByRole("button", { name: /Couleur de/ })).toHaveFocus();
    await user.keyboard("{End}");
    expect(within(rowOf("Contacté")).getByRole("button", { name: /Supprimer/ })).toHaveFocus();
    await user.keyboard("{ArrowRight}{Meta>}{ArrowDown}{/Meta}");
    expect(within(rowOf("Perdu")).getByRole("button", { name: /Supprimer/ })).toHaveFocus();
    await user.keyboard("{Home}{PageUp}");
    expect(first.getByRole("button", { name: /Déplacer/ })).toHaveFocus();
    await user.keyboard("{ArrowLeft}{ArrowUp}{PageDown}{ArrowRight}{ArrowRight}");
    expect(within(rowOf("Perdu")).getByRole("button", { name: "Perdu" })).toHaveFocus();
    expect(stops()).toHaveLength(1);
    await user.keyboard("{Meta>}{ArrowUp}{/Meta}");
    expect(first.getByRole("button", { name: "Nouveau" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Ajouter une valeur" })).toHaveFocus();
  });
});

describe("Listes de choix: maintenance", () => {
  it("disables every control with the maintenance reason; the chooser still works", async () => {
    const user = userEvent.setup();
    renderSection({ maintenance: true });
    await grid();
    const row = within(rowOf("Contacté"));
    for (const control of [
      row.getByRole("button", { name: /Déplacer/ }),
      row.getByRole("button", { name: /Couleur de/ }),
      row.getByRole("button", { name: "Contacté" }),
      row.getByRole("button", { name: /comme valeur par défaut/ }),
      row.getByRole("switch"),
      row.getByRole("button", { name: /Supprimer/ }),
      screen.getByRole("button", { name: "Ajouter une valeur" }),
    ]) {
      expect(control).toHaveAttribute("aria-disabled", "true");
      expect(control).toHaveAccessibleDescription(/Indisponible pendant la maintenance\./);
    }
    await user.click(row.getByRole("button", { name: "Contacté" }));
    await user.click(row.getByRole("button", { name: /Couleur de/ }));
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    act(() => row.getByRole("button", { name: /Déplacer/ }).focus());
    await user.keyboard(" ");
    fireEvent.pointerDown(row.getByRole("button", { name: /Déplacer/ }), { button: 0, clientY: 10 });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(row.getByRole("button", { name: /Déplacer/ })).toHaveAttribute("aria-pressed", "false");
    await chooseList("Domaines d’activité");
    expect(within(rowOf("Droit pénal")).getByRole("button", { name: "Code PEN" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(backend.writes()).toEqual([]);
  });

  it("closes an open add row and an open rename when maintenance starts; a write refused raises the banner", async () => {
    const user = userEvent.setup();
    backend.fail("ref_deactivate", { kind: "maintenance" });
    const { setMaintenance, markActive } = renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("switch"));
    await waitFor(() => expect(markActive).toHaveBeenCalled());
    expect(within(rowOf("Contacté")).queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    setMaintenance(true);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Ajouter une valeur" })).not.toBeInTheDocument();
  });
});

describe("Listes de choix: compact layout", () => {
  let callback: ResizeObserverCallback | null = null;
  beforeEach(() => {
    callback = null;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          callback = cb;
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const resize = (width: number) =>
    act(() => callback?.([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver));

  it("folds the switch and the trash into ⋯ under 29 rem; disabled items keep their reason", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    resize(0);
    expect(within(rowOf("Contacté")).getByRole("switch")).toBeInTheDocument();
    resize(368);
    const row = within(rowOf("Converti"));
    expect(row.queryByRole("switch")).not.toBeInTheDocument();
    expect(row.getByRole("button", { name: "Converti" })).toHaveAccessibleDescription(fr("Équivaut à : Converti"));
    await user.click(row.getByRole("button", { name: fr("Actions de « Converti »") }));
    const menu = await screen.findByRole("menu");
    const deactivate = within(menu).getByRole("menuitem", { name: /Désactiver/ });
    expect(deactivate).toHaveAttribute("aria-disabled", "true");
    expect(deactivate).toHaveAccessibleDescription(/C’est la seule valeur active/);
    const remove = within(menu).getByRole("menuitem", { name: /Supprimer…/ });
    expect(remove).toHaveAccessibleDescription(/Harvey s’appuie sur cette valeur/);
    await user.click(remove);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(backend.writes()).toEqual([]);
  });

  it("↓ on ⋯ moves to the next row's ⋯ without opening the menu; ↩ opens it", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    resize(368);
    const menuOf = (label: string) => within(rowOf(label)).getByRole("button", { name: fr(`Actions de « ${label} »`) });
    act(() => menuOf("Nouveau").focus());
    await user.keyboard("{ArrowDown}");
    expect(menuOf("Contacté")).toHaveFocus();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("stacks under 20 rem: controls on one line, the label under them, focus in visual order", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    resize(300);
    const row = within(rowOf("Contacté"));
    expect(row.getByRole("button", { name: /Actions de/ })).toBeInTheDocument();
    act(() => row.getByRole("button", { name: /Déplacer/ }).focus());
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(row.getByRole("button", { name: /comme valeur par défaut/ })).toHaveFocus();
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(row.getByRole("button", { name: "Contacté" })).toHaveFocus();
    resize(500);
    expect(row.getByRole("switch")).toBeInTheDocument();
  });

  it("deactivates and deletes from the menu; an in-use value has a note instead of « Supprimer… »", async () => {
    const user = userEvent.setup();
    renderSection();
    await grid();
    await chooseList("Activités");
    resize(368);
    await user.click(within(rowOf("Recherche")).getByRole("button", { name: /Actions de/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Désactiver" }));
    await waitFor(() => expect(backend.writes()).toHaveLength(1));
    expect(within(rowOf("Recherche")).getByText("Désactivée")).toBeInTheDocument();
    await user.click(within(rowOf("Recherche")).getByRole("button", { name: /Actions de/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Supprimer…" }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await user.click(within(rowOf("Négociation")).getByRole("button", { name: /Actions de/ }));
    expect(await screen.findByText("Valeur utilisée : suppression impossible.")).toBeInTheDocument();
  });
});

describe("Listes de choix: busy states", () => {
  it("the delete dialog is busy while deleting: Échap and Annuler do nothing", async () => {
    const user = userEvent.setup();
    const release = backend.hold("ref_delete");
    renderSection();
    await grid();
    await chooseList("Activités");
    await user.click(within(rowOf("Recherche")).getByRole("button", { name: /Supprimer/ }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));
    expect(dialog).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByText("En cours…")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("a rename being saved is read-only and ignores ↩, Échap and Tab; Shift+Tab moves to the previous cell", async () => {
    const user = userEvent.setup();
    const release = backend.hold("ref_update");
    renderSection();
    await grid();
    await user.click(within(rowOf("Contacté")).getByRole("button", { name: "Contacté" }));
    const field = screen.getByRole("textbox", { name: "Nom de la valeur" });
    await user.type(field, "!{Enter}");
    expect(field).toHaveAttribute("aria-busy", "true");
    expect(field).toHaveAttribute("readonly");
    await user.keyboard("{Enter}{Escape}{Tab}");
    expect(backend.writes()).toHaveLength(1);
    release();
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
    await user.click(within(rowOf("Contacté!")).getByRole("button", { name: "Contacté!" }));
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(within(rowOf("Contacté!")).getByRole("button", { name: /Couleur de/ })).toHaveFocus();
  });

  it("the add row is inert while adding and places a server semantic error under the select", async () => {
    const user = userEvent.setup();
    const release = backend.hold("ref_create");
    backend.fail("ref_create", { kind: "validation", field: "semantic", key: "ref.semantic_not_allowed" });
    renderSection();
    await grid();
    await user.click(screen.getByRole("button", { name: "Ajouter une valeur" }));
    await user.type(screen.getByRole("textbox", { name: "Nom de la valeur" }), "Relance{Enter}");
    expect(screen.getByRole("button", { name: "Ajouter" })).toHaveAttribute("aria-busy", "true");
    await user.keyboard("{Escape}{Enter}");
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.getByRole("textbox", { name: "Nom de la valeur" })).toBeInTheDocument();
    release();
    expect(await screen.findByRole("alert")).toHaveTextContent("Cette liste n’utilise pas d’équivalence.");
    expect(screen.getByRole("combobox", { name: "Équivaut à" })).toHaveAttribute("aria-invalid", "true");
    expect(backend.writes()).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("group", { name: "Ajouter une valeur" })).not.toBeInTheDocument();
  });

  it("the switch is inert while its write runs", async () => {
    const user = userEvent.setup();
    const release = backend.hold("ref_deactivate");
    renderSection();
    await grid();
    const toggle = within(rowOf("Contacté")).getByRole("switch");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    await user.click(toggle);
    release();
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(backend.writes()).toHaveLength(1);
  });
});
