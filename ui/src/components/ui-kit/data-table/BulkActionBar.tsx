import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { t, tn } from "@/i18n";
import { GHOST_BUTTON } from "../buttons";

export interface BulkActionBarProps {
  selection: ReadonlySet<string>;
  actions?: ((selectedIds: ReadonlySet<string>) => ReactNode) | undefined;
  onClear: () => void;
}

/** Replaces the toolbar row while rows are selected (kit-ux.md §1.5): count, the page's actions, « Désélectionner ». */
export function BulkActionBar({ selection, actions, onClear }: BulkActionBarProps) {
  return (
    <section
      aria-label={t("table.bulk.label")}
      className="flex h-(--coque-controle) animate-[kit-fade-in_var(--duree)_ease-out] items-center gap-2"
    >
      <span className="corps-fort mr-2">{tn("table.selected", selection.size)}</span>
      {actions?.(selection)}
      <Button variant="ghost" size="sm" className={`ml-auto ${GHOST_BUTTON}`} onClick={onClear}>
        {t("table.selection.clear")}
      </Button>
    </section>
  );
}
