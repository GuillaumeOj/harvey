// Prospects: the switch between the table and the board, and the moves on the board. A card has the name of the contact's
// page, « Éléonore Test »; the table has it last name first.

import { $, browser } from "@wdio/globals";
import { byRole, byTestIdShowing, byTextStartingWith, within } from "../../support/selectors.ts";
import { EMPTY_LIST, TABLE_LOADED } from "./data-table.ts";
import { label } from "./labels.ts";
import { goTo } from "./sidebar.ts";
import { check, gone, press, shown } from "./ui.ts";

const BOARD = byRole("region", label("clients.board.label"));
/** What a column shows while a card that it takes is over it. */
const DROP_STRIPS = [label("clients.drop.here"), label("clients.drop.convert"), label("clients.drop.lost")];
/** One pointer for the whole drag: the driver keeps the pressed button under this id from one call to the next. */
const POINTER_ID = "card-drag";
/** Past the 4 px (`DRAG_THRESHOLD_PX`) under which the board takes the press for a click. */
const FIRST_MOVE_PX = 10;

/** The heading goes on after the comma with the number of prospects, or with « colonne de conversion ». */
const column = (status: string) => `${byTestIdShowing("kanban-column")}[.${byTextStartingWith(`${status}, `)}]`;
const card = (name: string) => byTestIdShowing("kanban-card", name);
/** No move of the card waits for the server. */
const SETTLED = "[not(.//*[@aria-busy])]";

export async function showBoard(): Promise<void> {
  await goTo("nav.prospects");
  await check(byRole("radio", label("clients.view.board")));
  await shown(`${BOARD} | ${EMPTY_LIST}`);
}

export async function showTable(): Promise<void> {
  await goTo("nav.prospects");
  await check(byRole("radio", label("clients.view.table")));
  await shown(TABLE_LOADED);
}

/** In that column, with no move waiting for the server. */
export const cardIn = (name: string, status: string) => shown(`${within(column(status), card(name))}${SETTLED}`);

/** The board is there without the card, or there is no prospect left and so no board. */
export async function cardGone(name: string): Promise<void> {
  await shown(`${BOARD} | ${EMPTY_LIST}`);
  await gone(card(name));
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Scrolls the board until the card and the column are both in the window, and gives the middle of each, in the whole
 * pixels that the driver wants. Both are clear of the sides of the board, where a card held still makes it scroll:
 * another column would come under the pointer. Otherwise says what is wrong: they do not fit, or something (a toast) is
 * over the card, and would get the events in its place.
 */
function pointsOfDrag(name: string, status: string): Promise<{ from: Point; to: Point } | string> {
  return browser.execute(
    (boardPath, cardPath, columnPath) => {
      const find = (path: string) =>
        document.evaluate(path, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null)
          .singleNodeValue as Element | null;
      const middle = (element: Element) => {
        const box = element.getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
      };
      const board = find(boardPath);
      const card = find(cardPath);
      const column = find(columnPath);
      if (!board || !card || !column) return "the card or the column is not on the board";

      card.scrollIntoView({ block: "nearest", inline: "nearest" });
      const area = board.getBoundingClientRect();
      const boxes = [card.getBoundingClientRect(), column.getBoundingClientRect()];
      const left = Math.min(...boxes.map((box) => box.left));
      const right = Math.max(...boxes.map((box) => box.right));
      if (left < area.left) board.scrollLeft += Math.floor(left - area.left);
      else if (right > area.right) board.scrollLeft += Math.ceil(right - area.right);

      // `EDGE_REM` of `useCardDrag.ts`.
      const edge = 3 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const from = middle(card);
      const to = middle(column);
      const visible = [from, to].every(
        ({ x, y }) =>
          x > Math.max(area.left + edge, 0) &&
          x < Math.min(area.right - edge, window.innerWidth) &&
          y > Math.max(area.top, 0) &&
          y < Math.min(area.bottom, window.innerHeight),
      );
      if (!visible) return `they do not fit together in the window (${window.innerWidth} x ${window.innerHeight})`;
      const top = document.elementFromPoint(from.x, from.y);
      if (!top || !card.contains(top)) return `« ${top?.textContent ?? ""} » is over the card`;
      return { from, to };
    },
    BOARD,
    `${card(name)}${SETTLED}`,
    column(status),
  );
}

/**
 * Drags the card with the pointer and releases it in the column, once the column shows what a drop does there. Returns
 * after the release: `cardIn`, `cardGone` or a dialog says what came of it.
 */
export async function dragCard(name: string, status: string): Promise<void> {
  await shown(`${card(name)}${SETTLED}`);
  await shown(column(status));
  let points: { from: Point; to: Point } | undefined;
  let obstacle = "";
  await browser
    .waitUntil(
      async () => {
        const found = await pointsOfDrag(name, status);
        if (typeof found === "string") obstacle = found;
        else points = found;
        return points !== undefined;
      },
      // The time for a toast to go.
      { timeout: 10_000 },
    )
    .catch((error: unknown) => {
      throw new Error(`« ${name} » cannot be dragged to « ${status} »: ${obstacle || String(error)}`);
    });
  if (points === undefined) return;
  const { from, to } = points;

  const pointer = () => browser.action("pointer", { id: POINTER_ID, parameters: { pointerType: "mouse" } });
  const towards = Math.sign(to.x - from.x) * FIRST_MOVE_PX;
  try {
    await pointer()
      .move({ ...from, duration: 0 })
      .down()
      .move({ x: from.x + towards, y: from.y, duration: 0 })
      .move({ x: Math.round((from.x + to.x) / 2), y: Math.round((from.y + to.y) / 2), duration: 0 })
      .move({ ...to, duration: 0 })
      .perform(true);
    const strip = DROP_STRIPS.map((text) => `normalize-space(.)="${text}"`).join(" or ");
    // A text node: « Déposer pour convertir en client » has a second line in the same strip.
    await $(`${column(status)}[.//text()[${strip}]]`).waitForExist({
      timeoutMsg: `« ${status} » does not take « ${name} »: the column does not show what a drop does`,
    });
    await pointer().up().perform();
  } catch (error) {
    // The button must not stay down for what comes next. The error above is the one to report.
    await browser.releaseActions().catch(() => undefined);
    throw error;
  }
}

/** « Déplacer vers… », from the « … » button of the card. */
export async function moveCardByMenu(name: string, status: string): Promise<void> {
  await press(byRole("button", label("clients.card.move", { name })));
  const item = [
    byRole("menuitemradio", status),
    byRole("menuitem", label("clients.move.menu_convert", { status })),
  ].join(" | ");
  await press(item);
  await gone(item);
}
