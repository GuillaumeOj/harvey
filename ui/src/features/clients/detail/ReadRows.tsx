/** The rows of a card that is only read (clients-ux.md §8.2, §8.3): plain text, unlike the fields above it. */
import type { ReactNode } from "react";
import { t } from "@/i18n";

export function ReadRows({ children }: { children: ReactNode }) {
  return <dl className="corps flex flex-col">{children}</dl>;
}

export function ReadRow({ label, value, aside }: { label: string; value: string | null; aside?: ReactNode }) {
  return (
    <div className="grid min-h-[1.875rem] gap-x-4 py-1 @lg:grid-cols-[10.5rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-start justify-between gap-x-3">
        {value ? (
          <span className="min-w-0 wrap-anywhere text-foreground">{value}</span>
        ) : (
          <span className="text-muted-foreground">{t("contacts.empty_value")}</span>
        )}
        {aside}
      </dd>
    </div>
  );
}
