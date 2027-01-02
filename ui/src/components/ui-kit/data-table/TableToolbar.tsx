import { Search, X } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { Keycap } from "@/app/shell/Keycap";
import { chordOf } from "@/app/shortcuts";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { ICON, SMALL_ICON_BUTTON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

interface TableToolbarProps {
  searchRef: RefObject<HTMLInputElement | null>;
  /** The committed search; the field keeps its own draft and commits it after `debounceMs` (at once when cleared). */
  search: string;
  debounceMs: number;
  placeholder: string;
  onSearch: (text: string) => void;
  /** `↓` in the field, or `Échap` in an empty one. */
  onLeave: () => void;
  /** The filters that are segmented controls, after the search field. */
  segmented?: ReactNode;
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

/** The longest search the server accepts. */
export const SEARCH_MAX_LENGTH = 200;

/** Search field · Filtrer · Afficher les archivés · result count (kit-ux.md §1.1). */
export function TableToolbar({
  searchRef,
  search,
  debounceMs,
  placeholder,
  onSearch,
  onLeave,
  segmented,
  filter,
  archived,
  count,
  disabled,
}: TableToolbarProps) {
  const switchId = useId();
  const [focused, setFocused] = useState(false);
  const inert = disabled && !focused;

  // The draft lives here, so typing re-renders the toolbar only, not the grid.
  const [text, setText] = useState(search);
  const sent = useRef(search);
  const latestOnSearch = useRef(onSearch);
  latestOnSearch.current = onSearch;
  const commit = (value: string) => {
    sent.current = value;
    latestOnSearch.current(value);
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;
  // A search set from outside (« Effacer la recherche » in the body) replaces the draft.
  useEffect(() => {
    if (search === sent.current) return;
    sent.current = search;
    setText(search);
  }, [search]);
  useEffect(() => {
    if (text === sent.current) return;
    const handle = setTimeout(() => commitRef.current(text), debounceMs);
    return () => clearTimeout(handle);
  }, [text, debounceMs]);
  const change = (value: string) => {
    setText(value);
    if (value === "") commit("");
  };

  return (
    <div className="@container flex flex-wrap items-center gap-2">
      <div
        className={cn(
          // Narrower beside a segmented control, so that the count stays on the line.
          segmented ? "w-[19.25rem]" : "w-[26rem] @max-[55rem]:w-[24.5rem]",
          "flex h-(--coque-controle) min-w-64 max-w-full @max-[40rem]:w-full items-center gap-2 rounded-(--rayon-petit) border border-input bg-card pr-1.5 pl-2.5 focus-within:outline-2 focus-within:outline-ring focus-within:outline-solid",
          inert && "opacity-50",
        )}
      >
        <Search className={cn(ICON, "text-muted-foreground")} aria-hidden="true" />
        <input
          ref={searchRef}
          type="text"
          maxLength={SEARCH_MAX_LENGTH}
          value={text}
          aria-label={t("table.search.label")}
          aria-disabled={inert || undefined}
          readOnly={inert}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          className="corps min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              onLeave();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (text !== "") change("");
              else onLeave();
            }
          }}
        />
        {text !== "" ? (
          <button
            type="button"
            aria-label={t("table.search.clear")}
            className={cn(SMALL_ICON_BUTTON, "rounded-(--rayon-petit)")}
            onClick={() => {
              change("");
              searchRef.current?.focus();
            }}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        ) : (
          !focused && (
            <span aria-hidden="true" className="flex">
              <Keycap>{chordOf("filter")}</Keycap>
            </span>
          )
        )}
      </div>
      {segmented}
      {filter}
      {archived && (
        <div className={cn("flex items-center gap-2", disabled && "opacity-50")}>
          <Switch
            id={switchId}
            checked={archived.checked}
            aria-disabled={disabled || undefined}
            onCheckedChange={(checked) => !disabled && archived.onChange(checked)}
          />
          <Label htmlFor={switchId} className="corps">
            {t("table.archived.show")}
          </Label>
        </div>
      )}
      <span className="corps ml-auto text-muted-foreground tabular-nums">{count}</span>
    </div>
  );
}
