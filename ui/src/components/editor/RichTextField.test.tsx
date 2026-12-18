import { act, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { describe, expect, it } from "vitest";
import { RichTextField } from "./RichTextField";
import type { EditorDocument } from "./schema";

type Form = { notes: EditorDocument | null };

const doc = [
  { id: "a", type: "paragraph", props: {}, content: [{ type: "text", text: "bonjour", styles: {} }], children: [] },
] as unknown as EditorDocument;

let form: ReturnType<typeof useForm<Form>>;

function Harness(props: { help?: string; disabled?: boolean; required?: boolean; variant?: "compact" | "document" }) {
  form = useForm<Form>({ defaultValues: { notes: doc } });
  // formState is a subscription proxy: reading `touchedFields` while rendering subscribes to it.
  void form.formState.touchedFields;
  return (
    <RichTextField
      name="notes"
      control={form.control}
      label="Notes"
      {...(props.help ? { help: props.help } : {})}
      {...(props.disabled ? { disabled: true } : {})}
      {...(props.variant ? { variant: props.variant } : {})}
      rules={props.required ? { required: "Champ obligatoire" } : {}}
    />
  );
}

describe("RichTextField", () => {
  it("points the editable region's name at the label and shows the form value", async () => {
    render(<Harness help="Visible par l'équipe" />);
    const box = await screen.findByRole("textbox", { name: "Notes" });
    expect(box.textContent).toContain("bonjour");
    const help = screen.getByText("Visible par l'équipe");
    expect(box.getAttribute("aria-describedby")).toBe(help.id);
    expect(box.getAttribute("aria-invalid")).toBeNull();
  });

  it("follows form.reset and setValue, and writes edits back to the form", async () => {
    render(<Harness />);
    const box = await screen.findByRole("textbox", { name: "Notes" });
    act(() => form.setValue("notes", null));
    expect(box.textContent).toBe("");
    const next = [{ ...doc[0], content: [{ type: "text", text: "nouveau", styles: {} }] }] as unknown as EditorDocument;
    act(() => form.reset({ notes: next }));
    expect(box.textContent).toContain("nouveau");
    expect(form.getValues("notes")).toEqual(next);
  });

  it("focuses the editor when a submit fails validation (field.ref)", async () => {
    render(<Harness required />);
    const box = await screen.findByRole("textbox", { name: "Notes" });
    act(() => form.setValue("notes", null));
    await act(async () => {
      await form.handleSubmit(() => {})();
    });
    await screen.findByRole("alert");
    expect(document.activeElement).toBe(box);
  });

  it("shows an error from the form with aria-invalid and aria-describedby", async () => {
    render(<Harness help="Aide" required />);
    const box = await screen.findByRole("textbox", { name: "Notes" });
    act(() => form.setError("notes", { type: "server", message: "Trop long" }));
    const error = await screen.findByRole("alert");
    expect(error.textContent).toBe("Trop long");
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(box.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
  });

  it("disables the editor when the field is disabled, and supports the document variant", async () => {
    const { container } = render(<Harness disabled variant="document" />);
    await screen.findByRole("textbox", { name: "Notes", hidden: true });
    expect(container.querySelector(".harvey-editor")?.hasAttribute("inert")).toBe(true);
    expect(container.querySelector(".harvey-field")?.getAttribute("data-variant")).toBe("document");
  });

  it("marks the field touched when the focus leaves the editor", async () => {
    const { container } = render(<Harness />);
    await screen.findByRole("textbox", { name: "Notes" });
    const root = container.querySelector(".harvey-editor") as HTMLElement;
    expect(form.formState.touchedFields.notes).toBeUndefined();
    act(() => {
      root.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    });
    expect(form.formState.touchedFields.notes).toBe(true);
  });
});
