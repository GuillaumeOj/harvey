import { CircleCheckIcon, CircleIcon } from "lucide-react";
import { type ReactNode, type Ref, useId } from "react";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { useRovingFocus } from "./rovingFocus";

export interface RadioCard<T extends string> {
  value: T;
  label: string;
  /** The line under the label. */
  help: string;
  /** The bottom of the card. */
  example: ReactNode;
  /** What VoiceOver reads for `example`, after `help`. */
  spokenExample?: string | undefined;
}

/**
 * A radio group drawn as cards, two by two (numbering-ux.md §2.1). The arrows move the focus and `Espace` or `↩`
 * selects, unlike Radix's group: for a choice that overwrites others, so that browsing does not select.
 */
export function RadioCards<T extends string>({
  labelledBy,
  cards,
  value,
  onChange,
  disabled = false,
  ref,
}: {
  labelledBy: string;
  cards: readonly RadioCard<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  ref?: Ref<HTMLDivElement>;
}) {
  const id = useId();
  const roving = useRovingFocus({
    home: Math.max(
      0,
      cards.findIndex((card) => card.value === value),
    ),
    vertical: true,
  });
  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-disabled={disabled || undefined}
      className="grid auto-rows-auto grid-cols-2 gap-3 @max-[22rem]:grid-cols-1"
      {...roving.groupProps}
    >
      {cards.map((card, index) => {
        const selected = card.value === value;
        const Mark = selected ? CircleCheckIcon : CircleIcon;
        const part = (name: string) => `${id}-${card.value}-${name}`;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a native radio selects with the arrows, and cannot hold a card.
          <button
            key={card.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-labelledby={part("label")}
            aria-describedby={`${part("help")}${card.spokenExample ? ` ${part("example")}` : ""}`}
            disabled={disabled}
            {...roving.itemProps(index)}
            onClick={(event) => {
              // WebKit does not focus a button on a click: the arrows would have nowhere to start from.
              event.currentTarget.focus();
              if (!selected) onChange(card.value);
            }}
            className={cn(
              "flex min-h-[6.5rem] @max-[22rem]:min-h-0 min-w-0 flex-col rounded-(--rayon-moyen) bg-card text-left text-foreground enabled:hover:bg-surface-separateur disabled:cursor-not-allowed disabled:opacity-50",
              // The border takes its room from the padding: nothing moves with the selection.
              selected ? "border-2 border-primary p-[10px]" : "border border-border p-[11px]",
              FOCUS_RING,
            )}
          >
            <span className="flex w-full items-center justify-between gap-1.5">
              <span id={part("label")} className="corps-fort min-w-0">
                {card.label}
              </span>
              <Mark
                className={cn(ICON, selected ? "text-primary" : "text-input")}
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </span>
            <span id={part("help")} className="mt-1 mb-2 text-[0.75rem]/[1rem] text-muted-foreground">
              {card.help}
            </span>
            <span aria-hidden="true" className="mt-auto font-mono text-[0.8125rem]/[1.125rem] wrap-anywhere">
              {card.example}
            </span>
            {card.spokenExample && (
              <span id={part("example")} className="sr-only">
                {card.spokenExample}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
