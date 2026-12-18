import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LoadingScreen } from "@/startup/LoadingScreen";

describe("LoadingScreen", () => {
  it("announces the line politely and hides the ring", async () => {
    const { container } = render(<LoadingScreen />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("Ouverture de Harvey…");
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    await waitFor(() => expect(status).toHaveClass("opacity-100"));
  });

  it("has no focusable element", () => {
    render(<LoadingScreen />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lets the window be dragged (overlay title bar: no native strip)", () => {
    render(<LoadingScreen />);
    expect(screen.getByRole("main")).toHaveAttribute("data-tauri-drag-region");
  });
});
