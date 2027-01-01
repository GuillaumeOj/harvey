import { PencilIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { isModalOpen } from "@/app/shortcuts";
import { RadioCards } from "@/components/ui-kit/RadioCards";
import { type MessageKey, t } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { type FormatChoice, fieldErrors, RESETS, resetNeeds, SCOPES, scopeNeeds } from "./model";
import { PatternEditor } from "./PatternEditor";
import { PreviewBlock } from "./PreviewBlock";
import { SaveFooter } from "./SaveFooter";
import { SchemeOptions } from "./SchemeOptions";
import type { NumberingFormState } from "./useNumberingForm";

export const CARD = "rounded-(--rayon-moyen) border border-border bg-card";

const card = (value: FormatChoice, example?: string) => ({
  value,
  label: t(`numbering.preset.${value}.label` satisfies MessageKey),
  help: t(`numbering.preset.${value}.help` satisfies MessageKey),
  example: example ?? <PencilIcon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} />,
  spokenExample: example && t("numbering.a11y.example", { example }),
});

/** The format of a target: a preset or a pattern of one's own, its preview, and « Enregistrer ». */
export function FormatCard({ form }: { form: NumberingFormState }) {
  const titleId = useId();
  const cards = useRef<HTMLDivElement>(null);
  const { draft, segments, presets, answer, disabled, edit } = form;

  // ⌘S anywhere in the section. WebKit must not take it, even when there is nothing to save.
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== "s" || !event.metaKey || event.shiftKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    if (!event.repeat && !isModalOpen()) void form.saveWhenChecked();
  });
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const focusCard = () => cards.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  /** Whether the focus is in the custom format. React sends no `blur` for a field it removes: it stays `true` then. */
  const inCustom = useRef(false);
  const custom = draft.choice === "custom";
  // A saved format that is a preset's takes the field away, and the focus with it: it goes to the card.
  useLayoutEffect(() => {
    if (custom || !inCustom.current) return;
    inCustom.current = false;
    focusCard();
  });

  return (
    <div className={cn(CARD, "divide-y divide-border")}>
      <div className="flex flex-col gap-3 p-4">
        <h3 id={titleId} className="corps-fort text-foreground">
          {t("numbering.format")}
        </h3>
        <RadioCards
          ref={cards}
          labelledBy={titleId}
          cards={[...presets.map(({ id, example }) => card(id, example)), card("custom")]}
          value={draft.choice}
          onChange={form.choose}
          disabled={disabled}
        />
        {custom ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: it only notes where the focus is.
          <div
            className="flex flex-col gap-4"
            onFocus={() => {
              inCustom.current = true;
            }}
            onBlur={() => {
              inCustom.current = false;
            }}
          >
            <PatternEditor
              pattern={draft.pattern}
              segments={segments}
              errors={fieldErrors(answer, "pattern")}
              disabled={disabled}
              onChange={(pattern) => edit({ pattern })}
              onEnter={() => void form.saveWhenChecked()}
            />
            <div className="grid grid-cols-2 gap-4 @max-[25.5rem]:grid-cols-1">
              <SchemeOptions
                title={t("settings.numbering.reset")}
                options={RESETS.map((value) => ({
                  value,
                  label: t(`settings.numbering.reset.${value}`),
                  needs: resetNeeds(value, segments),
                }))}
                value={draft.reset}
                errors={fieldErrors(answer, "reset")}
                disabled={disabled}
                onChange={(reset) => edit({ reset })}
              />
              <SchemeOptions
                title={t("settings.numbering.scope")}
                options={SCOPES.map((value) => ({
                  value,
                  label: t(`settings.numbering.scope.${value}`),
                  needs: scopeNeeds(value, segments),
                }))}
                value={draft.scope}
                errors={fieldErrors(answer, "scope")}
                disabled={disabled}
                onChange={(scope) => edit({ scope })}
              />
            </div>
          </div>
        ) : (
          <p className="corps text-muted-foreground">
            {t(`settings.numbering.summary.${draft.scope === "global" ? "global" : "area"}`)}
          </p>
        )}
      </div>
      <PreviewBlock view={form.view} areaPicker={form.areaPicker} disabled={disabled} onRetry={form.retryPreview} />
      <SaveFooter
        form={form}
        onCancel={() => {
          flushSync(form.cancel);
          focusCard();
        }}
      />
    </div>
  );
}
