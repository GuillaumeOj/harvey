import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ON_TINT_SECONDARY_BUTTON, SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { ICON, ICON_SLOT } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { useOpenSection } from "../context";
import { Notice } from "../Notice";
import { SAMPLE_CLIENT_CODE } from "./model";
import { Hint } from "./PatternEditor";
import type { NumberingFormState } from "./useNumberingForm";

type AreaPickerProps = NonNullable<NumberingFormState["areaPicker"]> & { disabled: boolean };

/** A bar in place of the reference, as high as its line. */
export function ReferenceSkeleton() {
  return (
    <div aria-hidden="true" className="flex h-[1.625rem] items-center">
      <div className="h-4 w-[7.25rem] rounded-full bg-surface-separateur motion-safe:animate-pulse" />
    </div>
  );
}

/** The practice area of the sample reference. */
function AreaPicker({ areas, value, onChange, disabled }: AreaPickerProps) {
  const id = useId();
  return (
    <div className="w-[15.5rem] max-w-full shrink-0 @max-[25.5rem]:w-full">
      <label htmlFor={id} className="mb-1 block text-[0.75rem]/[1rem] text-muted-foreground">
        {t("settings.numbering.preview.area")}
      </label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="h-[2.25rem] disabled:opacity-50">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {areas.map(({ id: areaId, label, code }) => (
            <SelectItem key={areaId} value={areaId}>
              <span className="truncate">
                {code ? label : t("settings.numbering.preview.area_no_code_option", { area: label })}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** « Prochaine référence »: what the format on screen would give, or why it gives nothing (numbering-ux.md §3). */
export function PreviewBlock({
  view,
  areaPicker,
  disabled,
  onRetry,
}: {
  view: NumberingFormState["view"];
  areaPicker: NumberingFormState["areaPicker"];
  disabled: boolean;
  onRetry: () => void;
}) {
  const titleId = useId();
  const region = useRef<HTMLElement>(null);
  const openSection = useOpenSection();
  return (
    <section
      ref={region}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-busy={view === null || undefined}
      className="flex flex-col gap-3 p-4 outline-none"
    >
      <div className="flex items-start justify-between gap-3 @max-[25.5rem]:flex-col @max-[25.5rem]:items-stretch">
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="mb-1 text-[0.75rem]/[1rem] text-muted-foreground">
            {t("settings.numbering.preview.title")}
          </h3>
          {view === null ? (
            <>
              <span className="sr-only">{t("settings.a11y.loading")}</span>
              <ReferenceSkeleton />
            </>
          ) : (
            <p className="font-mono text-[1.25rem]/[1.625rem] text-foreground select-text wrap-anywhere">
              {view.kind === "reference" ? view.reference : "–"}
            </p>
          )}
        </div>
        {areaPicker && <AreaPicker {...areaPicker} disabled={disabled} />}
      </div>
      {view?.kind === "reference" && view.clientSample && (
        <Hint>{t("settings.numbering.preview.client_sample", { code: SAMPLE_CLIENT_CODE })}</Hint>
      )}
      {view?.kind === "invalid" && (
        <p className="corps text-muted-foreground">{t("settings.numbering.preview.fix_format")}</p>
      )}
      {view?.kind === "area" && (
        <Notice tone="attention" icon={TriangleAlertIcon} body={view.message}>
          <button
            type="button"
            className={cn(ON_TINT_SECONDARY_BUTTON, WRAPPING_BUTTON, "mt-2")}
            onClick={() => openSection("reference_lists", { list: "practice_area" })}
          >
            {t("settings.numbering.preview.open_lists")}
          </button>
        </Notice>
      )}
      {view?.kind === "failed" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex min-w-0 items-start gap-2 corps text-foreground">
            <span className={ICON_SLOT}>
              <CircleAlertIcon className={cn(ICON, "text-destructive")} strokeWidth={1.5} aria-hidden="true" />
            </span>
            {t("settings.numbering.preview.failed")}
          </p>
          <Button
            variant="outline"
            className={SECONDARY_BUTTON}
            disabled={disabled}
            onClick={() => {
              // The button goes with the failure: the focus waits in the block.
              region.current?.focus();
              onRetry();
            }}
          >
            {t("settings.error.retry")}
          </Button>
        </div>
      )}
    </section>
  );
}
