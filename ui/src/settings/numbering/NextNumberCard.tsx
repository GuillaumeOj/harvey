import { InfoIcon } from "lucide-react";
import { type ReactNode, useId, useRef } from "react";
import { SMALL } from "@/components/backup/lines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { ConfirmDialog } from "@/components/ui-kit/ConfirmDialog";
import { InlineError } from "@/components/ui-kit/InlineError";
import { SavedFeedback } from "@/components/ui-kit/SavedFeedback";
import { type MessageKey, t } from "@/i18n";
import { CARD, ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { FieldErrors } from "./FieldErrors";
import { SAMPLE_CLIENT_CODE } from "./model";
import type { NextNumberState, NextRequest, NextResult } from "./useNextNumber";

/** As many as the largest number has, and one more, which the server refuses with its reason. */
const MAX_CHARS = 9;

/** A sentence with its `{reference}` in mono. It goes to the next line whole before it breaks. */
function withReference(key: MessageKey, reference: string): ReactNode {
  const [before, after] = t(key).split("{reference}");
  return (
    <>
      {before}
      <span className="inline-block max-w-full font-mono wrap-anywhere">{reference}</span>
      {after}
    </>
  );
}

function Result({ id, result }: { id: string; result: NextResult }) {
  switch (result.kind) {
    case "reference":
      return (
        <p id={id} className="corps text-foreground select-text">
          {withReference("settings.numbering.next.result", result.reference)}
        </p>
      );
    case "errors":
      return <FieldErrors id={id} errors={result.messages} className="mt-0" />;
    case "failed":
      return (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <InlineError id={id} message={t("settings.numbering.preview.failed")} alert={false} className="mt-0" />
          {result.retry && (
            <Button variant="outline" className={SECONDARY_BUTTON} onClick={result.retry}>
              {t("settings.error.retry")}
            </Button>
          )}
        </div>
      );
    case "reason":
      return (
        <p id={id} className={cn(SMALL, "flex items-start gap-1.5 text-foreground")}>
          <InfoIcon className={cn(ICON_14, "mt-px text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
          <span className="min-w-0">{result.message}</span>
        </p>
      );
  }
}

function Consequences({ request }: { request: NextRequest }) {
  const { reference, area, input } = request;
  return (
    <div className="flex flex-col gap-2">
      <p>{withReference("settings.numbering.confirm.reference", reference)}</p>
      {input.client_short_code !== null && (
        <p>{t("settings.numbering.preview.client_sample", { code: SAMPLE_CLIENT_CODE })}</p>
      )}
      {area !== null && <p>{t("settings.numbering.confirm.area", { area })}</p>}
      {input.reset !== "never" && <p>{t(`settings.numbering.confirm.${input.reset}`)}</p>}
      <p>{t("settings.numbering.confirm.irreversible")}</p>
    </div>
  );
}

/** « Prochain numéro », in its own card: it is not part of the format (numbering-ux.md §5). */
export function NextNumberCard({ next, disabled }: { next: NextNumberState; disabled: boolean }) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  /** The answer was « Appliquer »: the focus goes to the field, else back to the button. */
  const applied = useRef(false);
  const { result, area, request, saved } = next;
  const ids = { title: `${id}-title`, help: `${id}-help`, area: `${id}-area`, result: `${id}-result` };
  const ask = () => {
    applied.current = false;
    next.ask();
  };

  return (
    <div className={cn(CARD, "flex flex-col gap-3 p-4")}>
      <div>
        <h3 id={ids.title} className="corps-fort text-foreground">
          {t("settings.numbering.next.title")}
        </h3>
        <p id={ids.help} className={cn(SMALL, "mt-0.5 text-muted-foreground")}>
          {t("settings.numbering.next.help")}
        </p>
        {area !== null && (
          <p id={ids.area} className={cn(SMALL, "mt-0.5 text-muted-foreground")}>
            {t("settings.numbering.next.area", { area })}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 @max-[22rem]:flex-col @max-[22rem]:items-stretch">
          <Input
            ref={field}
            inputMode="numeric"
            autoComplete="off"
            maxLength={MAX_CHARS}
            value={next.text}
            disabled={next.disabled}
            aria-labelledby={ids.title}
            aria-describedby={[ids.help, area !== null && ids.area, result && ids.result].filter(Boolean).join(" ")}
            aria-invalid={result?.kind === "errors" || undefined}
            onChange={(event) => next.type(event.target.value)}
            onBlur={next.leave}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              ask();
            }}
            className="h-[2rem] w-[8.75rem] max-w-full font-mono disabled:border-input disabled:bg-card disabled:opacity-50 @max-[22rem]:w-full"
          />
          <Button
            ref={applyButton}
            variant="outline"
            className={cn(SECONDARY_BUTTON, WRAPPING_BUTTON, "aria-disabled:cursor-not-allowed")}
            aria-disabled={!next.canApply || undefined}
            onClick={ask}
          >
            {t("settings.numbering.next.apply")}
          </Button>
          {saved && <SavedFeedback label={t("settings.saved")} check fading={saved === "fading"} />}
        </div>
        {result && <Result id={ids.result} result={result} />}
      </div>
      <ConfirmDialog
        open={next.confirming}
        onOpenChange={(open) => !open && next.close()}
        tone="neutral"
        title={t("settings.numbering.confirm.title", { value: request?.value ?? "" })}
        consequences={request && <Consequences request={request} />}
        confirmLabel={t("settings.numbering.next.apply")}
        confirmDisabled={disabled}
        onConfirm={async () => {
          await next.apply();
          applied.current = true;
        }}
        onReturnFocus={() => (applied.current ? field : applyButton).current?.focus()}
      />
    </div>
  );
}
