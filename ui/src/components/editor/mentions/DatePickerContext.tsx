import { createContext, useContext } from "react";
import type { LocalDate } from "@/lib/format";

/** What opens the date picker: from the menu's « Choisir une date… » (no date yet) or from a chip (its date). */
export type DatePickerRequest = {
  /** Where the popover hangs: a chip, or the caret's rectangle. */
  anchor: Element | (() => DOMRect);
  /** The chip's date when editing, `null` when inserting. */
  date: LocalDate | null;
  onPick: (date: LocalDate) => void;
  /** After the picker closed (picked or not): the editor takes the focus back. */
  restoreFocus: () => void;
};

export type DatePickerApi = { open: (request: DatePickerRequest) => void };

export const DatePickerContext = createContext<DatePickerApi | null>(null);

/** The editor's picker; a no-op outside an editor (a chip rendered alone). */
export function useDatePicker(): DatePickerApi {
  return useContext(DatePickerContext) ?? { open: () => {} };
}
