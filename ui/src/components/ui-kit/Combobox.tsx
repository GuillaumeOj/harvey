import { Check, ChevronDown, CircleAlert, LoaderCircle, type LucideIcon } from "lucide-react";
import { type ComponentProps, Fragment, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useLiveRegion } from "@/components/editor/live-region";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { t, tn } from "@/i18n";
import { ARCHIVED_PILL, ICON } from "@/lib/controlClasses";
import { assignRef, cn } from "@/lib/utils";
import { fold } from "./data-table/model";

/** A server search waits this long after the last keystroke (contacts-ux.md §6). */
export const COMBOBOX_SEARCH_MS = 200;
/** The number of results is announced once it has stayed the same this long. */
export const COMBOBOX_ANNOUNCE_MS = 500;

export interface ComboboxOption {
  value: string;
  label: string;
  /** A muted second text that tells homonyms apart. */
  detail?: string;
  icon?: LucideIcon;
  /** What a screen reader hears after the label, in place of the icon (« personne »). */
  kind?: string;
  /** A small pill after the label (« Archivé »), which also mutes the option. */
  pill?: string;
  /** The heading it is listed under. The options of a group follow each other. */
  group?: string;
}

export interface ComboboxSearchResult {
  options: readonly ComboboxOption[];
  /** There are more matches than those returned: a last line asks to refine the text. */
  more?: boolean;
}

type InputProps = Omit<ComponentProps<"input">, "value" | "defaultValue" | "onChange" | "type" | "role">;

/** The value is the typed text; the suggestions only help to type it. */
interface FreeTextProps {
  mode: "free";
  value: string;
  onValueChange: (text: string) => void;
  /** A suggestion was taken (after `onValueChange`). */
  onChoose?: (text: string) => void;
  suggestions: readonly string[];
}

/** The value is one option. Text that chooses nothing reverts to it when the field is left. */
type ChoiceProps = {
  mode: "choice";
  value: ComboboxOption | null;
  onChange: (option: ComboboxOption) => void;
  /** No match; default « Aucun résultat ». `null`: the list closes, and the caller says it under the field. */
  emptyText?: string | null;
  emptyHint?: string;
  /**
   * The text being typed, when the caller keeps it: it then stays once the field is left, and is searched again when
   * the list opens.
   */
  draft?: string;
  onDraftChange?: (text: string) => void;
} & (
  | { options: readonly ComboboxOption[]; search?: undefined }
  /** Searched by the caller (the server), `""` included. */
  | { search: (query: string) => Promise<ComboboxSearchResult>; options?: undefined }
);

export type ComboboxProps = InputProps & { wrapperClassName?: string } & (FreeTextProps | ChoiceProps);

interface Answer {
  query: string;
  options: readonly ComboboxOption[];
  more: boolean;
  failed: boolean;
}

/** The options under their headings, with their index in the whole list. */
function groupsOf(list: readonly ComboboxOption[]) {
  const groups: { name: string | undefined; items: { option: ComboboxOption; index: number }[] }[] = [];
  for (const [index, option] of list.entries()) {
    if (groups.length === 0 || groups.at(-1)?.name !== option.group) groups.push({ name: option.group, items: [] });
    groups.at(-1)?.items.push({ option, index });
  }
  return groups;
}

/** A row of the popup that is not an option: searching, nothing found, the failed search. */
const STATUS_ROW = "corps flex items-start gap-2 px-2 py-2";

/**
 * A text input with a list of propositions (ARIA combobox pattern, contacts-ux.md §6). It opens on click, typing or
 * `↓`, never on focus alone. The other props are those of the `<input>`, so it takes a `Field`'s wiring.
 */
export function Combobox(props: ComboboxProps) {
  const {
    mode,
    value,
    className,
    wrapperClassName,
    onKeyDown,
    onClick,
    onFocus,
    onBlur,
    disabled,
    readOnly,
    ref,
    // The mode's own props stay off the `<input>`.
    ...rest
  } = props;
  const {
    onValueChange,
    onChoose,
    suggestions,
    onChange,
    options,
    search,
    emptyText,
    emptyHint,
    draft: keptDraft,
    onDraftChange,
    ...inputProps
  } = rest as Partial<Omit<FreeTextProps, "mode" | "value">> &
    Partial<Omit<ChoiceProps, "mode" | "value">> &
    InputProps;

  const uid = useId();
  const listId = `${uid}-list`;
  const optionId = (index: number) => `${uid}-option-${index}`;
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  /** The text was typed since the list opened: it filters. Before that the whole list shows. */
  const [typed, setTyped] = useState(false);
  /** Choice mode: the text being typed, `null` when the field shows the value. */
  const [ownDraft, setOwnDraft] = useState<string | null>(null);
  /** The highlight the user moved, with the way they moved it; `null` leaves the default one. */
  const [moved, setMoved] = useState<{ index: number; byKeyboard: boolean } | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  // Inside a dialog the list is portalled into it: outside, the dialog's scroll lock would stop the wheel.
  const [container, setContainer] = useState<HTMLElement | null>(null);
  // The portalled list mounts one render after `open`.
  const [listbox, setListbox] = useState<HTMLDivElement | null>(null);

  const kept = keptDraft !== undefined;
  const draft = keptDraft ?? ownDraft;
  /** Back to the value; the caller's text stays. */
  const dropDraft = () => setOwnDraft(null);

  const chosen = mode === "choice" ? (value as ComboboxOption | null) : null;
  const text = mode === "free" ? (value as string) : (draft ?? chosen?.label ?? "");
  const query = typed || kept ? text : "";

  const needle = fold(query);
  const matches = (label: string) => needle === "" || fold(label).includes(needle);
  // Nothing is filtered while the list is closed.
  const list: readonly ComboboxOption[] = !open
    ? []
    : mode === "free"
      ? (suggestions ?? []).filter(matches).map((label) => ({ value: label, label }))
      : options
        ? options.filter((option) => matches(option.label))
        : answer?.query === query && !answer.failed
          ? answer.options
          : [];
  const loading = search !== undefined && answer?.query !== query;
  const failed = !loading && search !== undefined && answer?.failed === true;
  const locked = disabled === true || readOnly === true;
  const status = loading ? "loading" : failed ? "error" : list.length === 0 ? "empty" : "list";
  // Free text that matches nothing has no list to show, nor has a choice whose caller says it.
  const shown = open && !locked && (status !== "empty" || (mode === "choice" && emptyText !== null));

  let highlight = -1;
  if (shown && list.length > 0) {
    if (moved) highlight = Math.min(moved.index, list.length - 1);
    else if (mode === "choice") {
      const current = query === "" ? list.findIndex((option) => option.value === chosen?.value) : -1;
      highlight = Math.max(current, 0);
    }
  }

  // ---- Server search ------------------------------------------------------------------------------------------

  const searchRef = useRef(search);
  searchRef.current = search;
  const searching = open && search !== undefined;
  useEffect(() => {
    if (!searching) return;
    let stale = false;
    const settle = (next: Answer) => {
      if (stale) return;
      setAnswer(next);
      setMoved(null);
    };
    const handle = setTimeout(
      () => {
        searchRef.current?.(query).then(
          (result) => settle({ query, options: result.options, more: result.more ?? false, failed: false }),
          () => settle({ query, options: [], more: false, failed: true }),
        );
      },
      typed ? COMBOBOX_SEARCH_MS : 0,
    );
    return () => {
      stale = true;
      clearTimeout(handle);
    };
  }, [searching, query, typed]);

  // ---- Announcements ------------------------------------------------------------------------------------------

  // Its own region, inside the field: VoiceOver may not read one outside a modal dialog, such as the window's.
  const { ref: liveRegion, announce } = useLiveRegion<HTMLDivElement>();
  const message =
    !open || locked || status === "loading" || (status === "empty" && emptyText === null)
      ? ""
      : status === "error"
        ? t("combobox.error")
        : status === "empty"
          ? t("combobox.empty")
          : tn("combobox.count", list.length);
  useEffect(() => {
    if (message === "") return;
    const handle = setTimeout(() => announce(message), COMBOBOX_ANNOUNCE_MS);
    return () => clearTimeout(handle);
  }, [message, announce]);

  // ---- Actions ------------------------------------------------------------------------------------------------

  const openList = () => {
    // The DOM's `readOnly` too: a modal locks its fields that way while it submits.
    if (open || locked || inputRef.current?.readOnly) return;
    setContainer(anchorRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setTyped(false);
    setMoved(null);
    setAnswer(null);
  };
  /**
   * Asked for by `↓` or the chevron while no list shows. Free text that matched nothing left it open with nothing to
   * draw: the whole list shows again, as on any opening.
   */
  const reveal = () => {
    setTyped(false);
    openList();
  };
  const choose = (option: ComboboxOption) => {
    if (mode === "free") {
      onValueChange?.(option.value);
      onChoose?.(option.value);
    } else {
      dropDraft();
      onChange?.(option);
    }
    close();
  };
  const move = (step: 1 | -1) => {
    const index = Math.min(highlight + step, list.length - 1);
    if (index >= 0) setMoved({ index, byKeyboard: true });
  };

  const highlighted = highlight >= 0 ? list[highlight] : undefined;
  const activeId = highlighted ? optionId(highlight) : undefined;
  useEffect(() => {
    if (activeId && listbox) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId, listbox]);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const plain = !event.metaKey && !event.ctrlKey;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && plain && !event.shiftKey && !locked) {
      event.preventDefault();
      if (shown) move(event.key === "ArrowDown" ? 1 : -1);
      else reveal();
    } else if (event.key === "Enter" && plain) {
      if (!shown) dropDraft();
      else {
        event.preventDefault();
        if (highlighted) choose(highlighted);
        else if (mode === "free") close();
      }
    } else if (event.key === "Escape" && shown) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      // Free text takes the highlight only if the arrows reached it, a choice only if the text was typed; erased
      // text chooses nothing unless the arrows then did.
      const reached = moved?.byKeyboard === true;
      if (highlighted && (mode === "free" ? reached : typed && (query !== "" || reached))) choose(highlighted);
      else close();
    }
    onKeyDown?.(event);
  };

  const renderOption = (option: ComboboxOption, index: number) => {
    const active = index === highlight;
    const current = mode === "free" ? option.value === value : option.value === chosen?.value;
    const Icon = option.icon;
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: the input handles the keyboard (aria-activedescendant).
      // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the input.
      <div
        key={option.value}
        id={optionId(index)}
        role="option"
        aria-selected={active}
        onPointerMove={() => !active && setMoved({ index, byKeyboard: false })}
        onClick={() => choose(option)}
        className={cn(
          "corps flex h-9 cursor-pointer items-center gap-2 rounded-(--rayon-petit) px-2",
          active && "bg-accent text-accent-foreground",
        )}
      >
        {Icon && <Icon className={cn(ICON, !active && "text-muted-foreground")} aria-hidden="true" />}
        <span className={cn("truncate", option.pill && !active && "text-muted-foreground")}>{option.label}</span>
        {option.pill && <span className={ARCHIVED_PILL}>{option.pill}</span>}
        {option.kind && <span className="sr-only">, {option.kind}</span>}
        {option.detail && <span className={cn("truncate", !active && "text-muted-foreground")}>{option.detail}</span>}
        {current && <Check className={cn(ICON, "ml-auto", !active && "text-primary")} aria-hidden="true" />}
      </div>
    );
  };

  return (
    <Popover open={shown} onOpenChange={(next) => !next && close()}>
      <PopoverAnchor asChild>
        <div ref={anchorRef} className={cn("relative flex w-full min-w-0", wrapperClassName)}>
          <Input
            {...inputProps}
            ref={(node) => {
              inputRef.current = node;
              return assignRef(ref, node);
            }}
            role="combobox"
            aria-expanded={shown}
            aria-controls={shown ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            autoComplete="off"
            spellCheck={false}
            value={text}
            disabled={disabled}
            readOnly={readOnly}
            className={cn("pr-9 disabled:opacity-50", className)}
            onChange={(event) => {
              if (mode === "free") onValueChange?.(event.target.value);
              else if (kept) onDraftChange?.(event.target.value);
              else setOwnDraft(event.target.value);
              setTyped(true);
              setMoved(null);
              openList();
            }}
            onClick={(event) => {
              openList();
              onClick?.(event);
            }}
            onFocus={(event) => {
              // A choice is replaced by typing, not appended to.
              if (mode === "choice") event.target.select();
              onFocus?.(event);
            }}
            onBlur={(event) => {
              close();
              dropDraft();
              onBlur?.(event);
            }}
            onKeyDown={handleKeyDown}
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label={t("combobox.toggle")}
            disabled={locked}
            className="absolute top-0 right-0 bottom-0 flex w-9 items-center justify-center text-muted-foreground disabled:opacity-50"
            // The focus stays in the input.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              inputRef.current?.focus();
              if (shown) close();
              else reveal();
            }}
          >
            <ChevronDown className={ICON} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </PopoverAnchor>
      <PopoverContent
        role="presentation"
        container={container}
        sideOffset={4}
        className="w-(--radix-popover-trigger-width) p-1"
        onMouseDown={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onFocusOutside={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => {
          if (anchorRef.current?.contains(event.target as Node)) event.preventDefault();
        }}
        // The input's own handler closes the list; this only keeps a dialog underneath open.
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        {status === "loading" && (
          <p className={cn(STATUS_ROW, "text-muted-foreground")}>
            <LoaderCircle className={cn(ICON, "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
            {t("combobox.loading")}
          </p>
        )}
        {status === "error" && (
          <p className={STATUS_ROW}>
            <CircleAlert className={cn(ICON, "text-destructive")} aria-hidden="true" />
            {t("combobox.error")}
          </p>
        )}
        {status === "empty" && (
          <div className={cn(STATUS_ROW, "flex-col gap-1")}>
            <p>{emptyText ?? t("combobox.empty")}</p>
            {emptyHint && <p className="text-[0.75rem]/[1rem] text-muted-foreground">{emptyHint}</p>}
          </div>
        )}
        <div
          ref={setListbox}
          id={listId}
          role="listbox"
          aria-label={t("combobox.list")}
          className="max-h-72 overflow-y-auto"
        >
          {groupsOf(list).map(({ name, items }, at) => {
            const rows = items.map(({ option, index }) => renderOption(option, index));
            if (name === undefined) return <Fragment key="ungrouped">{rows}</Fragment>;
            const headingId = `${uid}-group-${at}`;
            return (
              // biome-ignore lint/a11y/useSemanticElements: a group of options (ARIA listbox), not a form fieldset.
              <div key={name} role="group" aria-labelledby={headingId}>
                <p
                  id={headingId}
                  role="presentation"
                  className="legende px-2 pt-2 pb-1 text-muted-foreground uppercase"
                >
                  {name}
                </p>
                {rows}
              </div>
            );
          })}
        </div>
        {status === "list" && answer?.more && (
          <p className="mt-1 border-surface-separateur border-t px-2 py-2 text-[0.75rem]/[1rem] text-muted-foreground">
            {t("combobox.more")}
          </p>
        )}
      </PopoverContent>
      <div ref={liveRegion} role="status" aria-live="polite" className="sr-only" />
    </Popover>
  );
}
