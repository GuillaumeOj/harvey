import { zodResolver } from "@hookform/resolvers/zod";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { RichTextSlot } from "../form/RichTextSlot";
import { TextField } from "../form/TextField";
import { openQuickCreate, QuickCreateHost, registerQuickCreateModal } from "./host";
import { QuickCreateModal, useQuickCreateClose } from "./QuickCreateModal";

const schema = z.object({
  name: z.string().min(1, "form.required"),
  email: z.string(),
  note: z.string(),
});
type Values = z.infer<typeof schema>;

interface ModalProps {
  onSubmit?: (values: Values) => Promise<undefined | (() => void)> | Promise<void>;
  onClose?: () => void;
  submitVerb?: { label: "firm.conflict.retry"; busy: "firm.saving" };
  submitDisabled?: boolean;
  submitLabel?: "contacts.duplicates.submit";
  statusLine?: ReactNode;
  /** Adds a button to the content, which asks for the close with this to run afterwards. */
  leave?: () => void;
}

function Leave({ then }: { then: () => void }) {
  const requestClose = useQuickCreateClose();
  return (
    <button type="button" onClick={() => requestClose(then)}>
      Partir
    </button>
  );
}

function NewClient({
  onSubmit = async () => {},
  onClose = () => {},
  submitVerb,
  submitDisabled,
  leave,
  ...slots
}: ModalProps) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "", email: "", note: "" } });
  return (
    <QuickCreateModal
      open
      title="empty.clients.action"
      form={form}
      onSubmit={onSubmit}
      onOpenChange={(open) => !open && onClose()}
      {...slots}
      {...(submitVerb && { submitVerb })}
      {...(submitDisabled !== undefined && { submitDisabled })}
    >
      <TextField name="name" label="Nom" required />
      <TextField name="email" label="Adresse e-mail" />
      <RichTextSlot
        name="note"
        label="Note"
        render={({ value, onChange, id }) => (
          <textarea
            id={id}
            value={typeof value === "string" ? value : ""}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      />
      {leave && <Leave then={leave} />}
    </QuickCreateModal>
  );
}

/** A page with an opener: the modal is mounted while open, as the host does. */
function Page(props: ModalProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Ouvrir
      </button>
      {open && (
        <NewClient
          {...props}
          onClose={() => {
            setOpen(false);
            props.onClose?.();
          }}
        />
      )}
    </>
  );
}

async function openPage(props: ModalProps = {}) {
  const user = userEvent.setup();
  render(<Page {...props} />);
  await user.click(screen.getByRole("button", { name: "Ouvrir" }));
  const dialog = await screen.findByRole("dialog", { name: "Nouveau client" });
  return { user, dialog };
}

const nameField = () => screen.getByRole("textbox", { name: "Nom" });

describe("QuickCreateModal", () => {
  it("is a modal dialog named by its title, focus on the first field, × last in tab order, no axe violation", async () => {
    const { user, dialog } = await openPage();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    await waitFor(() => expect(nameField()).toHaveFocus());
    expect(within(dialog).getByRole("button", { name: "Créer" })).toHaveAttribute("aria-keyshortcuts", "Meta+Enter");
    await user.tab(); // e-mail
    await user.tab(); // note
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Annuler" })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Créer" })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Fermer" })).toHaveFocus();
    expect((await axe.run(dialog)).violations).toEqual([]);
  });

  it("↩ in a single-line field submits; success closes and returns focus to the opener", async () => {
    const onSubmit = vi.fn(async () => {});
    const { user } = await openPage({ onSubmit });
    await user.type(nameField(), "Cabinet Delmas{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onSubmit).toHaveBeenCalledWith({ name: "Cabinet Delmas", email: "", note: "" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Ouvrir" })).toHaveFocus());
  });

  it("↩ in a multi-line field is a newline; ⌘↩ submits from there, and the hint says so", async () => {
    const onSubmit = vi.fn(async () => {});
    const { user, dialog } = await openPage({ onSubmit });
    await user.type(nameField(), "Delmas");
    expect(within(dialog).getByText("↩")).toBeInTheDocument();
    const note = within(dialog).getByRole("textbox", { name: /^Note/ });
    await user.click(note);
    await user.keyboard("ligne{Enter}deux");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(note).toHaveValue("ligne\ndeux");
    expect(within(dialog).getByText("⌘↩")).toBeInTheDocument();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ name: "Delmas", email: "", note: "ligne\ndeux" }));
  });

  it("a failed submit shows the field error and focuses the first invalid field", async () => {
    const onSubmit = vi.fn(async () => {});
    const { user, dialog } = await openPage({ onSubmit });
    await user.click(within(dialog).getByRole("button", { name: "Créer" }));
    await waitFor(() => expect(nameField()).toHaveFocus());
    expect(nameField()).toHaveAttribute("aria-invalid", "true");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submitting: locked (read-only, aria-disabled close), busy button, Échap and a second submit ignored", async () => {
    let resolve: () => void = () => {};
    const onSubmit = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    const onClose = vi.fn();
    const { user, dialog } = await openPage({ onSubmit, onClose });
    await user.type(nameField(), "Delmas{Enter}");
    const busy = await within(dialog).findByRole("button", { name: "Création…" });
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(nameField()).toHaveAttribute("readonly");
    expect(nameField()).toHaveFocus();
    expect(within(dialog).getByRole("button", { name: "Annuler" })).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}{Meta>}{Enter}{/Meta}{Escape}");
    await user.click(within(dialog).getByRole("button", { name: "Fermer" }));
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await act(async () => resolve());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("a server error shows the banner, keeps the values, focuses « Créer », and clears at the next submit", async () => {
    const onSubmit = vi
      .fn<(values: Values) => Promise<void>>()
      .mockRejectedValueOnce({ kind: "internal" })
      .mockResolvedValueOnce();
    const { user, dialog } = await openPage({ onSubmit });
    await user.type(nameField(), "Delmas{Enter}");
    const banner = await within(dialog).findByRole("alert");
    expect(banner).toHaveTextContent("Une erreur inattendue est survenue.");
    expect(nameField()).toHaveValue("Delmas");
    expect(nameField()).not.toHaveAttribute("readonly");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Créer" })).toHaveFocus());
    await user.click(within(dialog).getByRole("button", { name: "Créer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("brings the banner back into view when the body was scrolled", async () => {
    const onSubmit = vi.fn(async () => {
      throw { kind: "internal" };
    });
    const { user, dialog } = await openPage({ onSubmit });
    await user.type(nameField(), "Delmas");
    const body = dialog.querySelector("form > div") as HTMLElement;
    body.scrollTop = 120;
    await user.keyboard("{Enter}");
    expect(body).toContainElement(await within(dialog).findByRole("alert"));
    expect(body.scrollTop).toBe(0);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Créer" })).toHaveFocus());
  });

  it("a validation error on a field maps to it: no banner", async () => {
    const onSubmit = vi.fn(async () => {
      throw { kind: "validation", field: "email", key: "ref.wrong_list" };
    });
    const { user, dialog } = await openPage({ onSubmit });
    await user.type(nameField(), "Delmas{Enter}");
    const email = within(dialog).getByRole("textbox", { name: /^Adresse e-mail/ });
    await waitFor(() => expect(email).toHaveAttribute("aria-invalid", "true"));
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("a clean form closes at once on Échap, « Annuler », ×", async () => {
    const onClose = vi.fn();
    const { user } = await openPage({ onClose });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "Ouvrir" }));
    await user.click(await screen.findByRole("button", { name: "Annuler" }));
    expect(onClose).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Ouvrir" }));
    await user.click(await screen.findByRole("button", { name: "Fermer" }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("a dirty form asks first: « Continuer la saisie » keeps it, « Abandonner » closes", async () => {
    const onClose = vi.fn();
    const { user } = await openPage({ onClose });
    await user.type(nameField(), "Delmas");
    await user.keyboard("{Escape}");
    const confirm = await screen.findByRole("alertdialog", { name: "Abandonner la saisie\u00a0?" });
    await waitFor(() => expect(within(confirm).getByRole("button", { name: "Continuer la saisie" })).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog", { name: "Nouveau client" })).toBeInTheDocument();
    expect(nameField()).toHaveValue("Delmas");
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await user.click(await screen.findByRole("button", { name: "Abandonner" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Ouvrir" })).toHaveFocus());
  });

  it("gives the focus back to the field that had it when the input is kept", async () => {
    const { user } = await openPage();
    const email = screen.getByRole("textbox", { name: /^Adresse e-mail/ });
    await user.type(email, "a@b.fr");
    const ask = async (close: () => Promise<unknown>) => {
      await close();
      await screen.findByRole("alertdialog");
    };
    await ask(() => user.keyboard("{Escape}"));
    await user.click(screen.getByRole("button", { name: "Continuer la saisie" }));
    await waitFor(() => expect(email).toHaveFocus());
    await ask(() => user.keyboard("{Escape}"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(email).toHaveFocus());
    // Asked from a button of the footer, which is no field.
    await ask(() => user.click(screen.getByRole("button", { name: "Annuler" })));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(email).toHaveFocus());
  });
});

function Entry({ close }: { close: () => void }) {
  return <NewClient onClose={close} />;
}

describe("quick-create host", () => {
  afterEach(() => act(() => undefined));

  it("opens a registered modal by id, one at a time, and unregisters cleanly", async () => {
    const user = userEvent.setup();
    const off = registerQuickCreateModal({
      id: "client",
      labelKey: "empty.clients.action",
      render: (close) => <Entry close={close} />,
    });
    const offOther = registerQuickCreateModal({
      id: "other",
      labelKey: "nav.dossiers",
      render: () => <p>Autre</p>,
    });
    render(<QuickCreateHost />);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => openQuickCreate("missing"));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => openQuickCreate("client"));
    await screen.findByRole("dialog", { name: "Nouveau client" });
    act(() => openQuickCreate("other"));
    expect(screen.queryByText("Autre")).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    act(() => openQuickCreate("client"));
    await screen.findByRole("dialog");
    act(() => off());
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => openQuickCreate("other"));
    expect(screen.getByText("Autre")).toBeInTheDocument();
    act(() => offOther());
    expect(screen.queryByText("Autre")).toBeNull();
  });
});

it("the host hands the opening arguments to the modal, and only to that opening", () => {
  render(<QuickCreateHost />);
  const seen = vi.fn();
  let off = () => {};
  act(() => {
    off = registerQuickCreateModal({
      id: "with-args",
      labelKey: "nav.clients",
      render: (close, args) => {
        seen(args);
        return (
          <button type="button" onClick={close}>
            Fermer
          </button>
        );
      },
    });
  });
  act(() => openQuickCreate("with-args", undefined, { id: "p1" }));
  expect(seen).toHaveBeenLastCalledWith({ id: "p1" });
  act(() => screen.getByRole("button", { name: "Fermer" }).click());
  act(() => openQuickCreate("with-args"));
  expect(seen).toHaveBeenLastCalledWith(undefined);
  act(off);
});

describe("QuickCreateModal: submit verb, disabled submit and focus after", () => {
  it("names the button and the footer hint after the verb, idle and busy", async () => {
    let finish = () => {};
    const onSubmit = () => new Promise<void>((resolve) => (finish = resolve));
    const { user, dialog } = await openPage({
      onSubmit,
      submitVerb: { label: "firm.conflict.retry", busy: "firm.saving" },
    });
    expect(within(dialog).getAllByText("Enregistrer ma saisie")).toHaveLength(2);
    await user.keyboard("Martin{Enter}");
    expect(await within(dialog).findByRole("button", { name: "Enregistrement…" })).toHaveAttribute("aria-busy", "true");
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does nothing on submit while disabled, the button staying focusable", async () => {
    const onSubmit = vi.fn(async () => {});
    const { user, dialog } = await openPage({ onSubmit, submitDisabled: true });
    const button = within(dialog).getByRole("button", { name: "Créer" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toBeEnabled();
    await user.keyboard("Martin{Enter}");
    await user.click(button);
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("lets a successful submit say where focus goes, instead of the opener", async () => {
    const target = document.createElement("button");
    document.body.append(target);
    const { user } = await openPage({ onSubmit: async () => () => target.focus() });
    await user.keyboard("Martin{Enter}");
    await waitFor(() => expect(target).toHaveFocus());
    target.remove();
  });
});

describe("QuickCreateModal: submit label and status line", () => {
  it("renames the submit button alone: neither the hint nor the busy label", async () => {
    let finish = () => {};
    const onSubmit = () => new Promise<void>((resolve) => (finish = resolve));
    const { user, dialog } = await openPage({ onSubmit, submitLabel: "contacts.duplicates.submit" });
    expect(within(dialog).getByRole("button", { name: "Créer quand même" })).toBeInTheDocument();
    expect(within(dialog).getByText("Créer")).toBeInTheDocument();
    await user.keyboard("Martin{Enter}");
    expect(await within(dialog).findByRole("button", { name: "Création…" })).toBeInTheDocument();
    await act(async () => finish());
  });

  it.each<[string, ModalProps, string]>([
    ["shown", { statusLine: <p>En cours</p> }, "pb-[1.5rem]"],
    ["empty", { statusLine: null }, "pb-[1.5rem]"],
    ["never used", {}, "pb-6"],
  ])("keeps the room of a status line that is %s", async (_label, props, padding) => {
    const { dialog } = await openPage(props);
    expect(dialog.querySelector("form > div")).toHaveClass(padding);
    expect(within(dialog).queryAllByText("En cours")).toHaveLength(props.statusLine ? 1 : 0);
  });
});

describe("useQuickCreateClose", () => {
  const leaveButton = () => screen.getByRole("button", { name: "Partir" });

  it("closes a clean form at once, then runs the action in place of the focus return", async () => {
    const leave = vi.fn();
    const { user } = await openPage({ leave });
    await user.click(leaveButton());
    await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Ouvrir" })).not.toHaveFocus();
  });

  it("asks first when the form is dirty, and runs the action on « Abandonner »", async () => {
    const leave = vi.fn();
    const { user } = await openPage({ leave });
    await user.type(nameField(), "Delmas");
    await user.click(leaveButton());
    const confirm = await screen.findByRole("button", { name: "Abandonner" });
    expect(leave).not.toHaveBeenCalled();
    await user.click(confirm);
    await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
  });

  it.each([
    [
      "« Annuler »",
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole("button", { name: "Annuler" }));
        await user.click(await screen.findByRole("button", { name: "Abandonner" }));
      },
    ],
    [
      "a creation",
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(screen.getByRole("button", { name: "Créer" }));
      },
    ],
  ])("forgets the action when the user keeps typing, then closes with %s", async (_label, closeModal) => {
    const leave = vi.fn();
    const { user } = await openPage({ leave });
    await user.type(nameField(), "Delmas");
    await user.click(leaveButton());
    await user.click(await screen.findByRole("button", { name: "Continuer la saisie" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await closeModal(user);
    await waitFor(() => expect(screen.getByRole("button", { name: "Ouvrir" })).toHaveFocus());
    expect(leave).not.toHaveBeenCalled();
  });

  it("does nothing while submitting", async () => {
    let finish = () => {};
    const leave = vi.fn();
    const { user, dialog } = await openPage({
      leave,
      onSubmit: () => new Promise<void>((resolve) => (finish = resolve)),
    });
    await user.type(nameField(), "Delmas{Enter}");
    await within(dialog).findByRole("button", { name: "Création…" });
    await user.click(leaveButton());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await act(async () => finish());
    await waitFor(() => expect(screen.getByRole("button", { name: "Ouvrir" })).toHaveFocus());
    expect(leave).not.toHaveBeenCalled();
  });

  it("is refused outside a modal", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Leave then={() => {}} />)).toThrow("QuickCreateModal");
    vi.restoreAllMocks();
  });
});
