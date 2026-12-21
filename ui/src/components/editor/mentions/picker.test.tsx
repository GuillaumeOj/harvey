import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { asLocalDate } from "@/lib/format";
import { DatePickerView } from "./DatePicker";

const title = () => document.querySelector(".harvey-picker-title")?.textContent;
const NOW = new Date(2026, 11, 19, 10, 0); // Saturday 19 December 2026
const d = asLocalDate;

function setup(selected: string | null = null) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <DatePickerView selected={selected ? d(selected) : null} now={NOW} onPick={onPick} onClose={onClose} />,
  );
  const grid = screen.getByRole("grid");
  const focused = () => (document.activeElement as HTMLElement | null)?.getAttribute("data-date");
  const press = (key: string, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(document.activeElement ?? grid, { key, ...init });
  return { ...view, onPick, onClose, grid, focused, press };
}

describe("DatePickerView", () => {
  it("shows the month in French, Monday first, always 6 weeks, today marked", () => {
    const { grid } = setup();
    expect(title()).toBe("décembre 2026");
    expect(screen.getByRole("dialog", { name: "Choisir une date" })).toBeDefined();
    expect(document.querySelector(".harvey-picker-weekdays")?.textContent).toBe("LMMJVSD");
    expect(within(grid).getAllByRole("row")).toHaveLength(6);
    const cells = within(grid).getAllByRole("gridcell");
    expect(cells).toHaveLength(42);
    expect(cells[0]?.getAttribute("data-date")).toBe("2026-11-30");
    expect(cells[0]?.hasAttribute("data-outside")).toBe(true);
    const today = cells.filter((cell) => cell.hasAttribute("data-today"));
    expect(today.map((cell) => cell.getAttribute("data-date"))).toEqual(["2026-12-19"]);
    expect(today[0]?.getAttribute("aria-label")).toBe("aujourd'hui, samedi 19 décembre 2026");
  });

  it("focuses today when inserting, and the chip's day (selected) when editing", () => {
    const insert = setup();
    expect(insert.focused()).toBe("2026-12-19");
    insert.unmount();
    const edit = setup("2026-11-27");
    expect(title()).toBe("novembre 2026");
    expect(edit.focused()).toBe("2026-11-27");
    const cell = document.activeElement as HTMLElement;
    expect(cell.getAttribute("aria-selected")).toBe("true");
    expect(cell.getAttribute("aria-label")).toBe("vendredi 27 novembre 2026, sélectionné");
  });

  it("the grid is one tab stop", () => {
    const { grid } = setup();
    const stops = within(grid)
      .getAllByRole("gridcell")
      .filter((cell) => cell.tabIndex === 0);
    expect(stops).toHaveLength(1);
  });

  it("arrows move by a day or a week, Début / Fin to the Monday / Sunday, and cross months", () => {
    const { press, focused } = setup();
    press("ArrowRight");
    expect(focused()).toBe("2026-12-20");
    press("ArrowDown");
    expect(focused()).toBe("2026-12-27");
    press("ArrowLeft");
    press("ArrowUp");
    expect(focused()).toBe("2026-12-19");
    press("Home");
    expect(focused()).toBe("2026-12-14");
    press("End");
    expect(focused()).toBe("2026-12-20");
    press("ArrowDown");
    press("ArrowDown");
    press("ArrowDown");
    expect(focused()).toBe("2027-01-10");
    expect(title()).toBe("janvier 2027");
  });

  it("PageUp / PageDown change month, clamping the day; Shift changes the year", () => {
    const { press, focused } = setup("2026-10-31");
    press("PageDown");
    expect(focused()).toBe("2026-11-30");
    expect(title()).toBe("novembre 2026");
    press("PageUp");
    expect(focused()).toBe("2026-10-30");
    press("PageDown", { shiftKey: true });
    expect(focused()).toBe("2027-10-30");
    press("PageUp", { shiftKey: true });
    expect(focused()).toBe("2026-10-30");
  });

  it("↩ and Espace pick the focused day; Échap closes without picking", () => {
    const { press, onPick, onClose } = setup();
    press("ArrowRight");
    press("Enter");
    expect(onPick).toHaveBeenLastCalledWith("2026-12-20");
    press(" ");
    expect(onPick).toHaveBeenCalledTimes(2);
    press("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it("a click picks a day, including one outside the month", () => {
    const { onPick, grid } = setup();
    fireEvent.click(within(grid).getByRole("gridcell", { name: "lundi 30 novembre 2026" }));
    expect(onPick).toHaveBeenCalledWith("2026-11-30");
  });

  it("the arrows of the header change the month without picking", () => {
    const { onPick } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Mois suivant" }));
    expect(title()).toBe("janvier 2027");
    fireEvent.click(screen.getByRole("button", { name: "Mois précédent" }));
    fireEvent.click(screen.getByRole("button", { name: "Mois précédent" }));
    expect(title()).toBe("novembre 2026");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("the header arrows keep one tabbable day in the new grid", () => {
    const { grid } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Mois suivant" }));
    const tabbable = within(grid)
      .getAllByRole("gridcell")
      .filter((cell) => cell.getAttribute("tabindex") === "0");
    expect(tabbable.map((cell) => cell.getAttribute("data-date"))).toEqual(["2027-01-19"]);
  });

  it("the quick choices pick Aujourd'hui, Demain and Lundi prochain, computed when clicked", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { onPick } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Aujourd'hui" }));
    fireEvent.click(screen.getByRole("button", { name: "Demain" }));
    vi.setSystemTime(new Date(2026, 11, 20, 0, 1));
    fireEvent.click(screen.getByRole("button", { name: "Lundi prochain" }));
    expect(onPick.mock.calls.map(([date]) => date)).toEqual(["2026-12-19", "2026-12-20", "2026-12-21"]);
    vi.useRealTimers();
  });
});
