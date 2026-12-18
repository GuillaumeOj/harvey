import type { RefColor } from "@/bindings";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { LIST_PALETTE } from "./listPalette";

export interface StatusBadgeProps {
  color: RefColor;
  label: string;
  /** A deactivated list value: dashed border, muted fill, « désactivé » (read aloud in the table size). */
  inactive?: boolean;
  size?: "table" | "detail";
}

/** The pill of a reference-list value (kit-ux.md §7). The text is always there: colour is never the only carrier. */
export function StatusBadge({ color, label, inactive = false, size = "table" }: StatusBadgeProps) {
  const detail = size === "detail";
  return (
    <span
      data-slot="status-badge"
      className={cn(
        "inline-flex max-w-56 items-center rounded-full border font-medium",
        detail ? "h-(--kit-pastille-hauteur-detail) gap-1 px-3 text-sm" : "h-(--kit-pastille-hauteur) px-2 text-xs",
        LIST_PALETTE[color].badge,
        inactive && "border-dashed bg-muted",
      )}
    >
      <span className="truncate">{label}</span>
      {inactive &&
        (detail ? (
          <span className="shrink-0 font-normal text-muted-foreground italic">· {t("form.inactive")}</span>
        ) : (
          <span className="sr-only">, {t("form.inactive")}</span>
        ))}
    </span>
  );
}
