import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { dispatchTransfer } from "../test-utils";
import { SpikeApp } from "./SpikeApp";

beforeAll(() => {
  // jsdom has no matchMedia: the screen reads the OS appearance (test-utils adds ClipboardEvent).
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

const editorText = () => document.querySelector(".bn-editor")?.textContent ?? "";

describe("SpikeApp", () => {
  it("mounts the editor with the sample document and the French controls", async () => {
    render(<SpikeApp />);
    await waitFor(() => expect(editorText()).toContain("Note de dossier — exemple"));
    expect(document.querySelector(".harvey-callout[data-variant=warning]")).not.toBeNull();
    expect(document.querySelector(".harvey-chip[data-entity=person]")?.textContent).toBe("@Camille Fictive");
    expect(document.querySelector(".harvey-chip[data-date]")?.textContent).toBe("12/03/2027");
    for (const label of [
      "Document vide",
      "Charger le document de 50 pages",
      "Lancer les vérifications automatiques",
      "Copier le rapport",
      "Thème : système",
      "Afficher le presse-papiers",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole("complementary", { name: "Diagnostic" })).toBeInTheDocument();
  });

  it("empties the document and cycles the theme on <html>", async () => {
    const user = userEvent.setup();
    render(<SpikeApp />);
    await waitFor(() => expect(editorText()).toContain("Note de dossier"));
    await user.click(screen.getByRole("button", { name: "Document vide" }));
    expect(editorText()).not.toContain("Note de dossier");
    expect(screen.getByRole("status")).toHaveTextContent("Document vide.");

    await user.click(screen.getByRole("button", { name: "Thème : système" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    await user.click(screen.getByRole("button", { name: "Thème : clair" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    await user.click(screen.getByRole("button", { name: "Thème : sombre" }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("shows the clipboard panel when asked", async () => {
    const user = userEvent.setup();
    render(<SpikeApp />);
    await user.click(screen.getByRole("button", { name: "Afficher le presse-papiers" }));
    expect(screen.getByText("Collez quelque chose dans l'éditeur (⌘V).")).toBeInTheDocument();
  });

  it("shows the last paste: timing, sizes per type, a bounded preview with data: URIs elided, full copies", async () => {
    const user = userEvent.setup({ delay: null });
    render(<SpikeApp />);
    await waitFor(() => expect(editorText()).toContain("Note de dossier"));
    await user.click(screen.getByRole("button", { name: "Afficher le presse-papiers" }));
    const image = `data:image/png;base64,${"A".repeat(200_000)}`;
    const html = `<p><img src="${image}"></p><p>Ligne <strong>fictive</strong></p>${`<p>${"suite ".repeat(20)}</p>`.repeat(200)}`;
    const editorDom = document.querySelector(".ProseMirror");
    if (!editorDom) throw new Error("editor not mounted");
    act(() => {
      dispatchTransfer(editorDom, "paste", { "text/html": html, "text/plain": "Ligne fictive" });
    });

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/^Collage : \d+ blocs en \d+ ms/));
    const types = screen.getByRole("list", { name: "Types du presse-papiers" });
    expect(types).toHaveTextContent(`text/html : ${html.length.toLocaleString("fr-FR").replace(/\s/g, " ")} o`);
    expect(types).toHaveTextContent("text/plain : 13 o");
    const preview = screen.getByLabelText("Aperçu text/html").textContent ?? "";
    expect(preview).toContain(`data:… (${image.length} o)`);
    expect(preview).toContain("tronqué");
    expect(preview.length).toBeLessThan(21_000);
    expect(document.querySelector("textarea")).toBeNull();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByRole("button", { name: "Copier text/html" }));
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied).not.toContain("AAAA");
    expect(copied).toBe(html.replace(image, `data:… (${image.length} o)`));
    await user.click(screen.getByRole("button", { name: "Copier text/plain" }));
    expect(writeText).toHaveBeenLastCalledWith("Ligne fictive");
  });

  it("counts a Finder file drop on the header, records its types and count (no name), and says the block did not move", async () => {
    render(<SpikeApp />);
    await waitFor(() => expect(editorText()).toContain("Note de dossier"));
    const header = screen.getByRole("heading", { name: "Spike BlockNote" }).parentElement as HTMLElement;
    const file = "file:///Users/exemple/dossier-secret.pdf";
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { types: ["Files", "text/uri-list"], getData: () => file, files: [{ name: "dossier-secret.pdf" }] },
    });
    act(() => {
      header.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    const panel = screen.getByRole("complementary", { name: "Diagnostic" });
    expect(panel).toHaveTextContent("Dépôts de fichiers bloqués1");
    expect(panel).toHaveTextContent("Types du dernier fichier bloquéFiles, text/uri-list (1 fichier)");
    expect(panel).toHaveTextContent("Types du dernier dépôtFiles, text/uri-list (1 fichier)");
    expect(panel).toHaveTextContent("Bloc déplacé—");
    expect(panel).not.toHaveTextContent("dossier-secret");
    expect(panel).toHaveTextContent("désactivé");
  });
});
