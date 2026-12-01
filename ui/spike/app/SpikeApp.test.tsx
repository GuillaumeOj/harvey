import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { SpikeApp } from "./SpikeApp";

beforeAll(() => {
  // jsdom lacks these: the screen reads the OS appearance, ProseMirror builds ClipboardEvents.
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  if (!("ClipboardEvent" in globalThis)) Object.assign(globalThis, { ClipboardEvent: class extends Event {} });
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
});
