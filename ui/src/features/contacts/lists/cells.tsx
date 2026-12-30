/** The cells both contact lists draw (contacts-ux.md §1.2). */
import { t } from "@/i18n";

/** A missing value: a muted dash for the eye, « Non renseigné » for a screen reader. */
export function Value({ text }: { text: string | null }) {
  if (text) return text;
  return (
    <>
      <span aria-hidden="true" className="text-muted-foreground">
        —
      </span>
      <span className="sr-only">{t("contacts.empty_value")}</span>
    </>
  );
}

/** « Benali Conseil, +2 »: the first name truncates, « , +2 » never does. */
export function Names({ names }: { names: readonly string[] }) {
  const [first, ...others] = names;
  if (first === undefined) return <Value text={null} />;
  if (others.length === 0) return first;
  // The catalog sentence, cut after the name so that only the name can shrink.
  const more = t("contacts.cell.more", { name: "", count: others.length });
  return (
    <span className="flex min-w-0">
      <span className="truncate">{first}</span>
      <span className="shrink-0">{more}</span>
    </span>
  );
}

/** What the cell stands for when it shows a summary: every name, one per line. */
export const allNames = (names: readonly string[]): readonly string[] | null => (names.length > 1 ? names : null);
