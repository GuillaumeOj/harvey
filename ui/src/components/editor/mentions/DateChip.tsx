/**
 * The date chip (spec §3.13): calendar icon + `jj/mm/aaaa`, outline only; `aria-label` and tooltip are the long form.
 * In edit mode a click opens the picker on that date (one undo step: `updateInlineContent`); read-only and disabled
 * editors only show it. Past and future dates look the same (ux decision).
 */
import { Calendar } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { asLocalDate, formatDate, type LocalDate } from "@/lib/format";
import { harveyFr } from "../locale/fr";
import type { HarveyEditor } from "../schema";
import { announce } from "./announce";
import { useDatePicker } from "./DatePickerContext";
import { longDateLabel } from "./dates";
import { useChipSelection } from "./useChipSelection";

export type DateChipProps = {
  date: string;
  editor: HarveyEditor;
  getPos: () => number | undefined;
  onChange: (date: LocalDate) => void;
};

export function DateChip({ date, editor, getPos, onChange }: DateChipProps) {
  const picker = useDatePicker();
  const selection = useChipSelection(editor, getPos);
  const [hover, setHover] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const editable = editor.isEditable;

  let local: LocalDate;
  try {
    local = asLocalDate(date);
  } catch {
    return null;
  }
  const long = longDateLabel(local);

  const openPicker = () => {
    // Read when used: the editor can turn read-only after the chip rendered.
    if (!editor.isEditable || !ref.current) return;
    picker.open({
      anchor: ref.current,
      date: local,
      onPick: (next) => {
        onChange(next);
        announce(editor, harveyFr.mentions.announce.dateChanged(longDateLabel(next)));
      },
      restoreFocus: () => editor.focus(),
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") openPicker();
  };

  return (
    <TooltipProvider>
      <Tooltip open={hover || selection === "node"} onOpenChange={setHover}>
        <TooltipTrigger asChild>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: an atom inside the editable text: ProseMirror gives it the keyboard focus (node selection) */}
          {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the button role is set in edit mode only; read-only keeps the label */}
          <span
            ref={ref}
            className="harvey-chip"
            data-chip="date"
            data-editable={editable || undefined}
            data-selection={selection ?? undefined}
            role={editable ? "button" : undefined}
            aria-label={editable ? harveyFr.mentions.picker.chipButton(long) : long}
            onClick={openPicker}
            onKeyDown={onKeyDown}
          >
            <Calendar className="harvey-chip-icon" aria-hidden="true" />
            <span className="harvey-chip-label">{formatDate(local)}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent aria-hidden="true">{long}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
