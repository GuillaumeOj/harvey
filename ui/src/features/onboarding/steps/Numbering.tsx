import { useQueryClient } from "@tanstack/react-query";
import { HashIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { NumberingPreset, NumberingPresetId } from "@/bindings";
import { SMALL } from "@/components/backup/lines";
import { TEXT_BUTTON } from "@/components/ui-kit/buttons";
import { type MessageKey, t } from "@/i18n";
import { todayLocalDate } from "@/lib/format";
import { useDayRefresh } from "@/lib/query/dayRefresh";
import { cn } from "@/lib/utils";
import { onboardingQueryKey } from "../query";
import { registerOnboardingStep, type StepProps } from "../registry";

/**
 * One preset: its name, its line, and a reference it would give. The whole row picks it. A native radio: the arrows
 * select, and `⌘↩` goes through to the container (Radix's radio swallows `↩`).
 */
function PresetRow({
  preset,
  name,
  checked,
  onPick,
}: {
  preset: NumberingPreset;
  name: string;
  checked: boolean;
  onPick: () => void;
}) {
  const id = useId();
  const part = (name: string) => `${id}-${name}`;
  const area = preset.id === "area_year";
  return (
    <label
      htmlFor={part("radio")}
      // The border takes its room from the padding: nothing moves with the selection.
      className={cn(
        "flex gap-3 rounded-(--rayon-moyen) bg-card text-foreground hover:bg-surface-separateur has-focus-visible:outline-2 has-focus-visible:outline-ring has-focus-visible:outline-solid",
        checked ? "border-2 border-primary px-[15px] py-[11px]" : "border border-border px-4 py-3",
      )}
    >
      <input
        type="radio"
        id={part("radio")}
        name={name}
        value={preset.id}
        checked={checked}
        onChange={onPick}
        aria-labelledby={part("label")}
        aria-describedby={[part("help"), area && part("area"), part("example")].filter(Boolean).join(" ")}
        // The row shows the focus. The dot is what the checked border leaves, in rem so that it grows with the text.
        className="mt-0.5 size-(--kit-case) shrink-0 appearance-none rounded-full border border-input bg-card outline-none checked:border-[0.3125rem] checked:border-primary checked:bg-primary-foreground"
      />
      {/* The example sits beside the name; in a narrow column it goes under the texts. */}
      <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-3 @max-[24rem]:grid-cols-1">
        <span id={part("label")} className="corps-fort">
          {t(`numbering.preset.${preset.id}.label` satisfies MessageKey)}
        </span>
        <span
          aria-hidden="true"
          className="font-mono text-[0.8125rem]/[1.125rem] wrap-anywhere @max-[24rem]:order-last @max-[24rem]:mt-1"
        >
          {preset.example}
        </span>
        <span id={part("help")} className={cn(SMALL, "col-span-full text-muted-foreground")}>
          {t(`numbering.preset.${preset.id}.help` satisfies MessageKey)}
        </span>
        {area && (
          <span id={part("area")} className={cn(SMALL, "col-span-full mt-1 text-muted-foreground")}>
            {t("onboarding.numbering.area_codes")}
          </span>
        )}
        <span id={part("example")} className="sr-only">
          {t("numbering.a11y.example", { example: preset.example })}
        </span>
      </span>
    </label>
  );
}

/**
 * « Numérotation des dossiers » (numbering-ux.md §7): the three presets, the one in force selected. A custom format is
 * kept unless a preset is picked over it.
 */
function Numbering({ state, Heading, primaryLabel, setPayload, setDirty }: StepProps) {
  const numbering = state.numbering;
  const current = numbering?.current ?? null;
  /** `null` follows the format in force. */
  const [picked, setPicked] = useState<NumberingPresetId | null>(null);
  const selected = picked ?? current;
  const group = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // The examples are of the day the state was read on.
  const client = useQueryClient();
  const [day, setDay] = useState<string>(todayLocalDate);
  useDayRefresh(day, () => {
    setDay(todayLocalDate());
    void client.invalidateQueries({ queryKey: onboardingQueryKey });
  });

  useEffect(() => setPayload({ kind: "numbering", preset: selected }), [selected, setPayload]);
  useEffect(() => setDirty(selected !== current), [selected, current, setDirty]);

  return (
    <div className="@container flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Heading>{t("onboarding.step.numbering.label")}</Heading>
        <p className="corps text-texte-secondaire">{t("onboarding.numbering.intro")}</p>
      </div>
      {numbering && current === null && (
        <div className="flex flex-col items-start gap-1 rounded-(--rayon-moyen) bg-surface-separateur px-4 py-3">
          <h2 className="corps-fort text-foreground">{t("onboarding.numbering.current")}</h2>
          <p className="font-mono text-[0.8125rem]/[1.25rem] text-foreground wrap-anywhere">{numbering.pattern}</p>
          <p className="corps text-muted-foreground">
            {t(`onboarding.numbering.current.${picked ? "replace" : "keep"}`, { action: primaryLabel })}
          </p>
          {picked && (
            <button
              type="button"
              onClick={() => {
                setPicked(null);
                group.current?.querySelector("input")?.focus();
              }}
              className={cn(TEXT_BUTTON, "-ms-1")}
            >
              {t("onboarding.numbering.current.restore")}
            </button>
          )}
        </div>
      )}
      <span id={titleId} className="sr-only">
        {t("numbering.format")}
      </span>
      <div ref={group} role="radiogroup" aria-labelledby={titleId} className="flex flex-col gap-2">
        {numbering?.presets.map((preset) => (
          <PresetRow
            key={preset.id}
            preset={preset}
            name={titleId}
            checked={preset.id === selected}
            onPick={() => setPicked(preset.id)}
          />
        ))}
      </div>
      <p className="corps text-muted-foreground">{t("onboarding.numbering.custom_hint")}</p>
    </div>
  );
}

registerOnboardingStep({
  id: "numbering",
  labelKey: "onboarding.step.numbering.label",
  summaryKey: "onboarding.step.numbering.summary",
  icon: HashIcon,
  retryOnFailure: true,
  component: Numbering,
});
