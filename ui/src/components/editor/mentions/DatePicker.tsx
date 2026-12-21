/**
 * The date picker (spec §3.12, ux-notes §5, ui-notes « Date picker »): a month grid, Monday first, always 6 weeks, French
 * names, today marked, quick choices. `DatePickerView` is the dialog's content; `DatePickerProvider` owns the popover
 * (Radix, anchored under the caret or the chip) and hands `useDatePicker().open` to the chips and the menu.
 * Keyboard: arrows ±1 day / ±1 week, Début / Fin the week's Monday / Sunday, PageUp / PageDown the month (Shift: the
 * year), ↩ or Espace picks, Échap closes with no change and the editor takes the focus back. Hand-built, no dependency.
 */
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ICON_BUTTON } from "@/lib/controlClasses";
import { addDays, dateParts, type LocalDate, startOfWeek } from "@/lib/format";
import { harveyFr } from "../locale/fr";
import { editorScopeProps } from "../shortcut-scope";
import { type DatePickerApi, DatePickerContext, type DatePickerRequest } from "./DatePickerContext";
import { addMonths, longDateLabel, monthGrid, monthTitle, nextMonday, today, tomorrow, weekdayNames } from "./dates";

const WEEKDAY_INITIALS = weekdayNames().map((name) => name.slice(0, 1).toUpperCase());

export type DatePickerViewProps = {
  /** The chip's date when editing: its month is shown, the day selected and focused. */
  selected: LocalDate | null;
  /** Today, read when the picker opens. */
  now?: Date;
  onPick: (date: LocalDate) => void;
  onClose: () => void;
};

export function DatePickerView({ selected, now, onPick, onClose }: DatePickerViewProps) {
  const t = harveyFr.mentions;
  const todayDate = useMemo(() => today(now), [now]);
  const [focused, setFocused] = useState<LocalDate>(selected ?? todayDate);
  const [month, setMonth] = useState(() => {
    const [year, m] = dateParts(selected ?? todayDate);
    return { year, month: m };
  });
  const gridRef = useRef<HTMLDivElement>(null);
  const focusOnRender = useRef(true);
  const [announced, setAnnounced] = useState("");

  const grid = useMemo(() => monthGrid(month.year, month.month), [month]);

  // The grid is the one tab stop: the focused day takes the DOM focus when it changes by keyboard (and on open).
  useEffect(() => {
    if (!focusOnRender.current) return;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${focused}"]`)?.focus();
  }, [focused]);

  const showMonthOf = useCallback((d: LocalDate) => {
    const [year, m] = dateParts(d);
    setMonth((current) => {
      if (current.year === year && current.month === m) return current;
      setAnnounced(monthTitle(year, m));
      return { year, month: m };
    });
  }, []);

  const move = (next: LocalDate) => {
    focusOnRender.current = true;
    setFocused(next);
    showMonthOf(next);
  };

  const onGridKeyDown = (event: KeyboardEvent) => {
    const keys: Record<string, LocalDate> = {
      ArrowLeft: addDays(focused, -1),
      ArrowRight: addDays(focused, 1),
      ArrowUp: addDays(focused, -7),
      ArrowDown: addDays(focused, 7),
      Home: startOfWeek(focused),
      End: addDays(startOfWeek(focused), 6),
      PageUp: addMonths(focused, event.shiftKey ? -12 : -1),
      PageDown: addMonths(focused, event.shiftKey ? 12 : 1),
    };
    const next = keys[event.key];
    if (next) {
      event.preventDefault();
      move(next);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onPick(focused);
    }
  };

  const shiftMonth = (delta: number) => {
    const [year, m] = dateParts(
      addMonths(`${month.year}-${String(month.month).padStart(2, "0")}-01` as LocalDate, delta),
    );
    setAnnounced(monthTitle(year, m));
    setMonth({ year, month: m });
    // The roving tab stop follows the month: a focused day outside the new grid would leave no tabbable day.
    focusOnRender.current = false;
    setFocused(addMonths(focused, delta));
  };

  const dayLabel = (d: LocalDate) => {
    const long = longDateLabel(d);
    if (d === selected) return t.picker.selectedDay(long);
    return d === todayDate ? t.picker.todayDay(long) : long;
  };

  return (
    <div
      className="harvey-picker"
      role="dialog"
      aria-label={t.picker.label}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="harvey-picker-header">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={ICON_BUTTON}
                aria-label={t.picker.previousMonth}
                onClick={() => shiftMonth(-1)}
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t.picker.previousMonth}</TooltipContent>
          </Tooltip>
          <span className="harvey-picker-title" role="status" aria-live="polite">
            {monthTitle(month.year, month.month)}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={ICON_BUTTON}
                aria-label={t.picker.nextMonth}
                onClick={() => shiftMonth(1)}
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t.picker.nextMonth}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
      <div className="harvey-picker-weekdays" aria-hidden="true">
        {WEEKDAY_INITIALS.map((initial, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: seven fixed weekdays, "M" appears twice
          <span key={i}>{initial}</span>
        ))}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: an ARIA grid of day buttons (roving tabindex), not a data <table> */}
      <div ref={gridRef} role="grid" aria-label={monthTitle(month.year, month.month)} onKeyDown={onGridKeyDown}>
        {grid.map((week) => (
          // biome-ignore lint/a11y/useSemanticElements: row of the ARIA grid above
          // biome-ignore lint/a11y/useFocusableInteractive: a row is not a tab stop; the focused day is
          <div key={week[0]?.date} role="row" className="harvey-picker-week">
            {week.map((cell) => (
              // biome-ignore lint/a11y/useSemanticElements: cell of the ARIA grid above
              <button
                key={cell.date}
                type="button"
                role="gridcell"
                tabIndex={cell.date === focused ? 0 : -1}
                className="harvey-picker-day"
                data-date={cell.date}
                data-outside={cell.inMonth ? undefined : ""}
                data-today={cell.date === todayDate ? "" : undefined}
                data-selected={cell.date === selected ? "" : undefined}
                aria-label={dayLabel(cell.date)}
                aria-selected={cell.date === selected}
                onClick={() => onPick(cell.date)}
                onFocus={() => {
                  focusOnRender.current = false;
                  setFocused(cell.date);
                }}
              >
                {dateParts(cell.date)[2]}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="harvey-picker-quick">
        <button type="button" className="harvey-picker-quick-button" onClick={() => onPick(today())}>
          {t.picker.today}
        </button>
        <button type="button" className="harvey-picker-quick-button" onClick={() => onPick(tomorrow())}>
          {t.picker.tomorrow}
        </button>
        <button type="button" className="harvey-picker-quick-button" onClick={() => onPick(nextMonday())}>
          {t.picker.nextMonday}
        </button>
      </div>
      <span className="harvey-visually-hidden" role="status" aria-live="polite">
        {announced}
      </span>
    </div>
  );
}

/** Owns the picker popover for one editor: `open(request)` shows it, a pick or Échap closes it and restores the focus. */
export function DatePickerProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<DatePickerRequest | null>(null);
  const api = useMemo<DatePickerApi>(() => ({ open: setRequest }), []);

  const close = useCallback(
    (restore: boolean) => {
      setRequest(null);
      if (restore) request?.restoreFocus();
    },
    [request],
  );

  const virtualRef = useMemo(
    () => ({
      current: request
        ? {
            getBoundingClientRect: () =>
              typeof request.anchor === "function" ? request.anchor() : request.anchor.getBoundingClientRect(),
          }
        : null,
    }),
    [request],
  );

  return (
    <DatePickerContext.Provider value={api}>
      {children}
      <Popover open={request !== null} onOpenChange={(open) => !open && close(true)}>
        <PopoverPrimitive.Anchor virtualRef={virtualRef as never} />
        {request && (
          <PopoverContent
            {...editorScopeProps}
            className="harvey-picker-popover"
            sideOffset={8}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <DatePickerView
              selected={request.date}
              onPick={(picked) => {
                request.onPick(picked);
                close(true);
              }}
              onClose={() => close(true)}
            />
          </PopoverContent>
        )}
      </Popover>
    </DatePickerContext.Provider>
  );
}
