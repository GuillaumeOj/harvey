import { PencilIcon } from "lucide-react";
import { type Ref, useId, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { RadioCards } from "@/components/ui-kit/RadioCards";
import { type MessageKey, t } from "@/i18n";
import { CARD, ICON } from "@/lib/controlClasses";
import { useLostFocus } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { type FormatChoice, fieldErrors, RESETS, resetNeeds, SCOPES, scopeNeeds } from "./model";
import { PatternEditor } from "./PatternEditor";
import { PreviewBlock } from "./PreviewBlock";
import { SaveFooter } from "./SaveFooter";
import { SchemeOptions } from "./SchemeOptions";
import type { NumberingFormState } from "./useNumberingForm";

const card = (value: FormatChoice, example?: string) => ({
  value,
  label: t(`numbering.preset.${value}.label` satisfies MessageKey),
  help: t(`numbering.preset.${value}.help` satisfies MessageKey),
  example: example ?? <PencilIcon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} />,
  spokenExample: example && t("numbering.a11y.example", { example }),
});

/** The format of a target: a preset or a pattern of one's own, its preview, and « Enregistrer ». */
export function FormatCard({ form, saveRef }: { form: NumberingFormState; saveRef?: Ref<HTMLButtonElement> }) {
  const titleId = useId();
  const cards = useRef<HTMLDivElement>(null);
  const { draft, segments, presets, answer, disabled, edit } = form;

  const focusCard = () => cards.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  const editor = useRef<HTMLDivElement>(null);
  const lostFocus = useLostFocus(editor);
  const custom = draft.choice === "custom";
  // A saved format that is a preset's takes the editor away, and the focus with it: it goes to the card.
  useLayoutEffect(() => {
    if (!custom && lostFocus()) focusCard();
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
          <div ref={editor} className="flex flex-col gap-4">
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
        saveRef={saveRef}
        onCancel={() => {
          flushSync(form.cancel);
          focusCard();
        }}
      />
    </div>
  );
}
