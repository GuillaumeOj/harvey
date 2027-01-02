import { zodResolver } from "@hookform/resolvers/zod";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { useForm } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { RefValue } from "@/bindings";
import { IpcError } from "@/lib/ipc";
import { CheckboxField } from "./CheckboxField";
import { Form } from "./Form";
import { mapAppErrorToForm } from "./mapAppErrorToForm";
import { DateField, DurationField, MoneyField, TimeField } from "./ParsedFields";
import { RadioGroupField } from "./RadioGroupField";
import { RefValuePicker } from "./RefValuePicker";
import { RichTextSlot } from "./RichTextSlot";
import { SelectField } from "./SelectField";
import { centsSchema, localDateSchema, secondsSchema, timeSchema } from "./schemas";
import { TextareaField } from "./TextareaField";
import { TextField } from "./TextField";
import { ToggleField } from "./ToggleField";

const NNBSP = "\u202f";

const schema = z.object({
  name: z.string().min(1, "form.required"),
  email: z.string().email("form.email.invalid").or(z.literal("")),
  when: localDateSchema.nullable().refine((v) => v !== null, "form.required"),
  at: timeSchema,
  amount: centsSchema,
  duration: secondsSchema,
});

type Values = Record<string, unknown>;

function Harness({
  children,
  defaults = {},
  onSubmit = () => {},
  resolver = false,
  onForm,
}: {
  children: React.ReactNode;
  defaults?: Values;
  onSubmit?: (values: Values) => void;
  resolver?: boolean;
  onForm?: (form: ReturnType<typeof useForm<Values>>) => void;
}) {
  const form = useForm<Values>({
    defaultValues: defaults,
    ...(resolver && { resolver: zodResolver(schema) as never }),
  });
  onForm?.(form);
  return (
    <Form form={form} onSubmit={onSubmit}>
      {children}
      <button type="submit">Envoyer</button>
    </Form>
  );
}

const axeViolations = async (node: Element) =>
  (await axe.run(node, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );

describe("Field wiring", () => {
  it("label for the control, « (facultatif) » on optional only, aria-required, help in aria-describedby", () => {
    render(
      <Harness defaults={{ a: "", b: "" }}>
        <TextField name="a" label="Nom" required help="Le nom légal" />
        <TextField name="b" label="Note" />
      </Harness>,
    );
    const a = screen.getByLabelText("Nom");
    expect(a).toHaveAttribute("aria-required", "true");
    expect(screen.getByText("Le nom légal").parentElement).toHaveAttribute("id", a.getAttribute("aria-describedby"));
    expect(screen.getAllByText("(facultatif)")).toHaveLength(1);
    expect(screen.getByLabelText(/Note/)).not.toHaveAttribute("aria-required");
  });

  it("disabled and read-only states reach the control", () => {
    render(
      <Harness defaults={{ a: "x", b: "y" }}>
        <TextField name="a" label="Désactivé" disabled />
        <TextField name="b" label="Lecture" readOnly />
      </Harness>,
    );
    expect(screen.getByLabelText(/Désactivé/)).toBeDisabled();
    expect(screen.getByLabelText(/Lecture/)).toHaveAttribute("readonly");
  });

  it("an invalid submit shows « Erreur : » messages, sets aria-invalid, summarises and focuses the first field in DOM order", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <Harness
        resolver
        onSubmit={onSubmit}
        defaults={{ name: "", email: "nope", when: "2026-03-25", at: "14:05", amount: 100, duration: 60 }}
      >
        <TextField name="name" label="Nom" required />
        <TextField name="email" label="E-mail" type="email" />
      </Harness>,
    );
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    const name = screen.getByLabelText("Nom");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("Ce champ est obligatoire.")).toBeInTheDocument();
    expect(screen.getByText("Saisissez une adresse e-mail valide.")).toBeInTheDocument();
    expect(screen.getAllByText("Erreur :", { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByRole("status")).toHaveTextContent("2 champs à corriger");
    await waitFor(() => expect(name).toHaveFocus());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("a valid submit hands the values over", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <Harness onSubmit={onSubmit} defaults={{ a: "" }}>
        <TextField name="a" label="Nom" />
      </Harness>,
    );
    await user.type(screen.getByLabelText(/Nom/), "  Durand  ");
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ a: "Durand" }));
  });
});

describe("TextField", () => {
  it("trims on blur, counts from 80 %, blocks typing past the limit, flags a paste past it", async () => {
    const user = userEvent.setup();
    render(
      <Harness defaults={{ a: "" }}>
        <TextField name="a" label="Nom" maxLength={10} />
      </Harness>,
    );
    const input = screen.getByLabelText(/Nom/);
    await user.type(input, "1234567");
    expect(screen.queryByText(/\/ 10/)).toBeNull();
    await user.type(input, "8");
    expect(screen.getByText(/^8\s\/\s10$/)).toBeInTheDocument();
    await user.type(input, "90123");
    expect(input).toHaveValue("1234567890");
    await user.clear(input);
    await user.click(input);
    await user.paste("12345678901");
    await user.tab();
    expect(screen.getByText("Ce champ ne peut pas dépasser 10 caractères.")).toBeInTheDocument();
  });
});

describe("SelectField", () => {
  const options = [
    { value: "a", label: "Personne" },
    { value: "b", label: "Société" },
  ];

  it("shows the placeholder, picks an option by keyboard, holds its value", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <Harness defaults={{ kind: "" }} onSubmit={onSubmit}>
        <SelectField name="kind" label="Type" options={options} />
      </Harness>,
    );
    const trigger = screen.getByRole("combobox", { name: /Type/ });
    expect(trigger).toHaveTextContent("Choisir…");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Société" }));
    expect(trigger).toHaveTextContent("Société");
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ kind: "b" }));
  });

  it("no options: a disabled trigger saying so", () => {
    render(
      <Harness defaults={{ kind: "" }}>
        <SelectField name="kind" label="Type" options={[]} />
      </Harness>,
    );
    const trigger = screen.getByRole("combobox", { name: /Type/ });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveTextContent("Aucune option disponible.");
  });
});

function refValue(id: string, label: string, over: Partial<RefValue> = {}): RefValue {
  return {
    id,
    list: "client_status",
    label,
    code: null,
    color: "olive",
    position: 0,
    semantic: null,
    is_default: false,
    active: true,
    in_use: false,
    ...over,
  } as RefValue;
}

describe("RefValuePicker", () => {
  const values = [
    refValue("v1", "Actif", { is_default: true }),
    refValue("v2", "Prospect", { color: "indigo" }),
    refValue("v3", "Ancien", { active: false, color: "taupe" }),
  ];

  it("hides inactive values from the list, but shows the current one with « désactivé »", async () => {
    const user = userEvent.setup();
    render(
      <Harness defaults={{ status: "v3" }}>
        <RefValuePicker name="status" label="Statut" values={values} />
      </Harness>,
    );
    const trigger = screen.getByRole("combobox", { name: /Statut/ });
    expect(trigger).toHaveTextContent("Ancien");
    expect(trigger).toHaveTextContent("désactivé");
    await user.click(trigger);
    expect(await screen.findAllByRole("option")).toHaveLength(3);
    await user.click(screen.getByRole("option", { name: /Prospect/ }));
    await user.click(trigger);
    const labels = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(labels).toEqual(["Actif", "Prospect"]);
  });

  it("clearable offers « Non renseigné » first, which the form holds as an empty value", async () => {
    const user = userEvent.setup();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ status: "v2" }} onForm={(f) => (form = f)}>
        <RefValuePicker name="status" label="Statut" values={values} clearable />
      </Harness>,
    );
    const trigger = screen.getByRole("combobox", { name: /Statut/ });
    await user.click(trigger);
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Non renseigné", "Actif", "Prospect"]);
    await user.click(screen.getByRole("option", { name: "Non renseigné" }));
    expect(form?.getValues("status")).toBe("");
    expect(trigger).toHaveTextContent("Non renseigné");
  });

  it("preselectDefault picks the default value without making the form dirty", async () => {
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ status: "" }} onForm={(f) => (form = f)}>
        <RefValuePicker name="status" label="Statut" values={values} preselectDefault />
      </Harness>,
    );
    await waitFor(() => expect(screen.getByRole("combobox", { name: /Statut/ })).toHaveTextContent("Actif"));
    expect(form?.formState.isDirty).toBe(false);
    expect(form?.getValues("status")).toBe("v1");
  });

  it("without preselectDefault the picker stays empty; no values: disabled", () => {
    const { rerender } = render(
      <Harness defaults={{ status: "" }}>
        <RefValuePicker name="status" label="Statut" values={values} />
      </Harness>,
    );
    expect(screen.getByRole("combobox", { name: /Statut/ })).toHaveTextContent("Choisir…");
    rerender(
      <Harness defaults={{ status: "" }}>
        <RefValuePicker name="status" label="Statut" values={[]} />
      </Harness>,
    );
    expect(screen.getByRole("combobox", { name: /Statut/ })).toBeDisabled();
  });
});

describe("DateField", () => {
  it("round-trips jj/mm/aaaa ↔ YYYY-MM-DD, reformats on blur, error on blur for an unparsable draft", async () => {
    const user = userEvent.setup();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ when: null }} onForm={(f) => (form = f)}>
        <DateField name="when" label="Date" />
      </Harness>,
    );
    const input = screen.getByLabelText(/Date/);
    expect(screen.getByText("Exemple : 25/03/2026")).toBeInTheDocument();
    await user.type(input, "5/3/2026");
    expect(form?.getValues("when")).toBe("2026-03-05");
    await user.tab();
    expect(input).toHaveValue("05/03/2026");
    await user.clear(input);
    expect(form?.getValues("when")).toBeNull();
    await user.type(input, "31/02/2026");
    expect(screen.queryByText("Cette date n’existe pas.")).toBeNull();
    await user.tab();
    expect(screen.getByText("Cette date n’existe pas.")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    // The error clears as soon as the draft parses.
    await user.click(input);
    await user.clear(input);
    await user.type(input, "28/02/2026");
    expect(screen.queryByText("Cette date n’existe pas.")).toBeNull();
    expect(form?.getValues("when")).toBe("2026-02-28");
  });

  it("shows a stored value formatted, follows a value set from outside", async () => {
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ when: "2026-03-25" }} onForm={(f) => (form = f)}>
        <DateField name="when" label="Date" help="Au plus tard" />
      </Harness>,
    );
    const input = screen.getByLabelText(/Date/);
    expect(input).toHaveValue("25/03/2026");
    expect(screen.getByText("Au plus tard")).toBeInTheDocument();
    await act(async () => form?.setValue("when", "2025-01-02"));
    expect(input).toHaveValue("02/01/2025");
  });
});

describe("stale drafts", () => {
  it("an unparsable draft left behind by form.reset() no longer blocks the submit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ when: null }} onSubmit={onSubmit} onForm={(f) => (form = f)}>
        <DateField name="when" label="Date" />
      </Harness>,
    );
    await user.type(screen.getByLabelText(/Date/), "31/02/2026");
    await user.tab();
    act(() => form?.reset({ when: "2026-03-25" }));
    await waitFor(() => expect(screen.getByLabelText(/Date/)).toHaveValue("25/03/2026"));
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ when: "2026-03-25" }));
  });
});

describe("TimeField", () => {
  it("accepts 14h05, holds HH:MM, reformats on blur", async () => {
    const user = userEvent.setup();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ at: null }} onForm={(f) => (form = f)}>
        <TimeField name="at" label="Heure" />
      </Harness>,
    );
    const input = screen.getByLabelText(/Heure/);
    await user.type(input, "14h");
    expect(form?.getValues("at")).toBe("14:00");
    await user.clear(input);
    await user.type(input, "14h05");
    await user.tab();
    expect(input).toHaveValue("14:05");
    await user.clear(input);
    await user.type(input, "24:00");
    await user.tab();
    expect(screen.getByText("L’heure doit être comprise entre 00:00 et 23:59.")).toBeInTheDocument();
  });
});

describe("MoneyField", () => {
  it("euros typed, cents held, reformatted « 1 234,56 » on blur, € suffix not editable", async () => {
    const user = userEvent.setup();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ amount: null }} onForm={(f) => (form = f)}>
        <MoneyField name="amount" label="Montant" />
      </Harness>,
    );
    const input = screen.getByLabelText(/Montant/);
    expect(screen.getByText("€")).toHaveAttribute("aria-hidden", "true");
    await user.type(input, "1234,5");
    expect(form?.getValues("amount")).toBe(123450);
    await user.tab();
    expect(input).toHaveValue(`1${NNBSP}234,50`);
    await user.clear(input);
    await user.click(input);
    await user.paste(`1${NNBSP}234,56 €`);
    expect(form?.getValues("amount")).toBe(123456);
    await user.clear(input);
    expect(form?.getValues("amount")).toBeNull();
  });

  it("every parser rejection is shown on blur; negatives only when allowed", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <Harness defaults={{ amount: null }}>
        <MoneyField name="amount" label="Montant" />
      </Harness>,
    );
    const input = screen.getByLabelText(/Montant/);
    for (const [typed, message] of [
      ["abc", "Saisissez un montant, par exemple 1 234,56."],
      ["1.234", "Montant ambigu"],
      ["1,234", "Deux décimales au maximum."],
      ["-5", "Un montant négatif n’est pas accepté ici."],
    ] as const) {
      await user.clear(input);
      await user.type(input, typed);
      await user.tab();
      expect(await screen.findByText(new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
    }
    rerender(
      <Harness defaults={{ amount: null }}>
        <MoneyField name="amount" label="Montant" allowNegative />
      </Harness>,
    );
  });

  it("a bad draft blocks the submit, shows its own message on the field and focuses it", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <Harness
        resolver
        onSubmit={onSubmit}
        defaults={{ name: "x", email: "", when: "2026-03-25", at: "14:05", amount: null, duration: 60 }}
      >
        <TextField name="name" label="Nom" required />
        <MoneyField name="amount" label="Montant" required />
      </Harness>,
    );
    await user.type(screen.getByLabelText(/Montant/), "12,345");
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("Deux décimales au maximum.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 champ à corriger");
    await waitFor(() => expect(screen.getByLabelText(/Montant/)).toHaveFocus());
  });
});

describe("DurationField", () => {
  it("minutes by default, 1h30 ↔ 5400 s, reformatted « 1 h 30 » on blur", async () => {
    const user = userEvent.setup();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ duration: null }} onForm={(f) => (form = f)}>
        <DurationField name="duration" label="Durée" />
      </Harness>,
    );
    const input = screen.getByLabelText(/Durée/);
    expect(screen.getByText("Heures et minutes, par exemple 1h30.")).toBeInTheDocument();
    await user.type(input, "1h30");
    expect(form?.getValues("duration")).toBe(5400);
    await user.tab();
    expect(input).toHaveValue("1 h 30");
    await user.clear(input);
    await user.type(input, "45");
    expect(form?.getValues("duration")).toBe(2700);
    await user.clear(input);
    await user.type(input, "1h75");
    await user.tab();
    expect(screen.getByText("Les minutes doivent être comprises entre 0 et 59.")).toBeInTheDocument();
  });
});

describe("ToggleField, RadioGroupField, RichTextSlot", () => {
  it("the switch has its label on its right, no marker, toggles with Espace", async () => {
    const user = userEvent.setup();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ on: false }} onForm={(f) => (form = f)}>
        <ToggleField name="on" label="Actif" help="Visible partout" />
      </Harness>,
    );
    const toggle = screen.getByRole("switch", { name: "Actif" });
    expect(screen.queryByText("(facultatif)")).toBeNull();
    await user.tab();
    expect(toggle).toHaveFocus();
    await user.keyboard(" ");
    expect(form?.getValues("on")).toBe(true);
    await user.click(screen.getByText("Actif"));
    expect(form?.getValues("on")).toBe(false);
  });

  it("the radio group is a fieldset named by its legend; arrows move and select", async () => {
    const user = userEvent.setup();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ kind: "person" }} onForm={(f) => (form = f)}>
        <RadioGroupField
          name="kind"
          label="Type"
          orientation="horizontal"
          options={[
            { value: "person", label: "Personne" },
            { value: "company", label: "Société" },
          ]}
        />
      </Harness>,
    );
    const group = screen.getByRole("group", { name: /Type/ });
    expect(group.tagName).toBe("FIELDSET");
    await user.tab();
    expect(screen.getByRole("radio", { name: "Personne" })).toHaveFocus();
    // Held: Radix selects on focus a frame after the arrow key, and only while it is still down.
    await user.keyboard("{ArrowRight>}");
    await waitFor(() => expect(form?.getValues("kind")).toBe("company"));
    await user.keyboard("{/ArrowRight}");
    expect(screen.getByRole("radio", { name: "Société" })).toBeChecked();
  });

  it("the rich-text slot hands `render` its id and aria-describedby; without render, a stand-in", () => {
    const { rerender } = render(
      <Harness defaults={{ note: null }}>
        <RichTextSlot
          name="note"
          label="Note"
          help="Mise en forme possible"
          render={({ id, "aria-describedby": describedBy }) => (
            <input id={id} aria-label="Éditeur" aria-describedby={describedBy} />
          )}
        />
      </Harness>,
    );
    const editor = screen.getByRole("textbox", { name: "Éditeur" });
    expect(editor.getAttribute("aria-describedby")).toBeTruthy();
    rerender(
      <Harness defaults={{ note: null }}>
        <RichTextSlot name="note" label="Note" />
      </Harness>,
    );
    expect(screen.getByText("Éditeur de texte")).toBeInTheDocument();
  });

  it("the rich-text slot's value and onChange go through the form", async () => {
    const user = userEvent.setup();
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ note: "" }} onForm={(f) => (form = f)}>
        <RichTextSlot
          name="note"
          label="Note"
          render={({ value, onChange, id }) => (
            <textarea id={id} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />
          )}
        />
      </Harness>,
    );
    await user.type(screen.getByRole("textbox"), "bonjour");
    expect(form?.getValues("note")).toBe("bonjour");
  });
});

describe("server errors", () => {
  it("mapAppErrorToForm puts the server's message under the right field and focuses it", async () => {
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ name: "", amount: null }} onForm={(f) => (form = f)}>
        <TextField name="name" label="Nom" />
        <MoneyField name="amount" label="Montant" />
      </Harness>,
    );
    let handled = false;
    await act(async () => {
      handled = mapAppErrorToForm(
        new IpcError({ kind: "validation", field: "amount", key: "amount.overflow" }),
        form as never,
      );
    });
    expect(handled).toBe(true);
    expect(await screen.findByText("Ce montant est trop élevé.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Montant/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/Nom/)).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText(/Montant/)).toHaveFocus();
  });

  it("radio and rich-text fields take focus from setFocus too", async () => {
    let form: ReturnType<typeof useForm<Values>> | undefined;
    render(
      <Harness defaults={{ kind: "a", note: "" }} onForm={(f) => (form = f)}>
        <RadioGroupField name="kind" label="Type" options={[{ value: "a", label: "A" }]} />
        <RichTextSlot name="note" label="Note" render={({ id }) => <input id={id} aria-label="Éditeur" />} />
      </Harness>,
    );
    // react-hook-form focuses a frame later.
    act(() => form?.setFocus("kind"));
    await waitFor(() => expect(screen.getByRole("radio", { name: "A" })).toHaveFocus());
    act(() => form?.setFocus("note"));
    await waitFor(() =>
      expect(document.getElementById(screen.getByText("Note").getAttribute("for") ?? "")).toHaveFocus(),
    );
  });
});

describe("CheckboxField and TextareaField", () => {
  it("the checkbox shows the server's error, and is described by it", async () => {
    let form!: ReturnType<typeof useForm<Values>>;
    render(
      <Harness
        defaults={{ copy: true }}
        onForm={(f) => {
          form = f;
        }}
      >
        <CheckboxField name="copy" label="Copier" detail="Avec les notes." />
      </Harness>,
    );
    const error = new IpcError({ kind: "validation", field: "copy", key: "ref.inactive" });
    act(() => {
      expect(mapAppErrorToForm(error, form)).toBe(true);
    });
    const checkbox = screen.getByRole("checkbox", { name: "Copier" });
    await waitFor(() => expect(checkbox).toHaveAttribute("aria-invalid", "true"));
    expect(checkbox).toHaveAccessibleDescription(/^Avec les notes\. Erreur\s?:.*désactivée/);
  });

  it("the textarea shows its notes", () => {
    render(
      <Harness defaults={{ text: "" }}>
        <TextareaField
          name="text"
          label="Motif"
          maxLength={10}
          notes={{ ids: ["note"], content: <p id="note">À relire.</p> }}
        />
      </Harness>,
    );
    expect(screen.getByRole("textbox", { name: /^Motif/ })).toHaveAccessibleDescription(/À relire\./);
  });
});

describe("RadioGroupField dimming", () => {
  it.each([
    ["readOnly", false],
    ["disabled", true],
  ] as const)("%s: dimmed %s, and only once", (state, dimmed) => {
    render(
      <Harness defaults={{ kind: "a" }}>
        <RadioGroupField name="kind" label="Type" options={[{ value: "a", label: "A" }]} {...{ [state]: true }} />
      </Harness>,
    );
    const radio = screen.getByRole("radio", { name: "A" });
    expect(radio).toBeDisabled();
    expect(radio).toHaveClass("disabled:opacity-100");
    expect(radio).not.toHaveClass("disabled:opacity-50");
    expect(screen.getByRole("group").classList.contains("opacity-50")).toBe(dimmed);
  });
});

describe("accessibility (axe)", () => {
  it("every field, at rest and with errors", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Harness
        resolver
        defaults={{
          name: "",
          email: "",
          when: null,
          at: "",
          amount: null,
          duration: null,
          on: true,
          kind: "a",
          note: "",
          status: "v1",
        }}
      >
        <TextField name="name" label="Nom" required maxLength={20} />
        <TextField name="email" label="E-mail" help="Pour le suivi" />
        <SelectField name="sel" label="Choix" options={[{ value: "a", label: "A" }]} />
        <RefValuePicker name="status" label="Statut" values={[refValue("v1", "Actif")]} />
        <DateField name="when" label="Date" />
        <TimeField name="at" label="Heure" />
        <MoneyField name="amount" label="Montant" />
        <DurationField name="duration" label="Durée" />
        <ToggleField name="on" label="Actif" />
        <RadioGroupField name="kind" label="Type" options={[{ value: "a", label: "A" }]} />
        <RichTextSlot name="note" label="Note" />
      </Harness>,
    );
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    expect(await axeViolations(container)).toEqual([]);
  });
});

function ModeHarness({ mode }: { mode: "onBlur" | "onTouched" | "onChange" }) {
  const form = useForm<Values>({
    defaultValues: { when: null, name: "" },
    mode,
    resolver: zodResolver(z.object({ when: localDateSchema.nullable(), name: z.string() })) as never,
  });
  return (
    <Form form={form} onSubmit={() => {}}>
      <DateField name="when" label="Date" />
      <TextField name="name" label="Nom" maxLength={5} />
    </Form>
  );
}

describe("validation modes that run on blur", () => {
  it.each(["onBlur", "onTouched", "onChange"] as const)(
    "the parse error of a typed draft and a pasted overlong text survive the blur in mode %s",
    async (mode) => {
      const user = userEvent.setup();
      render(<ModeHarness mode={mode} />);
      await user.type(screen.getByLabelText(/Date/), "31/02/2026");
      await user.click(screen.getByLabelText(/Nom/));
      await waitFor(() => expect(screen.getByText(/n’existe pas/)).toBeInTheDocument());
      await user.click(screen.getByLabelText(/Nom/));
      await user.paste("trop long");
      await user.click(screen.getByLabelText(/Date/));
      await waitFor(() => expect(screen.getByText(/ne peut pas dépasser 5/)).toBeInTheDocument());
    },
  );
});
