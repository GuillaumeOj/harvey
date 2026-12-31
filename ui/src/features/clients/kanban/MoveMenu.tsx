/** « Déplacer vers… » (clients-ux.md §6.2): the drop targets of a card, without the mouse. */
import { CheckIcon } from "lucide-react";
import { useId, useRef } from "react";
import type { RefValue_Serialize } from "@/bindings";
import {
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusDot } from "@/components/ui-kit";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { ClientRow } from "../queries";

/** The prospect as the user saw it when they opened the menu, and where the menu goes. */
export interface MenuOf {
  row: ClientRow;
  /** The « … » button. */
  anchor: DOMRect;
  /** What the focus goes back to. */
  opener: HTMLElement;
}

/** Inside a `DropdownMenu` that is there before the menu opens: Radix then knows a key opened it, and starts on an item. */
export function MoveMenu({
  of: { row, anchor, opener },
  statuses,
  onMove,
  onOpenRecord,
}: {
  of: MenuOf;
  /** The active ones, in the order of the columns. */
  statuses: readonly RefValue_Serialize[];
  onMove: (status: RefValue_Serialize) => void;
  onOpenRecord: () => void;
}) {
  const titleId = useId();
  const chosen = useRef(false);
  const choose = (run: () => void) => () => {
    chosen.current = true;
    run();
  };
  const conversions = statuses.filter((status) => status.semantic === "converted");
  const others = statuses.filter((status) => status.semantic !== "converted");
  const { left, top, width, height } = anchor;
  return (
    <>
      {/* One menu for the whole board: it is placed over the button of the card. */}
      <DropdownMenuTrigger asChild>
        <span aria-hidden="true" className="pointer-events-none fixed" style={{ left, top, width, height }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-64"
        aria-labelledby={titleId}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!chosen.current) opener.focus();
        }}
      >
        <DropdownMenuLabel id={titleId}>{t("clients.move.menu_title")}</DropdownMenuLabel>
        <DropdownMenuGroup aria-labelledby={titleId}>
          {others.map((status) => {
            const current = status.id === row.status.id;
            return (
              <DropdownMenuItem
                key={status.id}
                role="menuitemradio"
                aria-checked={current}
                disabled={current}
                onSelect={choose(() => onMove(status))}
              >
                <StatusDot color={status.color} />
                <span className={cn("wrap-anywhere flex-1", current && "opacity-50")}>{status.label}</span>
                {current && <CheckIcon className="opacity-50" aria-hidden="true" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
        {conversions.length > 0 && <DropdownMenuSeparator />}
        {conversions.map((status) => (
          <DropdownMenuItem key={status.id} onSelect={choose(() => onMove(status))}>
            <StatusDot color={status.color} />
            <span className="wrap-anywhere">{t("clients.move.menu_convert", { status: status.label })}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={choose(onOpenRecord)}>{t("clients.open_record")}</DropdownMenuItem>
      </DropdownMenuContent>
    </>
  );
}
