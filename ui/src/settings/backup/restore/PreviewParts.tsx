import { TriangleAlertIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type {
  RecordCount,
  RestoreWarning_Serialize as RestoreWarning,
  RestoreWarningItem_Serialize as RestoreWarningItem,
  RestoreWarningKind,
} from "@/bindings";
import { TEXT_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { catalogs, type PluralBase, t, tn } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { asLocalDate, asUtcInstant, formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Notice } from "../../Notice";

/** The order of the counted tables. One that is not here comes after them. */
const TABLES = ["client", "person", "company", "contact_point"];

/**
 * « 19 clients et prospects », one line per table that the catalog names (`settings.backup.restore.count.<table>`): the
 * others are technical, or newer than this screen. Empty tables are left out.
 */
export function countLines(counts: readonly RecordCount[]): string[] {
  const rank = (table: string) => (TABLES.includes(table) ? TABLES.indexOf(table) : TABLES.length);
  return counts
    .filter(({ table, count }) => count > 0 && Object.hasOwn(catalogs.fr, `settings.backup.restore.count.${table}.one`))
    .sort((a, b) => rank(a.table) - rank(b.table))
    .map(({ table, count }) =>
      tn(`settings.backup.restore.count.${table}` as PluralBase, count, { count: formatInteger(count) }),
    );
}

const WARNINGS = {
  invoices_after_backup: "invoices",
  calendar_items_after_backup: "calendar",
} as const satisfies Record<RestoreWarningKind, string>;

export const warningTitle = ({ kind, count }: RestoreWarning): string =>
  tn(`settings.backup.restore.warning.${WARNINGS[kind]}.title`, count, { count: formatInteger(count) });

const itemDate = (date: string) => formatDate(date.length === 10 ? asLocalDate(date) : asUtcInstant(date));

/** A longer list is folded to this many items. */
const SHOWN = 5;

/** What is lost or left behind: reference, date and name. « Afficher les … » opens the rest in place. */
export function LostItems({ kind, items }: { kind: RestoreWarningKind; items: readonly RestoreWarningItem[] }) {
  const [unfolded, setUnfolded] = useState(false);
  const firstNew = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (unfolded) firstNew.current?.focus();
  }, [unfolded]);
  if (items.length === 0) return null;
  const invoices = kind === "invoices_after_backup";
  return (
    <>
      <ul className="flex flex-col gap-1">
        {(unfolded ? items : items.slice(0, SHOWN)).map((item, index) => (
          <li
            // Two items may look the same, and the list never changes.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above.
            key={index}
            ref={index === SHOWN ? firstNew : undefined}
            tabIndex={index === SHOWN ? -1 : undefined}
            className={cn(
              "corps grid items-baseline grid-cols-[5.75rem_5rem_minmax(0,1fr)] gap-x-3 rounded-(--rayon-petit) @max-[24rem]:grid-cols-[minmax(0,1fr)_auto]",
              FOCUS_RING,
            )}
          >
            <span className={invoices ? "font-mono" : "corps-fort"}>{item.reference}</span>
            <span className="tabular-nums">{item.date && itemDate(item.date)}</span>
            <span className="truncate @max-[24rem]:col-span-2" title={item.label ?? undefined}>
              {item.label}
            </span>
          </li>
        ))}
      </ul>
      {items.length > SHOWN && !unfolded && (
        <button
          type="button"
          className={cn(TEXT_BUTTON, WRAPPING_BUTTON, "-ml-1 min-h-0 self-start py-0 text-left")}
          onClick={() => setUnfolded(true)}
        >
          {t(`settings.backup.restore.warning.${WARNINGS[kind]}.all`, { count: formatInteger(items.length) })}
        </button>
      )}
    </>
  );
}

/** What the restore takes away, or leaves behind in the calendar (#99, #108). */
export function WarningNotice({ warning }: { warning: RestoreWarning }) {
  return (
    <Notice
      tone="attention"
      icon={TriangleAlertIcon}
      title={warningTitle(warning)}
      body={t(`settings.backup.restore.warning.${WARNINGS[warning.kind]}.body`)}
      className="[&>div]:flex-1"
    >
      {warning.items.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          <LostItems kind={warning.kind} items={warning.items} />
        </div>
      )}
    </Notice>
  );
}

/** « Factures à saisir à nouveau », once the preview is gone. */
export function LostInvoices({ warnings }: { warnings: readonly RestoreWarning[] }) {
  const lost = warnings.filter(({ kind, items }) => kind === "invoices_after_backup" && items.length > 0);
  return lost.map((warning) => (
    <section key={warning.kind} className="flex flex-col gap-1">
      <h3 className="corps-fort">{t("settings.backup.restore.done.invoices")}</h3>
      <LostItems kind={warning.kind} items={warning.items} />
    </section>
  ));
}
