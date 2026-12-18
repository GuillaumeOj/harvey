import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { Plus } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("title (h2), text, action; the drawing is decorative and masked", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { container } = render(
      <EmptyState
        illustration="clients"
        title="Aucun client pour le moment"
        text="Les clients apparaîtront ici."
        action={{ label: "Nouveau client", onClick, icon: Plus }}
      />,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Aucun client pour le moment" })).toBeInTheDocument();
    expect(screen.getByText("Les clients apparaîtront ici.")).toBeInTheDocument();
    const drawing = container.querySelector("[data-illustration]") as HTMLElement;
    expect(drawing).toHaveAttribute("aria-hidden", "true");
    expect(drawing).toHaveClass("bg-muted-foreground", "size-(--kit-illustration)");
    expect(drawing.dataset.illustration).toBe("clients");
    await user.click(screen.getByRole("button", { name: "Nouveau client" }));
    expect(onClick).toHaveBeenCalledOnce();
    const { violations } = await axe.run(container, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(violations).toEqual([]);
  });

  it("without illustration, text or action only the title shows (« Bientôt disponible »)", () => {
    const { container } = render(<EmptyState title="Bientôt disponible" />);
    expect(container.querySelector("[data-illustration]")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelectorAll("p")).toHaveLength(0);
  });
});
