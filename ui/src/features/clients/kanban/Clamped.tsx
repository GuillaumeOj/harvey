import { useState } from "react";
import { Tip } from "@/components/ui-kit/Tip";
import { cn } from "@/lib/utils";

/** A text on two lines at most, with a tooltip while the pointer is on one that is cut. */
export function Clamped({ text, className }: { text: string; className?: string }) {
  const [cut, setCut] = useState(false);
  const label = (
    <span
      className={cn("wrap-anywhere line-clamp-2", className)}
      onPointerEnter={({ currentTarget: el }) => setCut(el.scrollHeight > el.clientHeight)}
    >
      {text}
    </span>
  );
  // A tooltip for each of hundreds of cards would cost more than the cards: it comes with the pointer.
  return cut ? <Tip text={text}>{label}</Tip> : label;
}
