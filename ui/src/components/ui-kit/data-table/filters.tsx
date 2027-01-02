import { ListFilter, X } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import type { RefColor } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { type MessageKey, t, tn } from "@/i18n";
import { FOCUS_RING, ICON, SMALL_ICON_BUTTON } from "@/lib/controlClasses";
import { addDays, dateParts, formatDate, type LocalDate, localDateOf, todayLocalDate } from "@/lib/format";
import { parseLocalDate } from "@/lib/parse";
import { cn } from "@/lib/utils";
import { SECONDARY_BUTTON, TEXT_BUTTON } from "../buttons";
import { Combobox } from "../Combobox";
import { StatusDot } from "../StatusDot";
import { isFilterActive, isRangeInverted } from "./model";
import { SEARCH_MAX_LENGTH } from "./TableToolbar";
import type { DateRangeValue, FilterDef, FilterValue } from "./types";

type Filters = Record<string, FilterValue>;

// ---- Dates ----------------------------------------------------------------------------------------------------

type QuickRange = "today" | "last_7_days" | "last_30_days" | "this_month" | "this_year";
const QUICK_RANGES: readonly QuickRange[] = ["today", "last_7_days", "last_30_days", "this_month", "this_year"];

/** The five quick ranges of the date filter (kit-ux.md §1.6), both ends included. */
function quickRange(range: QuickRange, today: LocalDate = todayLocalDate()): DateRangeValue {
  const [y, m] = dateParts(today);
  switch (range) {
    case "today":
      return { from: today, to: today };
    case "last_7_days":
      return { from: addDays(today, -6), to: today };
    case "last_30_days":
      return { from: addDays(today, -29), to: today };
    case "this_month":
      return { from: localDateOf(y, m, 1), to: localDateOf(y, m + 1, 0) };
    case "this_year":
      return { from: localDateOf(y, 1, 1), to: localDateOf(y, 12, 31) };
  }
}

// ---- Chip text ------------------------------------------------------------------------------------------------

/** What a chip says (`short`, at most two values then « +n ») and its full text (tooltip, accessible name). */
function chipText<T>(def: FilterDef<T>, value: FilterValue): { short: string; full: string } {
  const label = t(def.label);
  if (typeof value === "boolean") {
    const text = t("table.filter.chip.values", { label, values: t(value ? "table.filter.yes" : "table.filter.no") });
    return { short: text, full: text };
  }
  if (Array.isArray(value)) {
    const options =
      def.kind === "select" || def.kind === "multi_select"
        ? def.options
        : def.kind === "record" && def.selected
          ? [def.selected]
          : [];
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

/** One filter of the popover: its legend, « Effacer » once set, then its controls. */
function FilterSection({
  id,
  legend,
  set,
  onClear,
  children,
}: {
  id: string;
  legend: string;
  set: boolean;
  onClear: () => void;
  children: ReactNode;
}) {
  return (
    <fieldset data-filter-section={id} className="flex flex-col gap-2 border-surface-separateur border-t py-3">
      <div className="flex h-[1.5rem] items-center justify-between">
        <legend className="corps-fort float-left">{legend}</legend>
        {set && (
          <button type="button" className={TEXT_BUTTON} onClick={onClear}>
            {t("table.filter.clear_one")}
          </button>
        )}
      </div>
      {children}
    </fieldset>
  );
}

/** A checkbox or radio with its colour dot and label. */
function OptionRow({
  id,
  label,
  color,
  children,
}: {
  id: string;
  label: string;
  color: RefColor | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex h-7 items-center gap-2">
      {children}
      {color && <StatusDot color={color} />}
      <Label htmlFor={id} className="corps">
        {label}
      </Label>
    </div>
  );
}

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
  const options =
    def.kind === "boolean"
      ? [
          { value: "true", label: t("table.filter.yes"), color: undefined },
          { value: "false", label: t("table.filter.no"), color: undefined },
        ]
      : def.options;
  const section = {
    id: def.id,
    legend: t(def.label),
    set: isFilterActive(value),
    onClear: () => onChange(undefined),
  };

  if (def.kind === "multi_select") {
    const selected = Array.isArray(value) ? value : [];
    return (
      <FilterSection {...section}>
        <div className="flex flex-col">
          {options.map((option) => (
            <OptionRow key={option.value} id={`${id}-${option.value}`} label={option.label} color={option.color}>
              <Checkbox
                id={`${id}-${option.value}`}
                checked={selected.includes(option.value)}
                onCheckedChange={(next) => {
                  const values = next ? [...selected, option.value] : selected.filter((v) => v !== option.value);
                  onChange(values.length > 0 ? values : undefined);
                }}
              />
            </OptionRow>
          ))}
        </div>
      </FilterSection>
    );
  }

  const current = typeof value === "boolean" ? String(value) : (Array.isArray(value) && value[0]) || "";
  return (
    <FilterSection {...section}>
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
          <OptionRow key={option.value} id={`${id}-${option.value}`} label={option.label} color={option.color}>
            <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
          </OptionRow>
        ))}
      </RadioGroup>
    </FilterSection>
  );
}

function RecordSection<T>({
  def,
  value,
  onChange,
}: {
  def: Extract<FilterDef<T>, { kind: "record" }>;
  value: FilterValue | undefined;
  onChange: (value: FilterValue | undefined) => void;
}) {
  const label = t(def.label);
  return (
    <FilterSection id={def.id} legend={label} set={isFilterActive(value)} onClear={() => onChange(undefined)}>
      <Combobox
        mode="choice"
        aria-label={label}
        maxLength={SEARCH_MAX_LENGTH}
        placeholder={t(def.placeholder)}
        value={isFilterActive(value) ? def.selected : null}
        search={def.search}
        onChange={(option) => onChange([option.value])}
      />
    </FilterSection>
  );
}

/** What a typed draft commits: `null` when empty, the date when it parses, else the parse error. */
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
  const range: DateRangeValue = typeof value === "object" && !Array.isArray(value) ? value : { from: null, to: null };
  const commit = (next: DateRangeValue) => onChange(isFilterActive(next) ? next : undefined);
  const inverted = isRangeInverted(range) ? t("table.filter.range_inverted") : undefined;
  return (
    <FilterSection id={def.id} legend={t(def.label)} set={isFilterActive(range)} onClear={() => onChange(undefined)}>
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
          <Button
            key={name}
            type="button"
            variant="outline"
            className={cn(SECONDARY_BUTTON, "corps h-[1.75rem] px-2")}
            onClick={() => commit(quickRange(name))}
          >
            {t(`table.filter.range.${name}`)}
          </Button>
        ))}
      </div>
    </FilterSection>
  );
}

interface FilterPopoverProps<T> {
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
    // Disabled (loading, error) only keeps it from opening: an open popover must still close on Échap or an outside click.
    <Popover open={open} onOpenChange={(next) => (!next || !disabled) && onOpenChange(next)}>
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
              className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary etiquette px-1.25 text-primary-foreground tabular-nums"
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
        // As tall as its filters, up to the room left in the window.
        collisionPadding={8}
        className="flex max-h-(--radix-popover-content-available-height) w-(--kit-filtres-largeur) flex-col px-4"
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
          {filters.map((def) => {
            const props = { value: values[def.id], onChange: (v: FilterValue | undefined) => onChange(def.id, v) };
            if (def.kind === "date_range") return <DateRangeSection key={def.id} def={def} {...props} />;
            if (def.kind === "record") return <RecordSection key={def.id} def={def} {...props} />;
            return <ChoiceSection key={def.id} def={def} {...props} />;
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---- Chips ----------------------------------------------------------------------------------------------------

interface FilterChipsProps<T> {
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
            className={cn(SMALL_ICON_BUTTON, "rounded-full")}
            onClick={() => onRemove(def.id)}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
      {chips.length >= 2 && (
        <button type="button" className={TEXT_BUTTON} onClick={onClearAll}>
          {t("table.filter.clear_all")}
        </button>
      )}
    </div>
  );
}
