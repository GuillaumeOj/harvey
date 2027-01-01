import { type Ref, useId } from "react";
import { ErrorLine } from "@/components/backup/lines";
import { Textarea } from "@/components/ui/input";
import { t } from "@/i18n";

/**
 * Where the recovery key is typed (backup-ux.md §8.4). Not masked: it is checked against paper. `errorId`: a new one
 * for each refusal, so that the same message is read again.
 */
export function KeyField({
  ref,
  errorRef,
  text,
  error,
  errorId,
  busy,
  onChange,
  onSubmit,
}: {
  ref: Ref<HTMLTextAreaElement>;
  errorRef?: Ref<HTMLParagraphElement>;
  text: string;
  error: string | null;
  errorId?: number | undefined;
  busy: boolean;
  onChange: (text: string) => void;
  onSubmit: () => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="corps-fort mb-1 block text-foreground">
        {t("backup.key.block_label")}
      </label>
      <Textarea
        ref={ref}
        id={id}
        data-initial-focus
        rows={3}
        value={text}
        readOnly={busy}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={error !== null || undefined}
        aria-describedby={error ? `${id}-help ${id}-error` : `${id}-help`}
        className="min-h-0 resize-none font-mono read-only:border-input read-only:bg-card"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // A pasted line break stays harmless: only the key press validates.
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onSubmit();
        }}
      />
      <p id={`${id}-help`} className="corps mt-1 text-muted-foreground">
        {t("settings.backup.restore.key.help")}
      </p>
      {error && (
        <ErrorLine key={errorId} ref={errorRef} id={`${id}-error`} className="mt-2">
          {error}
        </ErrorLine>
      )}
    </div>
  );
}
