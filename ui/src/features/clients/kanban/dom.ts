/** How the parts of the board find each other in the page. */
export const CARD = "data-card-id";
export const COLUMN = "data-board-column";
/** The part of a column that scrolls. */
export const CARDS = "data-board-cards";

export const cardLink = (board: HTMLElement | null, id: string) =>
  board?.querySelector<HTMLElement>(`[${CARD}="${CSS.escape(id)}"] a`) ?? null;
