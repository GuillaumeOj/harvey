import type { ReactElement } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * A multiline tooltip on hover and focus (design/README.md « Tooltip »), or the child alone when there is no text.
 * The tooltip is a visual aid: the same text is always also the control's accessible name or description.
 */
export function Tip({ text, children }: { text: string | null | undefined; children: ReactElement }) {
  if (!text) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="corps max-w-[15.5rem] py-1 font-normal">{text}</TooltipContent>
    </Tooltip>
  );
}

/** A visually hidden text for `aria-describedby` (a disabled control's reason, ux §6.4). */
export function Hidden({ id, text }: { id: string; text: string | null | undefined }) {
  if (!text) return null;
  return (
    <span id={id} className="sr-only">
      {text}
    </span>
  );
}
