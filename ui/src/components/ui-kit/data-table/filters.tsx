import { ListFilter, X } from "lucide-react";
import { type Ref, useEffect, useId, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { type MessageKey, t, tn } from "@/i18n";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { asLocalDate, formatDate, type LocalDate, todayLocalDate } from "@/lib/format";
import { parseLocalDate } from "@/lib/parse";
import { cn } from "@/lib/utils";
import { SECONDARY_BUTTON, TEXT_BUTTON } from "../buttons";
import { LIST_PALETTE } from "../listPalette";
import { isFilterActive, isRangeInverted } from "./model";
import type { DateRangeValue, FilterDef, FilterValue } from "./types";

type Filters = Record<string, FilterValue>;

// ---- Dates ----------------------------------------------------------------------------------------------------

function dateParts(d: LocalDate): [number, number, number] {
  const [y = 0, m = 1, day = 1] = d.split("-").map(Number);
  return [y, m, day];
}

function fromUtc(date: Date): LocalDate {
  return asLocalDate(date.toISOString().slice(0, 10));
}

/** `d` moved by `days` calendar days. */
export function addDays(d: LocalDate, days: number): LocalDate {
  const [y, m, day] = dateParts(d);
  return fromUtc(new Date(Date.UTC(y, m - 1, day + days)));
}

export type QuickRange = "today" | "last_7_days" | "last_30_days" | "this_month" | "this_year";
export const QUICK_RANGES: readonly QuickRange[] = ["today", "last_7_days", "last_30_days", "this_month", "this_year"];

/** The five quick ranges of the date filter (kit-ux.md §1.6), both ends included. */
export function quickRange(range: QuickRange, today: LocalDate = todayLocalDate()): DateRangeValue {
  const [y, m] = dateParts(today);
  switch (range) {
    case "today":
      return { from: today, to: today };
    case "last_7_days":
      return { from: addDays(today, -6), to: today };
    case "last_30_days":
      return { from: addDays(today, -29), to: today };
    case "this_month":
      return { from: fromUtc(new Date(Date.UTC(y, m - 1, 1))), to: fromUtc(new Date(Date.UTC(y, m, 0))) };
    case "this_year":
      return { from: fromUtc(new Date(Date.UTC(y, 0, 1))), to: fromUtc(new Date(Date.UTC(y, 11, 31))) };
  }
}

// ---- Chip text ------------------------------------------------------------------------------------------------

/** What a chip says (`short`, at most two values then « +n ») and its full text (tooltip, accessible name). */
export function chipText<T>(def: FilterDef<T>, value: FilterValue): { short: string; full: string } {
  const label = t(def.label);
  if (typeof value === "boolean") {
    const text = t("table.filter.chip.values", { label, values: t(value ? "table.filter.yes" : "table.filter.no") });
    return { short: text, full: text };
  }
  if (Array.isArray(value)) {
    const options = def.kind === "select" || def.kind === "multi_select" ? def.options : [];
    const names = value.map((v) => options.find((o) => o.value === v)?.label ?? v);
    const more = names.length > 2 ? ` ${t("table.filter.chip.more", { count: names.length - 2 })}` : "";
    return {
      short: t("table.filter.chip.values", { label, values: `${names.slice(0, 2).join(", ")}${more}` }),
      full: t("table.filter.chip.values", { label, values: names.join(", ") }),
    };
  }
  const from = value.from === null ? "" : formatDate(value.from);
  const to = value.to === null ? "" : formatDate(value.to);
  const text =
    value.from !== null && value.to !== null
      ? t("table.filter.chip.range", { label, from, to })
      : value.from !== null
        ? t("table.filter.chip.since", { label, from })
        : t("table.filter.chip.until", { label, to });
  return { short: text, full: text };
}

// ---- Popover --------------------------------------------------------------------------------------------------

function SectionHeader({ legend, set, onClear }: { legend: string; set: boolean; onClear: () => void }) {
  return (
    <div className="flex h-6 items-center justify-between">
      <legend className="corps-fort float-left">{legend}</legend>
      {set && (
        <button type="button" className={TEXT_BUTTON} onClick={onClear}>
          {t("table.filter.clear_one")}
        </button>
      )}
    </div>
  );
}

const OPTION_ROW = "flex h-7 items-center gap-2";

function ChoiceSection<T>({
  def,
  value,
  onChange,
}: {
  def: Extract<FilterDef<T>, { kind: "select" | "multi_select" | "boolean" }>;
  value: FilterValue | undefined;
  onChange: (value: FilterValue | undefined) => void;
}) {
  const id = useId();
  const set = isFilterActive(value);
  const options =
    def.kind === "boolean"
      ? [
          { value: "true", label: t("table.filter.yes"), color: undefined },
          { value: "false", label: t("table.filter.no"), color: undefined },
        ]
      : def.options;
  const dot = (color: (typeof options)[number]["color"]) =>
    color && <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", LIST_PALETTE[color].dot)} />;

  if (def.kind === "multi_select") {
    const selected = Array.isArray(value) ? value : [];
    return (
      <fieldset data-filter-section={def.id} className="flex flex-col gap-2 border-surface-separateur border-t py-3">
        <SectionHeader legend={t(def.label)} set={set} onClear={() => onChange(undefined)} />
        <div className="flex flex-col">
          {options.map((option) => {
            const checked = selected.includes(option.value);
            return (
              <div key={option.value} className={OPTION_ROW}>
                <Checkbox
                  id={`${id}-${option.value}`}
                  checked={checked}
                  onCheckedChange={(next) => {
                    const values = next ? [...selected, option.value] : selected.filter((v) => v !== option.value);
                    onChange(values.length > 0 ? values : undefined);
                  }}
                />
                {dot(option.color)}
                <Label htmlFor={`${id}-${option.value}`} className="corps font-normal">
                  {option.label}
                </Label>
              </div>
            );
          })}
        </div>
      </fieldset>
    );
  }

  const current = typeof value === "boolean" ? String(value) : Array.isArray(value) && value.length > 0 ? value[0] : "";
  return (
    <fieldset data-filter-section={def.id} className="flex flex-col gap-2 border-surface-separateur border-t py-3">
      <SectionHeader legend={t(def.label)} set={set} onClear={() => onChange(undefined)} />
      <RadioGroup
        value={current}
        aria-label={t(def.label)}
        onValueChange={(next) => {
          if (next === "") onChange(undefined);
          else if (def.kind === "boolean") onChange(next === "true");
          else onChange([next]);
        }}
        className="gap-0"
      >
        {[{ value: "", label: t("table.filter.all"), color: undefined }, ...options].map((option) => (
          <div key={option.value} className={OPTION_ROW}>
            <RadioGroupItem id={`${id}-${option.value || "all"}`} value={option.value} />
            {dot(option.color)}
            <Label htmlFor={`${id}-${option.value || "all"}`} className="corps font-normal">
              {option.label}
            </Label>
          </div>
        ))}
      </RadioGroup>
    </fieldset>
  );
}

/** What a typed draft commits: `null` when empty, the date when it parses, `undefined` when it does not. */
function readDraft(text: string): { value: LocalDate | null } | { error: MessageKey } {
  if (text.trim() === "") return { value: null };
  const parsed = parseLocalDate(text);
  return parsed.ok ? { value: parsed.value } : { error: parsed.error };
}

function DateInput({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: LocalDate | null;
  onCommit: (value: LocalDate | null) => void;
}) {
  const id = useId();
  const [text, setText] = useState(value === null ? "" : formatDate(value));
  const [parseError, setParseError] = useState<string | undefined>();
  // A value set from outside (quick range, « Effacer ») replaces whatever was typed.
  useEffect(() => {
    setText(value === null ? "" : formatDate(value));
    setParseError(undefined);
  }, [value]);

  const commit = () => {
    const draft = readDraft(text);
    if ("error" in draft) {
      setParseError(t(draft.error));
      return;
    }
    setParseError(undefined);
    if (draft.value !== value) onCommit(draft.value);
    else if (draft.value !== null) setText(formatDate(draft.value));
  };

  // Échap or an outside click unmounts the popover with no blur: a good draft still applies.
  const latest = useRef({ text, value, onCommit });
  latest.current = { text, value, onCommit };
  useEffect(
    () => () => {
      const draft = readDraft(latest.current.text);
      if ("value" in draft && draft.value !== latest.current.value) latest.current.onCommit(draft.value);
    },
    [],
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <Label htmlFor={id} className="corps-fort">
        {label}
      </Label>
      <Input
        id={id}
        value={text}
        placeholder={t("form.date.placeholder")}
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={parseError !== undefined || undefined}
        aria-describedby={parseError !== undefined ? `${id}-error` : undefined}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      {parseError !== undefined && (
        <span id={`${id}-error`} className="corps text-destructive">
          {parseError}
        </span>
      )}
    </div>
  );
}

function DateRangeSection<T>({
  def,
  value,
  onChange,
}: {
  def: Extract<FilterDef<T>, { kind: "date_range" }>;
  value: FilterValue | undefined;
  onChange: (value: FilterValue | undefined) => void;
}) {
  const range: DateRangeValue =
    value !== undefined && typeof value === "object" && !Array.isArray(value) ? value : { from: null, to: null };
  const set = isFilterActive(range);
  const commit = (next: DateRangeValue) => onChange(isFilterActive(next) ? next : undefined);
  const inverted = isRangeInverted(range) ? t("table.filter.range_inverted") : undefined;
  return (
    <fieldset data-filter-section={def.id} className="flex flex-col gap-2 border-surface-separateur border-t py-3">
      <SectionHeader legend={t(def.label)} set={set} onClear={() => onChange(undefined)} />
      <div className="flex gap-2">
        <DateInput label={t("table.filter.from")} value={range.from} onCommit={(from) => commit({ ...range, from })} />
        <DateInput label={t("table.filter.to")} value={range.to} onCommit={(to) => commit({ ...range, to })} />
      </div>
      {inverted && (
        <p role="alert" className="corps text-destructive">
          {inverted}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {QUICK_RANGES.map((name) => (
          <button
            key={name}
            type="button"
            className={cn(
              SECONDARY_BUTTON,
              "corps h-7 rounded-(--rayon-petit) border px-2 hover:bg-surface-separateur",
            )}
            onClick={() => commit(quickRange(name))}
          >
            {t(`table.filter.range.${name}`)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export interface FilterPopoverProps<T> {
  filters: readonly FilterDef<T>[];
  values: Filters;
  onChange: (id: string, value: FilterValue | undefined) => void;
  onClearAll: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The section to scroll to and focus when it opens (a chip's body was activated). */
  focusSection: string | null;
  disabled: boolean;
  triggerRef: Ref<HTMLButtonElement>;
}

/** « Filtrer » and its popover (kit-ux.md §1.6): one section per filter, applied at once. */
export function FilterPopover<T>({
  filters,
  values,
  onChange,
  onClearAll,
  open,
  onOpenChange,
  focusSection,
  disabled,
  triggerRef,
}: FilterPopoverProps<T>) {
  const titleId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const active = filters.filter((def) => isFilterActive(values[def.id])).length;
  return (
    <Popover open={open} onOpenChange={(next) => !disabled && onOpenChange(next)}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-disabled={disabled || undefined}
          aria-label={active > 0 ? tn("table.filter.button.active", active) : undefined}
          className={cn(
            SECONDARY_BUTTON,
            "corps-fort inline-flex h-(--coque-controle) items-center gap-2 rounded-(--rayon-petit) border px-3 aria-disabled:opacity-50",
            open && "bg-surface-separateur",
          )}
        >
          <ListFilter className={ICON} aria-hidden="true" />
          {t("table.filter.button")}
          {active > 0 && (
            <span
              aria-hidden="true"
              className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1.25 font-semibold text-[0.6875rem] text-primary-foreground tabular-nums"
            >
              {active}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        role="dialog"
        aria-labelledby={titleId}
        className="flex max-h-96 w-(--kit-filtres-largeur) flex-col px-4"
        onOpenAutoFocus={(event) => {
          if (focusSection === null) return;
          const section = contentRef.current?.querySelector<HTMLElement>(`[data-filter-section="${focusSection}"]`);
          // The checked radio first, else the section's first control.
          const control =
            section?.querySelector<HTMLElement>('[role="radio"][data-state="checked"]') ??
            section?.querySelector<HTMLElement>('[role="radio"], [role="checkbox"], input');
          if (!control) return;
          event.preventDefault();
          section?.scrollIntoView({ block: "nearest" });
          control.focus();
        }}
      >
        <div className="flex h-11 shrink-0 items-center justify-between">
          <h2 id={titleId} className="titre-carte">
            {t("table.filter.title")}
          </h2>
          <button
            type="button"
            className={cn(TEXT_BUTTON, "disabled:opacity-50 disabled:hover:no-underline")}
            disabled={active === 0}
            onClick={onClearAll}
          >
            {t("table.filter.clear_all")}
          </button>
        </div>
        <div className="-mx-4 min-h-0 overflow-y-auto px-4">
          {filters.map((def) =>
            def.kind === "date_range" ? (
              <DateRangeSection key={def.id} def={def} value={values[def.id]} onChange={(v) => onChange(def.id, v)} />
            ) : (
              <ChoiceSection key={def.id} def={def} value={values[def.id]} onChange={(v) => onChange(def.id, v)} />
            ),
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---- Chips ----------------------------------------------------------------------------------------------------

export interface FilterChipsProps<T> {
  filters: readonly FilterDef<T>[];
  values: Filters;
  onEdit: (id: string) => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
}

/** One chip per active filter, in `filters` order; « Tout effacer » from two chips on (kit-ux.md §1.6). */
export function FilterChips<T>({ filters, values, onEdit, onRemove, onClearAll }: FilterChipsProps<T>) {
  const chips = filters.flatMap((def) => {
    const value = values[def.id];
    return value !== undefined && isFilterActive(value) ? [{ def, ...chipText(def, value) }] : [];
  });
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {chips.map(({ def, short, full }) => (
        // biome-ignore lint/a11y/useSemanticElements: a pair of buttons, not a form fieldset.
        <div
          key={def.id}
          role="group"
          aria-label={full}
          className="flex h-7 items-center gap-1 rounded-full border border-input bg-card pr-1 pl-2.5"
        >
          <button
            type="button"
            title={full}
            aria-label={`${full}. ${t("table.filter.chip.edit", { label: t(def.label) })}`}
            className={cn("corps max-w-80 truncate rounded-full", FOCUS_RING)}
            onClick={() => onEdit(def.id)}
          >
            {short}
          </button>
          <button
            type="button"
            aria-label={t("table.filter.chip.remove", { label: t(def.label) })}
            className={cn(
              "inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-separateur hover:text-foreground",
              FOCUS_RING,
            )}
            onClick={() => onRemove(def.id)}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
      {chips.length >= 2 && (
        <button type="button" className={cn(TEXT_BUTTON, "h-6")} onClick={onClearAll}>
          {t("table.filter.clear_all")}
        </button>
      )}
    </div>
  );
}
