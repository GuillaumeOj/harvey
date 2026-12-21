import { type KeyboardEvent, useEffect, useId, useRef } from "react";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { FieldError } from "./FieldError";
import { LABEL_MAX } from "./model";

/** The counter shows from this many characters (as #43). */
export const COUNTER_FROM = 80;

export interface InlineFieldProps {
  kind: "label" | "code";
  draft: string;
  error: string | null;
  saving: boolean;
  onChange: (text: string) => void;
  /** `↩`, blur or `Tab` (with its direction): save. */
  onCommit: (via: "enter" | "blur" | "tab-next" | "tab-previous") => void;
  /** `Échap`: the old text returns. */
  onCancel: () => void;
  /** Extra description ids (the code's help). */
  helpId?: string;
}

/**
 * The text field a label or a code turns into (ux §5.3, §5.5): all text selected on open, `↩` / blur save, `Échap`
 * cancels, `Tab` commits then moves along the row. Read-only and `aria-busy` while saving; the error stays under it.
 */
export function InlineField({ kind, draft, error, saving, onChange, onCommit, onCancel, helpId }: InlineFieldProps) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  const errorId = `${id}-error`;
  const limitId = `${id}-limit`;

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  // A failed save keeps focus in the field (ux §5.8).
  useEffect(() => {
    if (error && !saving) ref.current?.focus();
  }, [error, saving]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!saving) onCommit("enter");
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!saving) onCancel();
    } else if (event.key === "Tab") {
      event.preventDefault();
      if (!saving) onCommit(event.shiftKey ? "tab-previous" : "tab-next");
    }
  };

  const isLabel = kind === "label";
  const describedBy = [isLabel ? limitId : helpId, error ? errorId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="min-w-0 flex-1">
      <Input
        ref={ref}
        value={draft}
        aria-label={t(isLabel ? "ref.label.edit" : "ref.code.edit")}
        aria-invalid={error ? true : undefined}
        aria-busy={saving || undefined}
        aria-describedby={describedBy}
        readOnly={saving}
        maxLength={isLabel ? LABEL_MAX : undefined}
        autoComplete="off"
        spellCheck={isLabel}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (!saving) onCommit("blur");
        }}
        className={cn(!isLabel && "w-24 font-mono uppercase")}
      />
      {isLabel && (
        <span id={limitId} className="sr-only">
          {t("ref.label.limit")}
        </span>
      )}
      {isLabel && draft.length >= COUNTER_FROM && (
        <p aria-hidden="true" className="etiquette mt-1 text-right text-muted-foreground">
          {t("ref.label.counter", { n: draft.length })}
        </p>
      )}
      {error && <FieldError id={errorId} message={error} />}
    </div>
  );
}
