import { MinusIcon, PlusIcon } from "lucide-react";
import { type KeyboardEvent, useId, useRef } from "react";
import { t } from "@/i18n";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { clampWidth, MAX_WIDTH, MIN_WIDTH } from "./pattern";

const STEP_BUTTON =
  "flex w-[1.75rem] shrink-0 items-center justify-center text-foreground enabled:hover:bg-surface-separateur disabled:cursor-not-allowed";

/** « Chiffres du numéro »: `null` when the pattern does not hold exactly one number (numbering-ux.md §2.2). */
export function WidthStepper({
  width,
  disabled,
  onChange,
}: {
  width: number | null;
  disabled: boolean;
  onChange: (width: number) => void;
}) {
  const id = useId();
  const spin = useRef<HTMLDivElement>(null);
  const off = disabled || width === null;

  const set = (next: number) => {
    // A typed width out of range steps back into it.
    const clamped = clampWidth(next);
    if (!off && clamped !== width) onChange(clamped);
  };
  const step = (by: 1 | -1) => width !== null && set(width + by);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowUp") step(1);
    else if (event.key === "ArrowDown") step(-1);
    else if (event.key === "Home") set(MIN_WIDTH);
    else if (event.key === "End") set(MAX_WIDTH);
    else return;
    event.preventDefault();
  };
  const button = (by: 1 | -1) => {
    const Icon = by > 0 ? PlusIcon : MinusIcon;
    const atLimit = width === (by > 0 ? MAX_WIDTH : MIN_WIDTH);
    return (
      // For the mouse: the keyboard and VoiceOver have the spinbutton.
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        disabled={off || atLimit}
        onClick={() => {
          step(by);
          spin.current?.focus();
        }}
        className={STEP_BUTTON}
      >
        <Icon className={cn(ICON_14, !off && atLimit && "opacity-50")} strokeWidth={1.5} />
      </button>
    );
  };

  return (
    <div className="flex items-center justify-between gap-x-4 gap-y-1.5 @max-[22rem]:flex-col @max-[22rem]:items-start">
      <div className="min-w-0">
        <p id={`${id}-label`} className="corps-fort text-foreground">
          {t("settings.numbering.width")}
        </p>
        {width === null && (
          <p id={`${id}-help`} className="mt-0.5 text-[0.75rem]/[1rem] text-muted-foreground">
            {t("settings.numbering.width.unavailable")}
          </p>
        )}
      </div>
      <div
        className={cn(
          "flex h-[1.75rem] shrink-0 overflow-hidden rounded-(--rayon-petit) border border-input bg-card has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-focus-visible:outline-solid",
          off && "opacity-50",
        )}
      >
        {button(-1)}
        <div
          ref={spin}
          role="spinbutton"
          tabIndex={off ? -1 : 0}
          aria-labelledby={`${id}-label`}
          aria-describedby={width === null ? `${id}-help` : undefined}
          aria-disabled={off || undefined}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          aria-valuenow={width ?? undefined}
          onKeyDown={onKeyDown}
          className="corps w-[2.25rem] self-stretch truncate border-x border-input text-center leading-[1.625rem]! text-foreground tabular-nums outline-none"
        >
          {width ?? "–"}
        </div>
        {button(1)}
      </div>
    </div>
  );
}
