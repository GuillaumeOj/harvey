import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Checkbox } from "./checkbox";
import { RadioGroup, RadioGroupItem } from "./radio-group";

describe("Checkbox indicator", () => {
  it.each([
    [true, "check"],
    ["indeterminate" as const, "minus"],
  ])("fills the box and centres a 12 px icon (%s)", (checked, _name) => {
    const { container } = render(<Checkbox checked={checked} aria-label="x" />);
    const indicator = container.querySelector('[data-slot="checkbox-indicator"]');
    expect(indicator).not.toBeNull();
    for (const cls of ["grid", "size-full", "place-items-center"]) expect(indicator).toHaveClass(cls);
    const icon = indicator?.querySelector("svg");
    expect(icon).toHaveClass("block", "size-3");
    // The frames draw a 2 px stroke: lucide scales the 24-unit stroke by 24/12 when absolute.
    expect(icon).toHaveAttribute("width", "12");
    expect(icon).toHaveAttribute("stroke-width", "4");
  });
});

describe("RadioGroup indicator", () => {
  it("is a block 6 px dot centred by the item", () => {
    const { container } = render(
      <RadioGroup value="a">
        <RadioGroupItem value="a" aria-label="a" />
      </RadioGroup>,
    );
    const item = container.querySelector('[data-slot="radio-group-item"]');
    expect(item).toHaveClass("flex", "items-center", "justify-center");
    expect(container.querySelector('[data-slot="radio-group-indicator"]')).toHaveClass("block", "size-1.5");
  });
});
