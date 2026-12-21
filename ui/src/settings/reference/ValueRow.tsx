// biome-ignore-all lint/a11y/useSemanticElements: an ARIA grid of divs, not a <table>: rows are flex boxes that a pick-up reorders visually (ux §7.1).
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid has one tab stop (roving tabIndex); cells hold the controls.
import { CheckIcon, EllipsisIcon, GripVerticalIcon, InfoIcon, LockIcon, StarIcon, Trash2Icon } from "lucide-react";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { useId, useState } from "react";
import type { RefColor, RefList, RefValue_Serialize as RefValue } from "@/bindings";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { ColorPicker, colorButtonName } from "./ColorPicker";
import { FieldError } from "./FieldError";
import { InlineField } from "./InlineField";
import {
  deactivateReason,
  defaultReason,
  deleteReason,
  isComputed,
  REF_LISTS,
  reasonText,
  semanticName,
} from "./model";
import { Hidden, Tip } from "./Tip";

export type Cell = "handle" | "color" | "label" | "semantic" | "code" | "default" | "active" | "delete" | "menu";

/**
 * The focusable cells of a row of `list`, in visual order (ux §7.1); compact folds the switch and the trash into `⋯`,
 * stacked puts the label (and the code) on the line under the controls.
 */
export function cellsOf(list: RefList, compact: boolean, stacked = false): Cell[] {
  const { semantics, code } = REF_LISTS[list];
  const cells: Cell[] = ["handle", "color", "label"];
  if (semantics.length > 0 && !compact) cells.push("semantic");
  if (code === "editable" || (code === "readonly" && !compact)) cells.push("code");
  cells.push("default");
  cells.push(...(compact ? (["menu"] as const) : (["active", "delete"] as const)));
  if (!stacked) return cells;
  const below: Cell[] = cells.filter((c) => c === "label" || c === "code");
  return [...cells.filter((c) => !below.includes(c)), ...below];
}

/** The fixed widths of the full layout, shared with the header row (ux §3.1). */
export const CELL_CLASS: Record<Cell, string> = {
  handle: "w-7 shrink-0",
  color: "w-8 shrink-0",
  label: "min-w-0 flex-1",
  semantic: "max-w-[9.5rem] shrink-0",
  code: "w-24 shrink-0",
  default: "w-8 shrink-0",
  active: "w-11 shrink-0",
  delete: "w-8 shrink-0",
  menu: "w-8 shrink-0",
};

const ICON_CELL = `inline-flex size-7 shrink-0 items-center justify-center rounded-(--rayon-petit) text-muted-foreground hover:bg-surface-separateur hover:text-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground ${FOCUS_RING}`;

export type Saved = "shown" | "fading";

export interface RowEditing {
  field: "label" | "code";
  draft: string;
  error: string | null;
  saving: boolean;
}

export interface RowActions {
  startEdit(value: RefValue, field: "label" | "code"): void;
  changeDraft(text: string): void;
  commitEdit(via: "enter" | "blur" | "tab-next" | "tab-previous"): void;
  cancelEdit(): void;
  pickColor(value: RefValue, color: RefColor): void;
  makeDefault(value: RefValue): void;
  setActive(value: RefValue, active: boolean): void;
  askDelete(value: RefValue): void;
  handleKeyDown(value: RefValue, event: KeyboardEvent<HTMLButtonElement>): void;
  handlePointerDown(value: RefValue, event: PointerEvent<HTMLButtonElement>): void;
  handleBlur(value: RefValue): void;
  /** `Échap` in the row: its error goes (ux §5.8). */
  dismissError(value: RefValue): void;
}

export interface ValueRowProps {
  value: RefValue;
  values: readonly RefValue[];
  list: RefList;
  index: number;
  compact: boolean;
  stacked?: boolean;
  maintenance: boolean;
  /** The cell holding the grid's tab stop in this row, if any. */
  tabStop: Cell | null;
  editing: RowEditing | null;
  saved: Saved | null;
  error: string | null;
  /** Busy: the control that started a write is inert until the answer (ux §4). */
  busy: boolean;
  picked: boolean;
  /** Pointer drag: the row follows the pointer by this offset. */
  lift: number | null;
  /** Visual position while a row is picked up (`order`); the DOM order stays, so focus is never lost. */
  order: number | undefined;
  actions: RowActions;
  /** The `code` help id (practice areas). */
  codeHelpId: string;
}

/** One value of a list: a `role="row"` of cells, each holding one control (ux §3, §4). */
export function ValueRow({
  value,
  values,
  list,
  index,
  compact,
  stacked = false,
  maintenance,
  tabStop,
  editing,
  saved,
  error,
  busy,
  picked,
  lift,
  order,
  actions,
  codeHelpId,
}: ValueRowProps) {
  const uid = useId();
  const def = REF_LISTS[list];
  const label = value.label;
  const muted = !value.active;
  const cellProps = (cell: Cell) => ({
    "data-row-id": value.id,
    "data-cell": cell,
    tabIndex: tabStop === cell ? 0 : -1,
  });

  const deleteWhy = reasonText(deleteReason(value, maintenance));
  const activeWhy = reasonText(deactivateReason(value, values, maintenance));
  const defaultWhy = reasonText(defaultReason(value, maintenance));
  const maintenanceWhy = maintenance ? t("ref.disabled.maintenance") : null;
  const inUse = value.in_use && deleteWhy === null;
  const ids = {
    /** The maintenance reason, one per row, shared by every control it disables. */
    maintenance: `${uid}-maintenance`,
    default: `${uid}-default`,
    active: `${uid}-active`,
    delete: `${uid}-delete`,
    semantic: `${uid}-semantic`,
  };

  const secondLine: ReactNode[] = [];
  if (compact && value.semantic) secondLine.push(<SemanticBadge key="badge" value={value} />);
  if (compact && def.code === "readonly") secondLine.push(<ReadonlyCode key="code" code={value.code} />);
  if (isComputed(list, value.semantic))
    secondLine.push(
      <span key="computed" className="inline-flex items-center gap-1">
        <InfoIcon className="size-3" strokeWidth={1.5} aria-hidden="true" />
        {t("ref.computed")}
      </span>,
    );
  if (muted) secondLine.push(<span key="inactive">{t("ref.inactive")}</span>);

  const editingLabel = editing?.field === "label";
  const editingCode = editing?.field === "code";
  const edit = editing && (
    <InlineField
      kind={editing.field}
      draft={editing.draft}
      error={editing.error}
      saving={editing.saving}
      onChange={actions.changeDraft}
      onCommit={actions.commitEdit}
      onCancel={actions.cancelEdit}
      helpId={codeHelpId}
    />
  );

  const codeCell = def.code === "editable" && (
    <div role="gridcell" className={cn(CELL_CLASS.code, compact && "w-auto")}>
      {editingCode ? (
        edit
      ) : (
        <button
          type="button"
          {...cellProps("code")}
          aria-label={value.code ? `${t("ref.code.edit")} ${value.code}` : undefined}
          aria-disabled={maintenance || undefined}
          aria-describedby={[codeHelpId, maintenance ? ids.maintenance : null].filter(Boolean).join(" ")}
          onClick={() => !maintenance && actions.startEdit(value, "code")}
          className={cn(
            "max-w-full truncate rounded-(--rayon-petit) px-1 text-left hover:bg-surface-separateur aria-disabled:cursor-not-allowed aria-disabled:hover:bg-transparent",
            value.code ? "font-mono text-[0.8125rem] text-foreground" : "corps text-muted-foreground",
            muted && "text-muted-foreground",
            FOCUS_RING,
          )}
        >
          {value.code ?? t("ref.code.empty")}
        </button>
      )}
    </div>
  );

  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      aria-roledescription={picked ? t("ref.reorder.roledescription") : undefined}
      data-value-row={value.id}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !editing) actions.dismissError(value);
      }}
      style={{
        order,
        transform: lift === null ? undefined : `translateY(${lift}px)`,
      }}
      className={cn(
        "relative flex flex-col border-b border-border bg-card last:border-b-0",
        lift !== null && "z-10 scale-[1.02] rounded-(--rayon-moyen) border shadow-flottant motion-reduce:scale-100",
        picked &&
          lift === null &&
          "z-10 rounded-(--rayon-moyen) border border-border bg-card shadow-flottant last:border-b",
      )}
    >
      <div
        className={cn(
          "group flex min-h-12 items-start gap-1 px-2 py-2.5 hover:bg-surface-survol/50",
          stacked && "flex-wrap",
        )}
      >
        <div role="gridcell" className={CELL_CLASS.handle}>
          <button
            type="button"
            {...cellProps("handle")}
            aria-label={t("ref.handle.label", { label })}
            aria-pressed={picked}
            aria-disabled={maintenance || undefined}
            aria-describedby={maintenance ? ids.maintenance : undefined}
            onKeyDown={(event) => actions.handleKeyDown(value, event)}
            onPointerDown={(event) => actions.handlePointerDown(value, event)}
            onBlur={() => actions.handleBlur(value)}
            className={cn(
              ICON_CELL,
              "-my-0.5 touch-none group-hover:text-foreground",
              maintenance ? "" : "cursor-grab active:cursor-grabbing",
              picked && "bg-surface-bordure text-foreground",
            )}
          >
            <GripVerticalIcon className="size-[1rem]" strokeWidth={1.5} aria-hidden="true" />
          </button>
          <Hidden id={ids.maintenance} text={maintenanceWhy} />
        </div>

        <div role="gridcell" className={CELL_CLASS.color}>
          <ColorPicker
            value={value.color}
            muted={muted}
            groupLabel={t("ref.color.group", { label })}
            onPick={(color) => actions.pickColor(value, color)}
            trigger={{
              ...cellProps("color"),
              "aria-label": colorButtonName(label, value.color),
              "aria-disabled": maintenance || busy || undefined,
              "aria-describedby": maintenance ? ids.maintenance : undefined,
              className: "-my-0.5",
            }}
          />
        </div>

        <div role="gridcell" className={cn(CELL_CLASS.label, "flex flex-col", stacked && "order-last basis-full pt-1")}>
          {editingLabel ? (
            edit
          ) : (
            <Tip text={label.length > 48 && !compact ? label : null}>
              <button
                type="button"
                {...cellProps("label")}
                aria-disabled={maintenance || undefined}
                aria-describedby={
                  [value.semantic && compact ? ids.semantic : null, maintenance ? ids.maintenance : null]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                onClick={() => !maintenance && actions.startEdit(value, "label")}
                className={cn(
                  "corps max-w-full self-start rounded-(--rayon-petit) px-1 text-left hover:bg-surface-separateur aria-disabled:cursor-not-allowed aria-disabled:hover:bg-transparent",
                  compact ? "break-words" : "line-clamp-2 break-words",
                  muted ? "text-muted-foreground" : "text-foreground",
                  FOCUS_RING,
                )}
              >
                {label}
              </button>
            </Tip>
          )}
          {value.semantic && compact && (
            <Hidden id={ids.semantic} text={t("ref.semantic.locked", { meaning: semanticName(value.semantic) })} />
          )}
          {!editing && (saved || secondLine.length > 0) && (
            <div className="etiquette mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-muted-foreground">
              {secondLine}
              {saved && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "ml-auto inline-flex items-center gap-1 transition-opacity duration-150 motion-reduce:transition-none",
                    saved === "fading" && "opacity-0",
                  )}
                >
                  <CheckIcon className="size-[0.875rem] text-statut-succes" strokeWidth={1.5} />
                  {t("settings.saved")}
                </span>
              )}
            </div>
          )}
        </div>

        {def.semantics.length > 0 && !compact && value.semantic && (
          <div role="gridcell" className={CELL_CLASS.semantic}>
            <Tip text={t("ref.semantic.badge_tip", { meaning: semanticName(value.semantic) })}>
              <span
                {...cellProps("semantic")}
                className={cn("inline-flex rounded-full", FOCUS_RING)}
                aria-describedby={ids.semantic}
              >
                <span className="sr-only">{t("ref.semantic.locked", { meaning: semanticName(value.semantic) })}</span>
                <span aria-hidden="true">
                  <SemanticBadge value={value} />
                </span>
              </span>
            </Tip>
            <Hidden id={ids.semantic} text={t("ref.semantic.badge_tip", { meaning: semanticName(value.semantic) })} />
          </div>
        )}

        {!compact && codeCell}
        {def.code === "readonly" && !compact && (
          <div role="gridcell" className={CELL_CLASS.code}>
            <Tip text={t("ref.code.readonly_tip")}>
              <span
                {...cellProps("code")}
                aria-describedby={ids.semantic}
                className={cn("inline-flex rounded-(--rayon-petit) px-1", FOCUS_RING)}
              >
                <ReadonlyCode code={value.code} />
              </span>
            </Tip>
            <Hidden id={ids.semantic} text={t("ref.code.readonly_tip")} />
          </div>
        )}

        <div role="gridcell" className={cn(CELL_CLASS.default, stacked && "ml-auto")}>
          <Tip text={defaultWhy}>
            <button
              type="button"
              {...cellProps("default")}
              aria-label={t("ref.default.make", { label })}
              aria-pressed={value.is_default}
              aria-disabled={defaultWhy !== null || busy || undefined}
              aria-describedby={defaultWhy ? ids.default : undefined}
              onClick={() => defaultWhy === null && !busy && actions.makeDefault(value)}
              className={cn(ICON_CELL, "-my-0.5", value.is_default && "aria-disabled:opacity-100")}
            >
              <StarIcon
                className={cn("size-[1rem]", value.is_default && "fill-primary text-primary")}
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </button>
          </Tip>
          <Hidden id={ids.default} text={defaultWhy} />
        </div>

        {compact ? (
          <div role="gridcell" className={CELL_CLASS.menu}>
            <RowMenu
              value={value}
              cellProps={cellProps("menu")}
              activeWhy={activeWhy}
              deleteWhy={deleteWhy}
              inUse={inUse}
              busy={busy}
              maintenanceId={maintenance ? ids.maintenance : null}
              actions={actions}
            />
          </div>
        ) : (
          <>
            <div role="gridcell" className={cn(CELL_CLASS.active, "flex justify-center pt-1")}>
              <Tip text={activeWhy}>
                <Switch
                  {...cellProps("active")}
                  checked={value.active}
                  aria-label={t("ref.active.aria", { label })}
                  aria-disabled={activeWhy !== null || busy || undefined}
                  aria-describedby={activeWhy ? ids.active : undefined}
                  onCheckedChange={(next) => activeWhy === null && !busy && actions.setActive(value, next)}
                  className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                />
              </Tip>
              <Hidden id={ids.active} text={activeWhy} />
            </div>
            <div role="gridcell" className={CELL_CLASS.delete}>
              {inUse ? (
                <InUseButton value={value} cellProps={cellProps("delete")} activeWhy={activeWhy} actions={actions} />
              ) : (
                <>
                  <Tip text={deleteWhy}>
                    <button
                      type="button"
                      {...cellProps("delete")}
                      aria-label={t("ref.delete.button", { label })}
                      aria-disabled={deleteWhy !== null || undefined}
                      aria-describedby={deleteWhy ? ids.delete : undefined}
                      onClick={() => deleteWhy === null && actions.askDelete(value)}
                      className={cn(ICON_CELL, "-my-0.5")}
                    >
                      <Trash2Icon className="size-[1rem]" strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </Tip>
                  <Hidden id={ids.delete} text={deleteWhy} />
                </>
              )}
            </div>
          </>
        )}
      </div>
      {compact && codeCell && <div className={cn("flex px-2 pb-2", !stacked && "pl-[4.5rem]")}>{codeCell}</div>}
      {error && <FieldError message={error} band />}
    </div>
  );
}

function SemanticBadge({ value }: { value: RefValue }) {
  if (!value.semantic) return null;
  return (
    <span
      className={cn(
        "etiquette inline-flex max-w-[9.5rem] items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-muted-foreground",
      )}
    >
      <LockIcon className="size-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span className="truncate">{semanticName(value.semantic)}</span>
    </span>
  );
}

function ReadonlyCode({ code }: { code: string | null }) {
  return <span className="font-mono text-[0.8125rem] text-muted-foreground">{code ?? t("ref.code.empty")}</span>;
}

type CellProps = { "data-row-id": string; "data-cell": Cell; tabIndex: number };

/** In use (ux §4.5): the trash becomes « Valeur utilisée », whose popover explains and offers « Désactiver ». */
function InUseButton({
  value,
  cellProps,
  activeWhy,
  actions,
}: {
  value: RefValue;
  cellProps: CellProps;
  activeWhy: string | null;
  actions: RowActions;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" {...cellProps} aria-label={t("ref.in_use.button")} className={cn(ICON_CELL, "-my-0.5")}>
          <InfoIcon className="size-[1rem]" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-60 flex-col gap-3 p-3">
        <p className="corps text-foreground">{t("ref.in_use.text")}</p>
        {activeWhy === null && (
          <button
            type="button"
            onClick={() => actions.setActive(value, !value.active)}
            className={cn(SECONDARY_BUTTON, "inline-flex items-center justify-center self-end border corps-fort")}
          >
            {t(value.active ? "ref.menu.deactivate" : "ref.menu.reactivate")}
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The compact `⋯` menu (ux §3.2): activation, then delete; a disabled item stays focusable and shows its reason. */
function RowMenu({
  value,
  cellProps,
  activeWhy,
  deleteWhy,
  inUse,
  busy,
  maintenanceId,
  actions,
}: {
  value: RefValue;
  cellProps: CellProps;
  activeWhy: string | null;
  deleteWhy: string | null;
  inUse: boolean;
  busy: boolean;
  /** The row's maintenance reason while maintenance is on: the menu then does not open. */
  maintenanceId: string | null;
  actions: RowActions;
}) {
  const maintenance = maintenanceId !== null;
  const uid = useId();
  const [open, setOpen] = useState(false);
  const item = (reason: string | null) =>
    cn("flex-col items-start gap-0.5 py-1.5", reason && "text-muted-foreground focus:bg-surface-separateur");
  return (
    <DropdownMenu open={open} onOpenChange={(next) => setOpen(next && !maintenance)}>
      <DropdownMenuTrigger asChild disabled={false}>
        <button
          type="button"
          {...cellProps}
          aria-label={t("ref.menu.label", { label: value.label })}
          aria-disabled={maintenance || undefined}
          aria-describedby={maintenanceId ?? undefined}
          onKeyDown={(event) => {
            // `↓` is the grid's next row (ux §7.1), not Radix's « open the menu »; `↩` / `Espace` open it.
            if (event.key === "ArrowDown") event.preventDefault();
          }}
          className={cn(ICON_CELL, "-my-0.5")}
        >
          <EllipsisIcon className="size-[1rem]" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem
          aria-disabled={activeWhy !== null || busy || undefined}
          aria-describedby={activeWhy ? `${uid}-a` : undefined}
          onSelect={(event) => {
            if (activeWhy !== null || busy) return event.preventDefault();
            actions.setActive(value, !value.active);
          }}
          className={item(activeWhy)}
        >
          <span>{t(value.active ? "ref.menu.deactivate" : "ref.menu.reactivate")}</span>
          {activeWhy && (
            <span id={`${uid}-a`} className="etiquette text-muted-foreground">
              {activeWhy}
            </span>
          )}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {inUse ? (
          <p className="etiquette px-2 py-1.5 text-muted-foreground">{t("ref.in_use.menu_note")}</p>
        ) : (
          <DropdownMenuItem
            aria-disabled={deleteWhy !== null || undefined}
            aria-describedby={deleteWhy ? `${uid}-d` : undefined}
            onSelect={(event) => {
              if (deleteWhy !== null) return event.preventDefault();
              actions.askDelete(value);
            }}
            className={cn(item(deleteWhy), !deleteWhy && "text-destructive")}
          >
            <span>{t("ref.menu.delete")}</span>
            {deleteWhy && (
              <span id={`${uid}-d`} className="etiquette text-muted-foreground">
                {deleteWhy}
              </span>
            )}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
