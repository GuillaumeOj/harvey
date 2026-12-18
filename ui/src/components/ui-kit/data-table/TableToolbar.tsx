import { Search, X } from "lucide-react";
import { type ReactNode, type RefObject, useId, useState } from "react";
import { Keycap } from "@/app/shell/Keycap";
import { chordOf } from "@/app/shortcuts";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

export interface TableToolbarProps {
  searchRef: RefObject<HTMLInputElement | null>;
  search: string;
  placeholder: string;
  onSearch: (text: string) => void;
  /** `↓` in the field. */
  onLeaveDown: () => void;
  /** `Échap` in an empty field. */
  onLeaveEscape: () => void;
  /** The « Filtrer » button and its popover, when there are filters. */
  filter?: ReactNode;
  /** The archived switch, when the page gives `isArchived`. */
  archived?: { checked: boolean; onChange: (checked: boolean) => void } | undefined;
  count: string;
  /**
   * Loading and error: everything is dimmed and inert (`aria-disabled`), never `disabled`, so a focused control keeps
   * focus. The search field the user is typing in stays editable (a server reload must not eat keystrokes).
   */
  disabled: boolean;
}

/** Search field · Filtrer · Afficher les archivés · result count (kit-ux.md §1.1). */
export function TableToolbar({
  searchRef,
  search,
  placeholder,
  onSearch,
  onLeaveDown,
  onLeaveEscape,
  filter,
  archived,
  count,
  disabled,
}: TableToolbarProps) {
  const switchId = useId();
  const [focused, setFocused] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        className={cn(
          "flex h-(--coque-controle) w-(--kit-recherche-largeur) min-w-64 max-w-96 items-center gap-2 rounded-(--rayon-petit) border border-input bg-card pr-1.5 pl-2.5 focus-within:outline-2 focus-within:outline-ring focus-within:outline-solid",
          disabled && !focused && "opacity-50",
        )}
      >
        <Search className={cn(ICON, "text-muted-foreground")} aria-hidden="true" />
        <input
          ref={searchRef}
          type="text"
          value={search}
          aria-label={t("table.search.label")}
          aria-disabled={(disabled && !focused) || undefined}
          readOnly={disabled && !focused}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          className="corps min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => onSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              onLeaveDown();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (search !== "") onSearch("");
              else onLeaveEscape();
            }
          }}
        />
        {search !== "" ? (
          <button
            type="button"
            aria-label={t("table.search.clear")}
            className={cn(
              "inline-flex size-5 shrink-0 items-center justify-center rounded-(--rayon-petit) text-muted-foreground hover:bg-surface-separateur hover:text-foreground",
              FOCUS_RING,
            )}
            onClick={() => {
              onSearch("");
              searchRef.current?.focus();
            }}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        ) : (
          !focused && (
            <span aria-hidden="true" className="flex">
              <Keycap className="font-medium text-xs">{chordOf("filter")}</Keycap>
            </span>
          )
        )}
      </div>
      {filter}
      {archived && (
        <div className={cn("flex items-center gap-2", disabled && "opacity-50")}>
          <Switch
            id={switchId}
            checked={archived.checked}
            aria-disabled={disabled || undefined}
            onCheckedChange={(checked) => !disabled && archived.onChange(checked)}
          />
          <Label htmlFor={switchId} className="corps font-normal">
            {t("table.archived.show")}
          </Label>
        </div>
      )}
      <span className="corps ml-auto text-muted-foreground tabular-nums">{count}</span>
    </div>
  );
}
