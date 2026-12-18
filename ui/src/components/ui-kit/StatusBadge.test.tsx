import { render, screen } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import type { RefColor } from "@/bindings";
import { LIST_PALETTE } from "./listPalette";
import { StatusBadge } from "./StatusBadge";

const COLORS = Object.keys(LIST_PALETTE) as RefColor[];

describe("listPalette", () => {
  it("maps the ten list colours to their own tokens, static classes", () => {
    expect(COLORS).toHaveLength(10);
    for (const color of COLORS) {
      expect(LIST_PALETTE[color].dot).toBe(`bg-liste-${color}`);
      expect(LIST_PALETTE[color].badge).toBe(`border-liste-${color} bg-liste-${color}-fond text-liste-${color}`);
    }
  });
});

describe("StatusBadge", () => {
  it("the label is always text, in the colour's classes", () => {
    render(<StatusBadge color="ocre" label="Actif" />);
    expect(screen.getByText("Actif").parentElement).toHaveClass("border-liste-ocre", "bg-liste-ocre-fond");
  });

  it("table size reads « désactivé » to screen readers only; detail size shows it", () => {
    const { rerender } = render(<StatusBadge color="taupe" label="Actif" inactive />);
    const table = screen.getByText("Actif").parentElement as HTMLElement;
    expect(table).toHaveClass("border-dashed", "bg-muted", "h-(--kit-pastille-hauteur)");
    expect(screen.getByText(/désactivé/)).toHaveClass("sr-only");
    rerender(<StatusBadge color="taupe" label="Actif" inactive size="detail" />);
    expect(screen.getByText(/désactivé/)).not.toHaveClass("sr-only");
    expect(screen.getByText("Actif").parentElement).toHaveClass("h-(--kit-pastille-hauteur-detail)");
  });

  it("an active badge says nothing more", () => {
    render(<StatusBadge color="pin" label="Actif" />);
    expect(screen.queryByText(/désactivé/)).toBeNull();
  });

  it("has no axe violation, in every colour and both sizes", async () => {
    const { container } = render(
      <ul>
        {COLORS.flatMap((c) => [
          <li key={`${c}-t`}>
            <StatusBadge color={c} label={c} />
          </li>,
          <li key={`${c}-d`}>
            <StatusBadge color={c} label={c} inactive size="detail" />
          </li>,
        ])}
      </ul>,
    );
    const { violations } = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(violations).toEqual([]);
  });
});
