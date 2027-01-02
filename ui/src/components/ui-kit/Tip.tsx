import { type ReactElement, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * A multiline tooltip on hover and focus (design/README.md « Tooltip »), shown only while there is a text.
 * The tooltip is a visual aid: the same text is always also the control's accessible name or description.
 * The trigger is always wrapped the same way, so a reason that comes or goes (★ made default, a switch that becomes the
 * last active one) never remounts the control and the keyboard focus stays on it.
 */
export function Tip({
  text,
  side,
  children,
}: {
  text: string | null | undefined;
  /** Default: above. */
  side?: "bottom" | undefined;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={Boolean(text) && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {text && (
        <TooltipContent side={side} className="corps max-w-[15.5rem] py-1">
          {text}
        </TooltipContent>
      )}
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

/** Says `text` over the control and to a screen reader. The child has `aria-describedby={id}`. */
export function Described({
  id,
  text,
  side,
  children,
}: {
  id: string;
  text: string | null | undefined;
  side?: "bottom" | undefined;
  children: ReactElement;
}) {
  return (
    <>
      <Tip text={text} side={side}>
        {children}
      </Tip>
      <Hidden id={id} text={text} />
    </>
  );
}
