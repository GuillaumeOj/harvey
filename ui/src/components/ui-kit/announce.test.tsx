import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AnnounceProvider, useAnnounce } from "./announce";
import { SettingGroup } from "./SettingGroup";

function Save() {
  const announce = useAnnounce();
  return (
    <button type="button" onClick={() => announce("Nom : enregistré")}>
      Enregistrer
    </button>
  );
}

describe("AnnounceProvider", () => {
  it("writes a message into its one polite region, again when repeated", async () => {
    const user = userEvent.setup();
    render(
      <AnnounceProvider>
        <Save />
      </AnnounceProvider>,
    );
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toBeEmptyDOMElement();
    await user.click(screen.getByRole("button"));
    await vi.waitFor(() => expect(region).toHaveTextContent("Nom : enregistré"));
    await user.click(screen.getByRole("button"));
    expect(region).toBeEmptyDOMElement();
    await act(() => vi.waitFor(() => expect(region).toHaveTextContent("Nom : enregistré")));
  });

  it("is silent without a provider", async () => {
    const user = userEvent.setup();
    render(<Save />);
    await user.click(screen.getByRole("button"));
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("SettingGroup", () => {
  it("puts an action beside its title, and dividers and margin are optional", () => {
    render(
      <SettingGroup title="Sociétés" action={<button type="button">Ajouter</button>} divided={false} spaced={false}>
        <p>Aucune société rattachée.</p>
      </SettingGroup>,
    );
    const group = screen.getByRole("group", { name: "Sociétés" });
    expect(group).not.toHaveClass("divide-y");
    expect(group.closest("section")).not.toHaveClass("mb-6");
    expect(screen.getByRole("button", { name: "Ajouter" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Sociétés" })).toBeInTheDocument();
  });
});
