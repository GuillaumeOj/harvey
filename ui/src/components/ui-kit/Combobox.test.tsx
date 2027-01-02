import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type FormEvent, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Combobox, type ComboboxOption, type ComboboxSearchResult } from "./Combobox";

const FORMS = ["SARL", "SAS", "SCI", "Étude"];

const COUNTRIES: ComboboxOption[] = [
  { value: "DE", label: "Allemagne" },
  { value: "BE", label: "Belgique" },
  { value: "BZ", label: "Belize" },
  { value: "FR", label: "France" },
];

const AUBRY: ComboboxOption = { value: "c1", label: "Atelier Aubry", detail: "Nantes" };
const BENALI: ComboboxOption = { value: "c2", label: "Benali Conseil", detail: "Paris" };

afterEach(() => vi.useRealTimers());

interface FreeProps {
  initial?: string;
  onChoose?: (text: string) => void;
  onSubmit?: (text: string) => void;
  onEscape?: () => void;
  readOnly?: boolean;
  disabled?: boolean;
}

function Free({ initial = "", onChoose, onSubmit, onEscape, readOnly, disabled }: FreeProps) {
  const [value, setValue] = useState(initial);
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit?.(value);
      }}
    >
      <Combobox
        mode="free"
        aria-label="Forme juridique"
        value={value}
        onValueChange={setValue}
        {...(onChoose && { onChoose })}
        suggestions={FORMS}
        readOnly={readOnly}
        disabled={disabled}
        onKeyDown={(event) => event.key === "Escape" && !event.defaultPrevented && onEscape?.()}
      />
      <button type="submit">Envoyer</button>
    </form>
  );
}

function Choice({
  initial = null,
  search,
  onSubmit,
}: {
  initial?: ComboboxOption | null;
  search?: (query: string) => Promise<ComboboxSearchResult>;
  onSubmit?: (value: ComboboxOption | null) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit?.(value);
      }}
    >
      <Combobox
        mode="choice"
        aria-label="Société"
        value={value}
        onChange={setValue}
        emptyText="Aucune société ne correspond."
        emptyHint="Créez d’abord la fiche depuis le menu « + »."
        {...(search ? { search } : { options: COUNTRIES })}
      />
      <button type="submit">Envoyer</button>
    </form>
  );
}

const input = () => screen.getByRole<HTMLInputElement>("combobox");
const options = () => screen.queryAllByRole("option").map((option) => option.textContent);
const highlighted = () => screen.queryByRole("option", { selected: true })?.textContent ?? null;
const region = () => screen.getByRole("status");
const announced = (text: string) => vi.waitFor(() => expect(region()).toHaveTextContent(text), { timeout: 2000 });
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

describe("Combobox: free text", () => {
  it("opens on click, ↓ and typing, never on focus alone", async () => {
    const user = userEvent.setup();
    render(<Free />);
    await user.tab();
    expect(input()).toHaveFocus();
    expect(input()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.keyboard("{ArrowDown}");
    expect(input()).toHaveAttribute("aria-expanded", "true");
    expect(input()).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
    expect(options()).toEqual(FORMS);
    await user.keyboard("{Escape}");
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(options()).toEqual(FORMS);
    await user.keyboard("{Escape}");
    await user.click(input());
    expect(options()).toEqual(FORMS);
  });

  it("filters ignoring case and accents, and closes when nothing matches, keeping the text", async () => {
    const user = userEvent.setup();
    render(<Free />);
    await user.type(input(), "etu");
    expect(options()).toEqual(["Étude"]);
    await announced("1 résultat");
    await user.type(input(), "zz");
    expect(screen.queryByRole("listbox")).toBeNull();
    await announced("Aucun résultat");
    await user.tab();
    expect(input()).toHaveValue("etuzz");
  });

  it("shows the whole list again on ↓ or the chevron after a text that matched nothing", async () => {
    const user = userEvent.setup();
    render(<Free />);
    await user.type(input(), "zz");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.keyboard("{ArrowDown}");
    expect(options()).toEqual(FORMS);
    await user.type(input(), "zz");
    await user.click(screen.getByRole("button", { name: "Afficher les propositions" }));
    expect(options()).toEqual(FORMS);
  });

  it("shows the whole list on a filled field, the value checked and nothing highlighted", async () => {
    const user = userEvent.setup();
    render(<Free initial="SAS" />);
    await user.click(input());
    expect(options()).toEqual(FORMS);
    expect(highlighted()).toBeNull();
    expect(input()).not.toHaveAttribute("aria-activedescendant");
    expect(screen.getByRole("option", { name: "SAS" }).querySelector("svg")).not.toBeNull();
  });

  it("moves with the arrows without wrapping, and ↩ takes the highlight", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    const onSubmit = vi.fn();
    render(<Free onChoose={onChoose} onSubmit={onSubmit} />);
    await user.type(input(), "s");
    await user.keyboard("{ArrowUp}");
    expect(highlighted()).toBeNull();
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(highlighted()).toBe("SCI");
    expect(input()).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "SCI" }).id);
    await user.keyboard("{ArrowUp}{Enter}");
    expect(input()).toHaveValue("SAS");
    expect(onChoose).toHaveBeenCalledWith("SAS");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledWith("SAS");
  });

  it("↩ without a highlight closes and keeps the text; Échap closes before it reaches the field", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onEscape = vi.fn();
    render(<Free onSubmit={onSubmit} onEscape={onEscape} />);
    await user.type(input(), "sa");
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input()).toHaveValue("sa");
    expect(onSubmit).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input()).toHaveValue("sa");
    expect(onEscape).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it("Tab takes the highlight only when the arrows reached it", async () => {
    const user = userEvent.setup();
    render(<Free />);
    await user.type(input(), "sa");
    await user.hover(screen.getByRole("option", { name: "SAS" }));
    expect(highlighted()).toBe("SAS");
    await user.tab();
    expect(input()).toHaveValue("sa");
    await user.click(input());
    await user.keyboard("{ArrowDown}");
    await user.tab();
    expect(input()).toHaveValue("SARL");
  });

  it("a click takes an option and the focus stays in the input; the chevron opens and closes", async () => {
    const user = userEvent.setup();
    render(<Free />);
    const chevron = screen.getByRole("button", { name: "Afficher les propositions" });
    expect(chevron).toHaveAttribute("tabindex", "-1");
    await user.click(chevron);
    expect(input()).toHaveFocus();
    await user.click(screen.getByRole("option", { name: "SCI" }));
    expect(input()).toHaveValue("SCI");
    expect(input()).toHaveFocus();
    await user.click(chevron);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.click(chevron);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it.each([{ readOnly: true }, { disabled: true }])("does not open when %o", async (props) => {
    const user = userEvent.setup();
    render(<Free {...props} />);
    await user.click(input());
    await user.keyboard("{ArrowDown}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Afficher les propositions" })).toBeDisabled();
  });

  it("has no axe violation, open", async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<Free />);
    await user.click(input());
    const results = await axe.run(baseElement, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});

describe("Combobox: required choice, filtered in the window", () => {
  it("highlights the current value on open, the first match once typed", async () => {
    const user = userEvent.setup();
    render(<Choice initial={COUNTRIES[3] as ComboboxOption} />);
    await user.tab();
    await user.keyboard("{ArrowDown}");
    expect(highlighted()).toBe("France");
    await user.keyboard("{Escape}");
    await user.tab();
    await user.tab({ shift: true });
    await user.keyboard("bel");
    expect(options()).toEqual(["Belgique", "Belize"]);
    expect(highlighted()).toBe("Belgique");
    await announced("2 résultats");
  });

  it("Tab takes the highlight once the text was typed, not before", async () => {
    const user = userEvent.setup();
    render(<Choice initial={COUNTRIES[3] as ComboboxOption} />);
    await user.tab();
    await user.keyboard("{ArrowDown}{ArrowUp}");
    await user.tab();
    expect(input()).toHaveValue("France");
    await user.tab({ shift: true });
    await user.keyboard("beli");
    await user.tab();
    expect(input()).toHaveValue("Belize");
  });

  it.each([null, COUNTRIES[3] ?? null])("takes nothing from erased text on Tab or ↩ (choice: %o)", async (initial) => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Choice initial={initial} onSubmit={onSubmit} />);
    await user.clear(input());
    await user.tab();
    expect(input()).toHaveValue(initial?.label ?? "");
    if (!initial) return;
    await user.clear(input());
    await user.keyboard("{Enter}");
    expect(input()).toHaveValue(initial.label);
  });

  it("reverts text that chooses nothing when the field is left, to empty without a choice", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Choice initial={COUNTRIES[3] as ComboboxOption} />);
    await user.tab();
    await user.keyboard("zerbib");
    expect(screen.getByText("Aucune société ne correspond.")).toBeInTheDocument();
    expect(screen.getByText(/Créez d’abord la fiche/)).toBeInTheDocument();
    await announced("Aucun résultat");
    await user.tab();
    expect(input()).toHaveValue("France");
    unmount();
    render(<Choice />);
    await user.tab();
    await user.keyboard("zerbib");
    await user.tab();
    expect(input()).toHaveValue("");
  });

  it("↩ with nothing to choose does not submit; closed, it submits the choice and drops the text", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Choice initial={COUNTRIES[3] as ComboboxOption} onSubmit={onSubmit} />);
    await user.tab();
    await user.keyboard("zerbib{Enter}");
    expect(onSubmit).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(input()).toHaveValue("zerbib");
    await user.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledWith(COUNTRIES[3]);
    expect(input()).toHaveValue("France");
  });
});

describe("Combobox: server search", () => {
  it("searches at once on open, then after a pause, and keeps only the last answer", async () => {
    const user = userEvent.setup();
    const pending: { query: string; resolve: (result: ComboboxSearchResult) => void }[] = [];
    const search = vi.fn(
      (query: string) => new Promise<ComboboxSearchResult>((resolve) => pending.push({ query, resolve })),
    );
    render(<Choice search={search} />);
    await user.click(input());
    expect(screen.getByText("Recherche…")).toBeInTheDocument();
    await vi.waitFor(() => expect(search).toHaveBeenCalledWith(""));
    await user.keyboard("au");
    await vi.waitFor(() => expect(search).toHaveBeenLastCalledWith("au"));
    expect(search).toHaveBeenCalledTimes(2);
    await act(async () => pending[1]?.resolve({ options: [AUBRY] }));
    await act(async () => pending[0]?.resolve({ options: [BENALI] }));
    expect(options()).toEqual(["Atelier AubryNantes"]);
    expect(highlighted()).toBe("Atelier AubryNantes");
    await announced("1 résultat");
  });

  it("says there are more matches, checks the current value and chooses with ↩", async () => {
    const user = userEvent.setup();
    render(<Choice initial={BENALI} search={async () => ({ options: [AUBRY, BENALI], more: true })} />);
    await user.click(input());
    expect(await screen.findByRole("option", { selected: true })).toHaveTextContent("Benali Conseil");
    expect(screen.getByText("Affinez la saisie pour voir les autres résultats.")).toBeInTheDocument();
    expect(within(screen.getByRole("listbox")).queryByText(/Affinez/)).toBeNull();
    await user.keyboard("{ArrowUp}{Enter}");
    expect(input()).toHaveValue("Atelier Aubry");
  });

  it("shows and announces a failed search, and tries again when the text changes", async () => {
    const user = userEvent.setup();
    let fail = true;
    render(
      <Choice
        search={async () => {
          if (fail) throw new Error("réseau");
          return { options: [AUBRY] };
        }}
      />,
    );
    await user.click(input());
    const message = "La recherche a échoué. Modifiez votre saisie pour réessayer.";
    expect(await screen.findByText(message, { selector: "p" })).toBeInTheDocument();
    await announced(message);
    fail = false;
    await user.keyboard("a");
    expect(await screen.findByRole("option")).toHaveTextContent("Atelier Aubry");
  });

  it("forgets the answer on close and ignores a late one", async () => {
    const user = userEvent.setup();
    const resolvers: ((result: ComboboxSearchResult) => void)[] = [];
    render(<Choice search={() => new Promise((resolve) => resolvers.push(resolve))} />);
    await user.click(input());
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));
    await user.keyboard("{Escape}");
    await act(async () => resolvers[0]?.({ options: [AUBRY] }));
    await user.keyboard("{ArrowDown}");
    expect(screen.getByText("Recherche…")).toBeInTheDocument();
    await pause(0);
    expect(screen.queryByRole("option")).toBeNull();
  });
});

describe("Combobox: a long list", () => {
  it("opens scrolled to the current value", async () => {
    const scrolled: (string | null)[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.textContent);
    };
    try {
      const user = userEvent.setup();
      render(<Choice initial={{ value: "FR", label: "France" }} />);
      await user.click(input());
      expect(scrolled).toEqual(["France"]);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});

describe("Combobox: in a dialog", () => {
  it("opens inside it, and Échap closes the list first, then the dialog", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Rattachement</DialogTitle>
          <Free />
        </DialogContent>
      </Dialog>,
    );
    await user.click(input());
    expect(screen.getByRole("dialog")).toContainElement(screen.getByRole("listbox"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

function Contacts({ search }: { search: (query: string) => Promise<ComboboxSearchResult> }) {
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState("");
  return (
    <>
      <Combobox
        mode="choice"
        aria-label="Contact"
        value={null}
        onChange={(option) => setChosen(option.label)}
        draft={text}
        onDraftChange={setText}
        search={search}
        emptyText={null}
      />
      <p>Choisi : {chosen}</p>
    </>
  );
}

describe("Combobox: groups and a kept text", () => {
  const PERSON: ComboboxOption = { value: "p1", label: "Hélène Aubry", kind: "personne", group: "Personnes" };
  const COMPANIES = [AUBRY, BENALI].map((option) => ({ ...option, kind: "société", group: "Sociétés" }));

  it("lists the options under their headings; the arrows cross them", async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<Contacts search={async () => ({ options: [PERSON, ...COMPANIES] })} />);
    await user.type(input(), "a");
    const companies = await screen.findByRole("group", { name: "Sociétés" });
    expect(within(companies).getAllByRole("option")).toHaveLength(2);
    expect(within(screen.getByRole("group", { name: "Personnes" })).getByRole("option")).toHaveTextContent(
      "Hélène Aubry, personne",
    );
    expect(
      (await axe.run(baseElement, { rules: { region: { enabled: false }, "color-contrast": { enabled: false } } }))
        .violations,
    ).toEqual([]);
    const first = highlighted();
    await user.keyboard("{ArrowDown}");
    expect(highlighted()).not.toBe(first);
    await user.click(screen.getByRole("option", { name: /Benali/ }));
    expect(screen.getByText("Choisi : Benali Conseil")).toBeInTheDocument();
    expect(input()).toHaveValue("a");
  });

  it("closes the list without a match, says nothing of it, and keeps the text once left", async () => {
    const user = userEvent.setup();
    const search = vi.fn(async () => ({ options: [] }));
    render(<Contacts search={search} />);
    await user.type(input(), "zz");
    await waitFor(() => expect(search).toHaveBeenLastCalledWith("zz"));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await user.tab();
    expect(input()).toHaveValue("zz");
    await pause(500);
    expect(region()).toBeEmptyDOMElement();
  });
});
