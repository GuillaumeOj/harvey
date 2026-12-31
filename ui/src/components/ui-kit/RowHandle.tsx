import { GripVerticalIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { FOCUS_RING, ROW_ICON_BUTTON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/**
 * The grip that reorders a row, by pointer or keyboard (#44 §5.6, §5.7). The list owns the gestures (`reorder.ts`
 * has their helpers); `picked` shows the row is being moved. An `aria-disabled` handle keeps the focus.
 */
export function RowHandle({
  picked,
  className,
  ...props
}: Omit<ComponentProps<"button">, "type" | "aria-pressed"> & { picked: boolean }) {
  const inert = props["aria-disabled"] === true;
  return (
    <button
      type="button"
      aria-pressed={picked}
      className={cn(
        ROW_ICON_BUTTON,
        FOCUS_RING,
        "touch-none group-hover:text-foreground",
        !inert && "cursor-grab active:cursor-grabbing",
        picked && "bg-surface-bordure text-foreground",
        className,
      )}
      {...props}
    >
      <GripVerticalIcon className="size-[1rem]" strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}
