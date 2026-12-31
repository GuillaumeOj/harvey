import type { RowDrag } from "./useRowReorder";

/** Where the row under the pointer will land; placed in the element that holds the rows (`rowsRef`). */
export function DropIndicator({ drag, as: Tag = "div" }: { drag: RowDrag | null; as?: "div" | "li" }) {
  if (drag?.mode !== "pointer" || drag.indicator === null) return null;
  return (
    <Tag
      aria-hidden="true"
      data-drop-indicator
      style={{ top: drag.indicator - 1 }}
      className="pointer-events-none absolute right-1.5 left-1.5 z-20 h-0.5 bg-primary before:absolute before:-top-0.5 before:-left-0.5 before:size-1.5 before:rounded-full before:bg-primary"
    />
  );
}
