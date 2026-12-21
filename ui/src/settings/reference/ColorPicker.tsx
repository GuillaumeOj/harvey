import { CheckIcon } from "lucide-react";
import { type ComponentProps, type KeyboardEvent, useRef, useState } from "react";
import type { RefColor } from "@/bindings";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LIST_PALETTE } from "@/components/ui-kit/listPalette";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { colorName, PALETTE_ORDER } from "./model";

const COLUMNS = 5;

/** The 12 px dot of a value in its 1 px ring; a deactivated value's dot is at 60 % (ux §4.4). */
export function ColorDot({ color, muted = false }: { color: RefColor; muted?: boolean | undefined }) {
  return (
    <span
      aria-hidden="true"
      className={cn("block size-3 rounded-full ring-1 ring-border", LIST_PALETTE[color].dot, muted && "opacity-60")}
    />
  );
}

interface ColorPickerProps {
  value: RefColor;
  /** The group's name, « Couleur de « Contacté » ». */
  groupLabel: string;
  onPick: (color: RefColor) => void;
  /** The trigger button's own props (name, grid attributes, disabled reason). `aria-disabled` keeps it closed. */
  trigger: ComponentProps<"button">;
  muted?: boolean | undefined;
}

/**
 * The colour chip and its popover: the ten palette colours as a radio group (ux §5.4). Arrows move without wrapping,
 * `↩` / `Espace` or a click picks and closes, `Échap` closes. Picking the current colour only closes.
 */
export function ColorPicker({ value, groupLabel, onPick, trigger, muted }: ColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState<RefColor>(value);
  const [hovered, setHovered] = useState<RefColor | null>(null);
  const swatches = useRef(new Map<RefColor, HTMLButtonElement>());
  const disabled = trigger["aria-disabled"] === true || trigger["aria-disabled"] === "true";

  const pick = (color: RefColor) => {
    setOpen(false);
    if (color !== value) onPick(color);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = PALETTE_ORDER.indexOf(focused);
    const column = index % COLUMNS;
    const moves: Record<string, number | null> = {
      ArrowRight: column < COLUMNS - 1 ? index + 1 : null,
      ArrowLeft: column > 0 ? index - 1 : null,
      ArrowDown: index + COLUMNS < PALETTE_ORDER.length ? index + COLUMNS : null,
      ArrowUp: index - COLUMNS >= 0 ? index - COLUMNS : null,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const target = moves[event.key];
    const color = target === null || target === undefined ? undefined : PALETTE_ORDER[target];
    if (!color) return;
    setFocused(color);
    swatches.current.get(color)?.focus();
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next && disabled) return;
        if (next) setFocused(value);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="dialog"
          {...trigger}
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-(--rayon-petit) hover:bg-surface-separateur aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent",
            FOCUS_RING,
            trigger.className,
          )}
        >
          <ColorDot color={value} muted={muted} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[13.5rem] p-3"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          swatches.current.get(value)?.focus();
        }}
      >
        <div role="radiogroup" aria-label={groupLabel} onKeyDown={onKeyDown} className="grid grid-cols-5 gap-2">
          {PALETTE_ORDER.map((color) => {
            const current = color === value;
            return (
              // biome-ignore lint/a11y/useSemanticElements: a swatch is a button with radio semantics (roving focus, ux §5.4).
              <button
                key={color}
                ref={(node) => {
                  if (node) swatches.current.set(color, node);
                  else swatches.current.delete(color);
                }}
                type="button"
                role="radio"
                aria-checked={current}
                aria-label={colorName(color)}
                tabIndex={color === focused ? 0 : -1}
                onFocus={() => setFocused(color)}
                onMouseEnter={() => setHovered(color)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => pick(color)}
                className={cn(
                  "inline-flex size-8 items-center justify-center rounded-full hover:bg-surface-separateur",
                  FOCUS_RING,
                )}
              >
                <span
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full",
                    LIST_PALETTE[color].dot,
                    current && "ring-2 ring-foreground ring-offset-1 ring-offset-popover",
                  )}
                >
                  {current && (
                    <CheckIcon
                      className={cn("size-3", LIST_PALETTE[color].mark)}
                      strokeWidth={2.5}
                      aria-hidden="true"
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
        <p aria-hidden="true" className="etiquette mt-2 text-muted-foreground">
          {colorName(hovered ?? focused)}
        </p>
      </PopoverContent>
    </Popover>
  );
}

/** `Couleur de « {label} » : {couleur}. Modifier` (ux §3.1). */
export const colorButtonName = (label: string, color: RefColor): string =>
  t("ref.color.button", { label, color: colorName(color) });
