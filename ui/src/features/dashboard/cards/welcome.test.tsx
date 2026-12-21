import { mockIPC } from "@tauri-apps/api/mocks";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { teardownTauriMocks } from "@/test/tauri";
import { payload, renderDashboard } from "../testing";

afterEach(async () => {
  await teardownTauriMocks();
});

describe("welcome banner", () => {
  it("shows while the payload has `welcome`, with its three actions", async () => {
    const seen = vi.fn();
    mockIPC((cmd) => {
      seen(cmd);
      if (cmd === "dashboard_get") return payload({ welcome: {} as never });
      return null;
    });
    renderDashboard();
    const banner = await screen.findByRole("group", { name: "Bienvenue dans Harvey." });
    expect(banner).toHaveTextContent("Ajoutez un premier client ou un prospect");
    expect(within(banner).getByRole("link", { name: "Voir les clients" })).toHaveAttribute("href", "/clients");
    expect(within(banner).getByRole("link", { name: "Voir les prospects" })).toHaveAttribute("href", "/prospects");
    await userEvent.click(within(banner).getByRole("button", { name: "Ouvrir les réglages" }));
    await vi.waitFor(() => expect(seen).toHaveBeenCalledWith("settings_window_open"));
  });

  it("is absent when `welcome` is None", async () => {
    mockIPC((cmd) => (cmd === "dashboard_get" ? payload() : null));
    renderDashboard();
    await screen.findByText("Vendredi 18 décembre 2026");
    expect(screen.queryByRole("group", { name: "Bienvenue dans Harvey." })).toBeNull();
  });
});
