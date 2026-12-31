/** The small pills of the rows and headers of a record. */
import type { ReactNode } from "react";
import { t } from "@/i18n";

export function PrimaryPill({ children }: { children: ReactNode }) {
  return (
    <span className="etiquette inline-flex h-5 items-center rounded-full bg-marque-accent-teinte px-2 text-foreground">
      {children}
    </span>
  );
}

export function ArchivedPill({ feminine = true }: { feminine?: boolean }) {
  return (
    <span className="etiquette inline-flex h-5 items-center rounded-full border border-surface-bordure-controle px-2 text-muted-foreground">
      {t(feminine ? "table.archived.badge.feminine" : "table.archived.badge")}
    </span>
  );
}
