import { InfoIcon } from "lucide-react";
import { type KeyboardEvent, useId, useRef } from "react";
import { flushSync } from "react-dom";
import { Input } from "@/components/ui/input";
import { useAnnounce } from "@/components/ui-kit/announce";
import { counterText } from "@/components/ui-kit/form/TextField";
import { InlineError } from "@/components/ui-kit/InlineError";
import { useRovingFocus } from "@/components/ui-kit/rovingFocus";
import { type MessageKey, t } from "@/i18n";
import { FOCUS_RING, ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { has, patternLength } from "./model";
import {
  clampWidth,
  DEFAULT_WIDTH,
  MAX_PATTERN_CHARS,
  onlySeq,
  type Segment,
  seqToken,
  spokenPattern,
  TOKENS,
} from "./pattern";
import { WidthStepper } from "./WidthStepper";

const CHIPS = ["year", "short_year", "month", "seq", "area", "client"] as const;

/** A small line with its icon, under the field or the reference. */
export function Hint({ id, children }: { id?: string; children: string }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-[0.75rem]/[1rem] text-muted-foreground">
      <InfoIcon className={cn(ICON_14, "mt-px")} strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** « Modèle », the chips that insert a token in it, and the width of its number (numbering-ux.md §2.2). */
export function PatternEditor({
  pattern,
  segments,
  errors,
  disabled,
  onChange,
  onEnter,
}: {
  pattern: string;
  segments: readonly Segment[];
  errors: readonly string[];
  disabled: boolean;
  onChange: (pattern: string) => void;
  onEnter: () => void;
}) {
  const id = useId();
  const announce = useAnnounce();
  const field = useRef<HTMLInputElement>(null);
  /**
   * The selection when the field lost the focus: WebKit drops it as soon as the text is changed from elsewhere. `text`
   * is the pattern it is a place in: it means nothing in another one (changes cancelled, a scheme saved elsewhere).
   */
  const left = useRef<{ start: number; end: number; text: string } | null>(null);
  const roving = useRovingFocus({ home: 0, edges: true });

  const seq = onlySeq(segments);
  const seqWidth = seq ? clampWidth(seq.width) : DEFAULT_WIDTH;
  const counter = counterText(patternLength(pattern), MAX_PATTERN_CHARS);
  const spoken = spokenPattern(segments);
  const needsClient = has(segments, "client");
  const describedBy = [
    spoken && `${id}-spoken`,
    counter && `${id}-counter`,
    ...errors.map((_, index) => `${id}-error-${index}`),
    needsClient && `${id}-client`,
  ]
    .filter(Boolean)
    .join(" ");

  const selection = () => {
    const input = field.current;
    if (input && input === document.activeElement) {
      return { start: input.selectionStart ?? pattern.length, end: input.selectionEnd ?? pattern.length };
    }
    return left.current?.text === pattern ? left.current : { start: pattern.length, end: pattern.length };
  };

  const insert = (token: string, label: string) => {
    const { start, end } = selection();
    const caret = start + token.length;
    flushSync(() => onChange(pattern.slice(0, start) + token + pattern.slice(end)));
    field.current?.focus();
    field.current?.setSelectionRange(caret, caret);
    announce(t("settings.numbering.chip.added", { element: label }));
  };

  const setWidth = (width: number) => {
    if (!seq) return;
    const token = seqToken(width);
    const shift = token.length - (seq.to - seq.from);
    const text = pattern.slice(0, seq.from) + token + pattern.slice(seq.to);
    const moved = (at: number) => Math.min(at >= seq.to ? at + shift : at, text.length);
    const { start, end } = selection();
    left.current = { start: moved(start), end: moved(end), text };
    onChange(text);
  };

  return (
    <>
      <div>
        <label htmlFor={id} className="corps-fort mb-1.5 block text-foreground">
          {t("settings.numbering.pattern")}
        </label>
        <Input
          ref={field}
          id={id}
          value={pattern}
          disabled={disabled}
          aria-invalid={errors.length > 0 || undefined}
          aria-describedby={describedBy || undefined}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
          onBlur={({ currentTarget: { selectionStart, selectionEnd, value } }) => {
            left.current =
              selectionStart === null || selectionEnd === null
                ? null
                : { start: selectionStart, end: selectionEnd, text: value };
          }}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onEnter();
          }}
          className="h-[2.25rem] font-mono disabled:opacity-50"
        />
        {spoken && (
          <p id={`${id}-spoken`} className="sr-only">
            {spoken}
          </p>
        )}
        {counter && (
          <p id={`${id}-counter`} className="mt-1.5 text-[0.75rem]/[1rem] text-muted-foreground tabular-nums">
            {counter}
          </p>
        )}
        {errors.map((message, index) => (
          <InlineError key={message} id={`${id}-error-${index}`} message={message} alert={false} />
        ))}
        {needsClient && (
          <div className="mt-1.5">
            <Hint id={`${id}-client`}>{t("settings.numbering.client_required")}</Hint>
          </div>
        )}
      </div>
      <div>
        <p id={`${id}-chips`} className="mb-1.5 text-[0.75rem]/[1rem] text-muted-foreground">
          {t("settings.numbering.chips")}
        </p>
        <div role="toolbar" aria-labelledby={`${id}-chips`} className="flex flex-wrap gap-2" {...roving.groupProps}>
          {CHIPS.map((kind, index) => {
            const token = kind === "seq" ? seqToken(seqWidth) : TOKENS[kind];
            const label = t(`settings.numbering.chip.${kind}` satisfies MessageKey);
            return (
              <button
                key={kind}
                type="button"
                disabled={disabled}
                {...roving.itemProps(index)}
                onClick={() => insert(token, label)}
                className={cn(
                  "inline-flex min-h-[1.75rem] max-w-full items-center gap-1.5 rounded-(--rayon-petit) border border-input bg-card px-2 text-left enabled:hover:bg-surface-separateur disabled:cursor-not-allowed disabled:opacity-50",
                  FOCUS_RING,
                )}
              >
                <span className="corps min-w-0 text-foreground">{label}</span>
                <span aria-hidden="true" className="font-mono text-[0.75rem]/[1rem] text-muted-foreground">
                  {token}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <WidthStepper width={seq?.width ?? null} disabled={disabled} onChange={setWidth} />
    </>
  );
}
