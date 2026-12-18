# API contract: shared UI kit (#41)

Names and shapes the tasks agree on. Props may gain optional members during implementation; renaming or removing
anything here goes through `lead`.

## Backend: `ui.table_sorts` (task 4, `back`)

In `crates/harvey-core/src/settings/registry.rs`, `ui` section:

```rust
/// Sort direction of a list column.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SortDirection { Asc, Desc }

/// The persisted sort of one list view.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct TableSort { pub column: String, pub direction: SortDirection }

/// Sort of each list view, by view id (device-local, FR-142).
UI_TABLE_SORTS / ui_table_sorts: BTreeMap<String, TableSort> = "ui.table_sorts" {
    scope: Device, default: BTreeMap::new(), validate: validate_table_sorts,
},
```

`validate_table_sorts`: every key and `column` match `^[a-z0-9_.-]{1,64}$`, at most 200 entries; else
`Validation { field: "ui.table_sorts", key: "settings.invalid_value" }` (reuse an existing key if one fits). TypeScript
then sees `"ui.table_sorts"?: Partial<Record<string, TableSort>>` (or `{ [key in string]: TableSort }`) in
`SettingsValues`, `TableSort` and `SortDirection` exported from `bindings.ts`. Tests: default, round-trip,
rejection of each invalid case, Device scope emits `entity_changed` like `ui.sidebar_collapsed`.

## Frontend modules

```
ui/src/lib/parse.ts                      pure parsers (decision 10)
ui/src/components/ui/…                   vendored shadcn primitives (input, label, select, checkbox, switch,
                                         radio-group, popover, alert-dialog, toast, skeleton, badge)
ui/src/components/ui-kit/
  data-table/  DataTable.tsx, useDataTableModel.ts, useTableSort.ts, filters.tsx, BulkActionBar.tsx, types.ts
  quick-create/ QuickCreateModal.tsx, host.tsx (registerQuickCreateModal, openQuickCreate, QuickCreateHost)
  toast/       store.ts (toast, toastUndo), Toaster.tsx
  ConfirmDialog.tsx, EmptyState.tsx, StatusBadge.tsx, listPalette.ts
  form/        Form.tsx, Field.tsx, TextField, SelectField, RefValuePicker, DateField, TimeField, MoneyField,
               DurationField, ToggleField, RadioGroupField, RichTextSlot, mapAppErrorToForm.ts
  index.ts     public exports (pages import from "@/components/ui-kit" only)
```

## Parsers (`ui/src/lib/parse.ts`)

```ts
export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: MessageKey };
export function parseMoney(input: string, opts?: { allowNegative?: boolean }): ParseResult<number>; // cents
export function parseDuration(input: string): ParseResult<number>;   // seconds, multiple of 60
export function parseLocalDate(input: string): ParseResult<LocalDate>; // from jj/mm/aaaa
export function parseTime(input: string): ParseResult<string>;       // "HH:MM"
```

Editing formats (what the field shows while focused, re-parsable): money `1 234,56` (no `€`), duration as
`formatDuration`, date `jj/mm/aaaa`, time `HH:MM`. Empty input → `ok` with `null` for optional fields (handled in the
field, not the parser: parsers reject `""`).

## DataTable

```ts
export interface ColumnDef<T> {
  id: string;                         // stable, [a-z0-9_.-]; used for sort persistence
  header: MessageKey;
  cell: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number | null; // makes it sortable (client mode); strings compared with Intl.Collator("fr")
  sortable?: boolean;                 // server mode: sortable without sortValue
  searchValue?: (row: T) => string;   // included in client quick search
  width?: string;                     // CSS grid track, e.g. "minmax(12rem, 2fr)"; default "minmax(8rem, 1fr)"
  align?: "start" | "end";            // "end" for amounts
}

export type FilterDef<T> =
  | { id: string; label: MessageKey; kind: "select" | "multi_select";
      options: { value: string; label: string; color?: RefColor }[]; match?: (row: T, values: string[]) => boolean }
  | { id: string; label: MessageKey; kind: "date_range"; match?: (row: T, from: LocalDate | null, to: LocalDate | null) => boolean }
  | { id: string; label: MessageKey; kind: "boolean"; match?: (row: T, value: boolean) => boolean };
// `match` is required in client mode (checked at runtime in dev).

export type FilterValue = string[] | { from: LocalDate | null; to: LocalDate | null } | boolean;
export interface TableQuery {
  sort: { column: string; direction: "asc" | "desc" } | null;
  filters: Record<string, FilterValue>;
  search: string;
  showArchived: boolean;
}

export interface DataTableProps<T> {
  rows: readonly T[];
  getRowId: (row: T) => string;
  columns: readonly ColumnDef<T>[];
  filters?: readonly FilterDef<T>[];
  mode?: "client" | "server";
  query?: TableQuery; onQueryChange?: (q: TableQuery) => void;   // controlled (required in server mode)
  defaultSort?: TableQuery["sort"];
  viewId?: string;                                              // persists sort in ui.table_sorts
  isArchived?: (row: T) => boolean;                             // enables the « Afficher les archivés » toggle
  onOpenRow?: (row: T) => void;                                 // ↩ and double-click / click per ux
  selectable?: boolean;
  selection?: ReadonlySet<string>; onSelectionChange?: (ids: ReadonlySet<string>) => void;
  bulkActions?: (selectedIds: ReadonlySet<string>) => ReactNode;
  status?: "loading" | "error" | "ready";
  onRetry?: () => void;
  empty?: ReactNode;                                            // no data at all (an <EmptyState/>)
  label: MessageKey;                                            // accessible name of the grid
  searchPlaceholder?: MessageKey;
}
export function DataTable<T>(props: DataTableProps<T>): JSX.Element;
export function useTableSort(viewId: string | undefined, fallback: TableQuery["sort"]):
  [TableQuery["sort"], (s: TableQuery["sort"]) => void];
```

## Quick create

```ts
export interface QuickCreateModalProps<V extends FieldValues> {
  title: MessageKey;
  form: UseFormReturn<V>;
  onSubmit: (values: V) => Promise<void>;   // throws → mapAppErrorToForm, else server-error banner
  onOpenChange: (open: boolean) => void;
  open: boolean;
  submitLabel?: MessageKey;                 // default « Créer »
  children: ReactNode;                      // the fields
}
export function registerQuickCreateModal(entry: {
  id: string; labelKey: MessageKey; icon?: LucideIcon;
  render: (close: () => void) => ReactNode;   // returns a <QuickCreateModal open …>
}): () => void;
export function openQuickCreate(id: string): void;
export function QuickCreateHost(): JSX.Element | null; // mounted once in AppShell
```

## Toasts

```ts
export const toast: {
  success(message: string): string; error(message: string): string; info(message: string): string;
  dismiss(id: string): void;
};
export function toastUndo(opts: { message: string; onUndo: () => void | Promise<void>; durationMs?: number }): string;
export function Toaster(): JSX.Element; // mounted once in AppShell
```

Messages are already-translated strings (`t(...)`), so a page can interpolate a record name.

## Dialog, empty state, badge

```ts
export function ConfirmDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void;
  title: string; consequences: ReactNode; confirmLabel: string;   // e.g. t("confirm.delete_forever")
  confirmText?: string;                                           // typed-confirmation variant
  onConfirm: () => void | Promise<void>;                          // busy while pending; error → stays open with message
}): JSX.Element;

export type EmptyIllustration =
  | "clients" | "prospects" | "personnes" | "societes" | "dossiers" | "temps" | "facturation" | "agenda" | "recherche";
export function EmptyState(props: {
  illustration?: EmptyIllustration; title: string; text?: string;
  action?: { label: string; onClick: () => void };
}): JSX.Element;

export function StatusBadge(props: { color: RefColor; label: string; inactive?: boolean; size?: "table" | "detail" }): JSX.Element;
```

## Form kit

```ts
export function Form<V extends FieldValues>(props: { form: UseFormReturn<V>; onSubmit: (v: V) => void | Promise<void>; children: ReactNode }): JSX.Element;
export function Field(props: { name: string; label: string; help?: string; required?: boolean; children: ReactNode }): JSX.Element; // label/help/error wiring, aria-describedby, aria-invalid
interface FieldBase { name: string; label: string; help?: string; required?: boolean; disabled?: boolean }
export function TextField(p: FieldBase & { maxLength?: number; autoFocus?: boolean }): JSX.Element;
export function SelectField(p: FieldBase & { options: { value: string; label: string }[] }): JSX.Element;
export function RefValuePicker(p: FieldBase & { values: readonly RefValue[]; preselectDefault?: boolean }): JSX.Element; // value = ref id
export function DateField(p: FieldBase): JSX.Element;      // LocalDate | null
export function TimeField(p: FieldBase): JSX.Element;      // "HH:MM" | null
export function MoneyField(p: FieldBase & { allowNegative?: boolean }): JSX.Element; // cents | null
export function DurationField(p: FieldBase): JSX.Element;  // seconds | null
export function ToggleField(p: FieldBase): JSX.Element;    // boolean
export function RadioGroupField(p: FieldBase & { options: { value: string; label: string }[] }): JSX.Element;
export function RichTextSlot(p: FieldBase & { render: (field: { value: unknown; onChange: (v: unknown) => void; id: string; "aria-describedby"?: string }) => ReactNode }): JSX.Element;
export function mapAppErrorToForm<V extends FieldValues>(err: unknown, form: UseFormReturn<V>): boolean;
```

Zod schemas for the wire values are exported too (`centsSchema`, `secondsSchema`, `localDateSchema`, `timeSchema`) so
page schemas compose them.

## Catalog keys (added by front, copy from `design/kit-ux.md`)

`table.*`, `filter.*`, `quick_create.*`, `toast.*`, `confirm.*`, `empty.<illustration>.{title,text,action}`,
`form.*` (parser errors, required, too long, « désactivé »), `validation.<AppError key>`.
