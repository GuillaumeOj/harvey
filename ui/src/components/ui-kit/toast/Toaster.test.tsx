import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useShortcutListener } from "@/app/shortcuts";
import { IpcError } from "@/lib/ipc";
import { ConfirmDialog } from "../ConfirmDialog";
import { areToastsPaused, resetToasts, toast, toastUndo } from "./store";
import { Toaster } from "./Toaster";

function Shell({ children }: { children?: React.ReactNode }) {
  useShortcutListener();
  return (
    <>
      <main>
        <h1 tabIndex={-1}>Clients</h1>
        <button type="button">Ouvrir</button>
        {children}
      </main>
      <Toaster />
    </>
  );
}

function WithDialog() {
  const [open, setOpen] = useState(true);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      title="Supprimer ?"
      consequences={<p>Irréversible.</p>}
      confirmLabel="Supprimer"
      onConfirm={() => {}}
    />
  );
}

/** ⌥⌘T as WebKit sends it: ⌥ turns the letter into "†", the physical key is `KeyT`. */
const chord = () => fireEvent.keyDown(window, { key: "†", code: "KeyT", altKey: true, metaKey: true });

beforeEach(() => resetToasts());
afterEach(() => {
  // Unmount first: the reset would update a mounted Toaster.
  cleanup();
  resetToasts();
});

describe("Toaster", () => {
  it("shows the message, newest first, in a region named with the chord; announces politely", async () => {
    render(<Shell />);
    expect(screen.queryByRole("region")).toBeNull();
    act(() => void toast.success("Client créé"));
    act(() => void toast.info("Synchronisé"));
    const region = screen.getByRole("region", { name: "Notifications (⌥⌘T pour y aller)" });
    expect(
      within(region)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining("Synchronisé"), expect.stringContaining("Client créé")]);
    // The e2e specs find a toast by them.
    expect(screen.getAllByTestId("toast").map((li) => li.dataset.toastKind)).toEqual(["info", "success"]);
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByRole("status")).toHaveTextContent("Synchronisé");
  });

  it("an error toast keeps its close button visible; the others reveal it on hover or focus", () => {
    render(<Shell />);
    act(() => void toast.error("Échec"));
    act(() => void toast.success("Fait"));
    const [success, error] = screen.getAllByRole("button", { name: "Fermer la notification" });
    expect(success).toHaveClass("opacity-0");
    expect(error).not.toHaveClass("opacity-0");
  });

  it("the close button dismisses", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    act(() => void toast.success("Fait"));
    await user.click(screen.getByRole("button", { name: "Fermer la notification" }));
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  });

  it("an undo toast announces how to undo it; Annuler runs onUndo once, closes, confirms with an info toast", async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    render(<Shell />);
    act(() => void toastUndo({ message: "Client archivé", onUndo, undoneMessage: "Archivage annulé" }));
    expect(screen.getByRole("status")).toHaveTextContent("Client archivé. Pour annuler : ⌥⌘T.");
    const undo = screen.getByRole("button", { name: "Annuler" });
    await user.dblClick(undo);
    expect(onUndo).toHaveBeenCalledOnce();
    expect(await within(screen.getByRole("region")).findByText("Archivage annulé")).toBeInTheDocument();
    await waitFor(() => expect(within(screen.getByRole("region")).queryByText("Client archivé")).toBeNull());
  });

  it("an action has its name, is announced with the way to it, and runs", async () => {
    const run = vi.fn();
    const user = userEvent.setup();
    render(<Toaster />);
    const action = { label: "Ouvrir la fiche", name: "Ouvrir la fiche de Camille", run };
    act(() => void toast.success("Prospect converti en client", { action }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Prospect converti en client\. Ouvrir la fiche\s: ⌥⌘T\.$/);
    await user.click(screen.getByRole("button", { name: "Ouvrir la fiche de Camille" }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("a failed undo says so, with the error's text on the next line", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    act(
      () =>
        void toastUndo({
          message: "Client archivé",
          onUndo: () => Promise.reject(new IpcError({ kind: "not_found" } as never)),
        }),
    );
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    const failed = await screen.findByText("L’annulation a échoué.");
    expect(failed.nextElementSibling).toHaveTextContent(/\S/);
  });

  it("an undo toast has a countdown bar, and « n s » for reduced motion", () => {
    render(<Shell />);
    act(() => void toastUndo({ message: "Archivé", onUndo: () => {}, durationMs: 5000 }));
    const bar = document.querySelector<HTMLElement>('[style*="toast-countdown"]');
    expect(bar?.style.animation).toContain("5000ms");
    expect(screen.getByText("5 s")).toHaveAttribute("aria-hidden", "true");
    act(() => void toast.success("Pas de barre"));
    expect(document.querySelectorAll('[style*="toast-countdown"]')).toHaveLength(1);
  });

  it("hover and focus pause the countdown of every toast, leaving resumes it", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    act(() => void toast.success("Fait"));
    const region = screen.getByRole("region");
    fireEvent.pointerEnter(region);
    await waitFor(() => expect(areToastsPaused()).toBe(true));
    fireEvent.pointerLeave(region);
    await waitFor(() => expect(areToastsPaused()).toBe(false));
    await user.tab();
    await user.tab();
    await waitFor(() => expect(areToastsPaused()).toBe(true));
    await user.click(document.body);
    await waitFor(() => expect(areToastsPaused()).toBe(false));
  });

  it("a window in the background pauses, coming back resumes", async () => {
    render(<Shell />);
    act(() => void toast.success("Fait"));
    fireEvent.blur(window);
    await waitFor(() => expect(areToastsPaused()).toBe(true));
    fireEvent.focus(window);
    await waitFor(() => expect(areToastsPaused()).toBe(false));
  });

  it("⌥⌘T focuses the newest toast's Annuler (else its close button); Échap dismisses it and returns focus", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    chord();
    expect(document.body).toHaveFocus();
    const opener = screen.getByRole("button", { name: "Ouvrir" });
    opener.focus();
    act(() => void toast.success("Fait"));
    act(() => void toastUndo({ message: "Client archivé", onUndo: () => {} }));
    chord();
    expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus();
    await user.keyboard("{Tab}");
    expect(screen.getAllByRole("button", { name: "Fermer la notification" })[0]).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByText("Client archivé", { selector: "p" })).toBeNull());
    expect(opener).toHaveFocus();
    chord();
    expect(screen.getByRole("button", { name: "Fermer la notification" })).toHaveFocus();
  });

  it("Échap returns to the page heading when the opener is gone", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Shell />);
    act(() => void toast.success("Fait"));
    chord();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("heading", { name: "Clients" })).toHaveFocus();
    rerender(<Shell />);
  });

  it("works from inside an open dialog: the toast takes focus and the dialog's trap lets it be", async () => {
    const user = userEvent.setup();
    render(
      <Shell>
        <WithDialog />
      </Shell>,
    );
    await screen.findByRole("alertdialog");
    act(() => void toastUndo({ message: "Client archivé", onUndo: () => {} }));
    chord();
    const undo = within(screen.getByRole("region")).getByRole("button", { name: "Annuler" });
    await waitFor(() => expect(undo).toHaveFocus());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(undo).toHaveFocus();
    // Échap on the toast dismisses it, not the dialog; focus goes back into the dialog.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toContainElement(document.activeElement as HTMLElement);
  });

  it("a click on a toast is not an outside click for the dialog under it", () => {
    render(<Shell />);
    act(() => void toast.success("Fait"));
    const outside = vi.fn();
    document.addEventListener("pointerdown", outside);
    fireEvent.pointerDown(screen.getByText("Fait", { selector: "p" }));
    document.removeEventListener("pointerdown", outside);
    expect(outside).not.toHaveBeenCalled();
  });

  it("a toast fades out in its place before it goes; the region is a live region the modal lock keeps", async () => {
    render(<Shell />);
    let id = "";
    act(() => {
      id = toast.success("Fait");
    });
    expect(screen.getByRole("region")).toHaveAttribute("aria-live", "off");
    act(() => toast.dismiss(id));
    expect(screen.getByText("Fait", { selector: "p" }).closest("li")).toHaveAttribute("inert");
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  });

  it("closing with the keyboard hands focus back and resumes the countdown", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    act(() => void toast.success("Un"));
    act(() => void toast.success("Deux"));
    chord();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(areToastsPaused()).toBe(false));
  });

  it("Échap elsewhere does not touch the toasts", async () => {
    const user = userEvent.setup();
    render(<Shell />);
    act(() => void toast.success("Fait"));
    await user.keyboard("{Escape}");
    expect(within(screen.getByRole("region")).getByText("Fait")).toBeInTheDocument();
  });

  it("has no axe violation, with and without an undo toast", async () => {
    const { container } = render(<Shell />);
    const run = async () =>
      (
        await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })
      ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`);
    expect(await run()).toEqual([]);
    act(() => void toast.error("Échec\nDétail"));
    act(() => void toastUndo({ message: "Archivé", onUndo: () => {} }));
    expect(await run()).toEqual([]);
  });

  it("an action toast announces how to reach it; ⌥⌘T goes there; it runs once and closes the toast", async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    render(<Shell />);
    act(
      () => void toast.error("La sauvegarde a échoué. Disque plein.", { action: { label: "Voir les détails", run } }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "La sauvegarde a échoué. Disque plein. Voir les détails : ⌥⌘T.",
    );
    expect(document.querySelector('[style*="toast-countdown"]')).toBeNull();
    chord();
    const button = screen.getByRole("button", { name: "Voir les détails" });
    expect(button).toHaveFocus();
    await user.dblClick(button);
    expect(run).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
  });
});
