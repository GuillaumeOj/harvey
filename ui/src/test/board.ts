// The kanban of prospects in jsdom, which has no layout: `layOut` gives the board one, and the pointer events are synthetic.
import { fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";

export const board = () => screen.getByRole("region", { name: "Kanban des prospects" });
export const column = (key: string) => board().querySelector(`[data-board-column="${key}"]`) as HTMLElement;
export const cardLinkOf = (id: string) => board().querySelector(`[data-card-id="${id}"] a`) as HTMLElement;

const COLUMN_PX = 200;
const rectOf = (left: number, top: number, width: number, height: number) => new DOMRect(left, top, width, height);

/** Columns of 200 px side by side from 0, under a header of 50 px, in a board of `width` × 650 px; cards of 100 px. */
export function layOut(width = 1600) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const region = document.querySelector<HTMLElement>("[aria-label='Kanban des prospects']");
    if (!region?.contains(this)) return rectOf(0, 0, 0, 0);
    if (this === region) return rectOf(0, 0, width, 650);
    const holder = this.closest("[data-board-column]");
    const left = [...region.querySelectorAll("[data-board-column]")].indexOf(holder as Element) * COLUMN_PX;
    const x = left - region.scrollLeft;
    if (this === holder) return rectOf(x, 0, COLUMN_PX, 650);
    if (this.hasAttribute("data-board-cards")) return rectOf(x, 50, COLUMN_PX, 600);
    const card = this.closest("li");
    const rank = card ? [...(card.parentElement?.children ?? [])].indexOf(card) : 0;
    return rectOf(x, 50 + rank * 100, COLUMN_PX, 100);
  });
}

/** A point over the column `key`. */
export const at = (key: string, y = 300) => {
  const box = column(key).getBoundingClientRect();
  return { clientX: box.left + 100, clientY: y };
};

/** Presses on the card of `id` and moves past the threshold, the button held. */
export function pickUp(id: string) {
  const box = cardLinkOf(id).getBoundingClientRect();
  fireEvent.pointerDown(cardLinkOf(id), { button: 0, clientX: box.left + 10, clientY: box.top + 10 });
  fireEvent.pointerMove(window, { buttons: 1, clientX: box.left + 20, clientY: box.top + 10 });
}
export const hover = (key: string, y?: number) => fireEvent.pointerMove(window, { ...at(key, y), buttons: 1 });

/** Drags the card of `id` onto the column `key` and releases it there, on a board of `layOut`'s size. */
export function drop(id: string, key: string) {
  layOut();
  pickUp(id);
  hover(key);
  fireEvent.pointerUp(window, at(key));
}
