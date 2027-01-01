import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { RadioCards } from "./RadioCards";

const cards = ["a", "b", "c"].map((value) => ({ value, label: value, help: `Aide ${value}`, example: "1" }));

function setup(props = {}) {
  const onChange = vi.fn();
  render(
    <>
      <h2 id="title">Format</h2>
      <RadioCards labelledBy="title" cards={cards} value="b" onChange={onChange} {...props} />
      <button type="button">Après</button>
    </>,
  );
  return onChange;
}
const radio = (name: string) => screen.getByRole("radio", { name });

it("moves the focus with the arrows, and selects only with Espace or ↩", async () => {
  const user = userEvent.setup();
  const onChange = setup();
  await user.tab();
  expect(radio("b")).toHaveFocus();
  await user.keyboard("{ArrowDown}{ArrowRight}");
  expect(radio("c")).toHaveFocus();
  expect(onChange).not.toHaveBeenCalled();
  await user.keyboard(" ");
  expect(onChange).toHaveBeenLastCalledWith("c");
  await user.keyboard("{ArrowUp}{ArrowLeft}{ArrowLeft}{Enter}");
  expect(onChange).toHaveBeenLastCalledWith("a");
});

it("is one Tab stop, back on the selected card once the focus has left", async () => {
  const user = userEvent.setup();
  setup();
  await user.tab();
  await user.keyboard("{ArrowRight}");
  await user.tab();
  expect(screen.getByRole("button", { name: "Après" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(radio("b")).toHaveFocus();
});

it("describes a card, and does nothing for the selected one or when disabled", async () => {
  const user = userEvent.setup();
  const onChange = setup();
  expect(radio("b")).toBeChecked();
  expect(radio("b")).toHaveAccessibleDescription("Aide b");
  await user.click(radio("b"));
  expect(onChange).not.toHaveBeenCalled();
});

it("is not operable when disabled", async () => {
  const onChange = setup({ disabled: true });
  await userEvent.click(radio("a"));
  expect(onChange).not.toHaveBeenCalled();
  expect(radio("a")).toBeDisabled();
});
