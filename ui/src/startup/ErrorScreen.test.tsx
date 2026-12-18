import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { copyFor, ErrorScreen } from "@/startup/ErrorScreen";

describe("ErrorScreen", () => {
  it("shows the schema_mismatch copy in one alert, never the kind", () => {
    render(<ErrorScreen kind="schema_mismatch" onQuit={() => {}} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Version de Harvey trop ancienne");
    expect(alert).toHaveTextContent("Mettez Harvey à jour.");
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("titre-page");
    expect(alert).not.toHaveTextContent("schema_mismatch");
    expect(screen.getByRole("main")).toHaveAttribute("data-tauri-drag-region");
  });

  it("maps every kind and falls back for unknown ones", () => {
    expect(copyFor("migration_failed").title).toBe("Mise à jour impossible");
    expect(copyFor("maintenance").title).toBe("Harvey est en maintenance");
    expect(copyFor("storage").title).toBe("Base de données inaccessible");
    expect(copyFor("internal").title).toBe("Harvey ne peut pas démarrer");
    expect(copyFor("whatever")).toEqual(copyFor("internal"));
    expect(copyFor("toString")).toEqual(copyFor("internal"));
  });

  it("focuses « Quitter » on mount and quits on Enter", async () => {
    const onQuit = vi.fn();
    render(<ErrorScreen kind="internal" onQuit={onQuit} />);
    const button = screen.getByRole("button", { name: "Quitter" });
    expect(button).toHaveFocus();
    expect(button).toHaveClass("focus-visible:ring-ring");
    await userEvent.keyboard("{Enter}");
    expect(onQuit).toHaveBeenCalledTimes(1);
  });
});
