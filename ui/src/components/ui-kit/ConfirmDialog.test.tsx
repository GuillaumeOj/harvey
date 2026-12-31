import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { IpcError } from "@/lib/ipc";
import { ConfirmDialog, type ConfirmDialogProps, normalizeConfirmText } from "./ConfirmDialog";

function Host(props: Partial<ConfirmDialogProps> & { onClosed?: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Ouvrir
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) props.onClosed?.();
        }}
        title="Supprimer ce client ?"
        consequences={<p>Cette action est irréversible.</p>}
        confirmLabel="Supprimer définitivement"
        onConfirm={() => {}}
        {...props}
      />
    </>
  );
}

describe("normalizeConfirmText", () => {
  it("trims, collapses spaces, ignores case and accents", () => {
    expect(normalizeConfirmText("  Société   DURAND ")).toBe("societe durand");
    expect(normalizeConfirmText("societe durand")).toBe(normalizeConfirmText("Société Durand"));
  });
});

describe("ConfirmDialog", () => {
  it("is an alertdialog named by its title and described by the consequences, focus on « Annuler »", async () => {
    render(<Host />);
    const dialog = await screen.findByRole("alertdialog", { name: "Supprimer ce client ?" });
    expect(dialog).toHaveAccessibleDescription("Cette action est irréversible.");
    await waitFor(() => expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus());
  });

  it("↩ on the initial focus cancels; Échap cancels; outside click cancels", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClosed = vi.fn();
    render(<Host onConfirm={onConfirm} onClosed={onClosed} />);
    await screen.findByRole("alertdialog");
    await user.keyboard("{Enter}");
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Ouvrir" }));
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    expect(onClosed).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Ouvrir" }));
    await screen.findByRole("alertdialog");
    const overlay = document.querySelector('[data-slot="alert-dialog-overlay"]') as HTMLElement;
    await user.click(overlay);
    expect(onClosed).toHaveBeenCalledTimes(3);
  });

  it("confirm runs onConfirm then closes", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClosed = vi.fn();
    render(<Host onConfirm={onConfirm} onClosed={onClosed} />);
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("busy: spinner state, both buttons inert, Échap and outside click ignored, then closes", async () => {
    const user = userEvent.setup();
    let finish: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const onClosed = vi.fn();
    render(<Host onConfirm={onConfirm} onClosed={onClosed} />);
    const confirm = await screen.findByRole("button", { name: "Supprimer définitivement" });
    await user.click(confirm);
    expect(confirm).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alertdialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("En cours…");
    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await user.click(document.querySelector('[data-slot="alert-dialog-overlay"]') as HTMLElement);
    expect(onClosed).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(onClosed).toHaveBeenCalledOnce());
  });

  it("the busy status is empty when idle; « Supprimer définitivement » stays in the catalog for the pages", async () => {
    render(<Host onConfirm={() => {}} onClosed={() => {}} />);
    await screen.findByRole("alertdialog");
    expect(screen.getByRole("alertdialog")).not.toHaveAttribute("aria-busy");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(t("confirm.delete_forever")).toBe("Supprimer définitivement");
  });

  it("error: stays open with a role=alert message, buttons active, focus back on « Annuler »", async () => {
    const user = userEvent.setup();
    const onClosed = vi.fn();
    const onConfirm = vi.fn(() => Promise.reject(new IpcError({ kind: "not_found" } as never)));
    render(<Host onConfirm={onConfirm} onClosed={onClosed} />);
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/\S/);
    expect(onClosed).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Supprimer définitivement" })).not.toHaveAttribute("aria-busy");
  });

  it("typed variant: focus on the field, button disabled until it matches (accents and case ignored), ↩ only when matched", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClosed = vi.fn();
    render(<Host confirmText="Société Durand" onConfirm={onConfirm} onClosed={onClosed} />);
    const field = await screen.findByLabelText(/Saisissez/);
    await waitFor(() => expect(field).toHaveFocus());
    const button = screen.getByRole("button", { name: "Supprimer définitivement" });
    expect(button).toBeDisabled();
    await user.keyboard("{Enter}");
    expect(onConfirm).not.toHaveBeenCalled();
    await user.type(field, "societe  durand");
    expect(button).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("Le bouton « Supprimer définitivement » est disponible.");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
  });

  it("the typed field is cleared on each opening", async () => {
    const user = userEvent.setup();
    render(<Host confirmText="abc" />);
    await user.type(await screen.findByLabelText(/Saisissez/), "ab");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Ouvrir" }));
    expect(await screen.findByLabelText(/Saisissez/)).toHaveValue("");
  });

  it("neutral tone with its own cancel label", async () => {
    render(<Host tone="neutral" cancelLabel="Continuer la saisie" confirmLabel="Abandonner" />);
    expect(await screen.findByRole("button", { name: "Continuer la saisie" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abandonner" })).toHaveClass("bg-primary");
  });

  it("with an alternative: stacked buttons, the alternative closes and runs, the confirmation is secondary", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onClosed = vi.fn();
    render(<Host alternative={{ label: "Ailleurs", onSelect }} confirmLabel="Quand même" onClosed={onClosed} />);
    const dialog = await screen.findByRole("alertdialog");
    const names = [...dialog.querySelectorAll("button")].map((button) => button.textContent);
    expect(names).toEqual(["Ailleurs", "Annuler", "Quand même"]);
    expect(screen.getByRole("button", { name: "Ailleurs" })).toHaveClass("bg-primary", "w-full");
    expect(screen.getByRole("button", { name: "Quand même" })).toHaveClass("bg-card", "w-full");
    await user.click(screen.getByRole("button", { name: "Ailleurs" }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it("the text is a tab stop only while it overflows", async () => {
    const text = () => document.querySelector('[data-slot="confirm-dialog-text"]') as HTMLElement;
    const { unmount } = render(<Host />);
    await screen.findByRole("alertdialog");
    expect(text()).not.toHaveAttribute("tabindex");
    expect(text()).not.toHaveClass("border-b");
    unmount();
    const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(500);
    render(<Host />);
    await screen.findByRole("alertdialog");
    await waitFor(() => expect(text()).toHaveAttribute("tabindex", "0"));
    expect(text()).toHaveClass("border-b");
    // Initial focus stays on « Annuler ».
    await waitFor(() => expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus());
    height.mockRestore();
  });

  it("has no axe violation (default, typed)", async () => {
    const { baseElement, rerender } = render(<Host />);
    await screen.findByRole("alertdialog");
    const run = async () =>
      (
        await axe.run(baseElement, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })
      ).violations.map((v) => v.id);
    expect(await run()).toEqual([]);
    rerender(<Host confirmText="x" />);
    expect(await run()).toEqual([]);
  });
});

describe("ConfirmDialog without a confirmation", () => {
  it("offers only the way out, focused", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Suppression impossible"
        consequences={<p>La fiche est déjà archivée.</p>}
        cancelLabel="Fermer"
      />,
    );
    const dialog = await screen.findByRole("alertdialog", { name: "Suppression impossible" });
    expect(within(dialog).getAllByRole("button")).toHaveLength(1);
    const close = within(dialog).getByRole("button", { name: "Fermer" });
    expect(close).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
