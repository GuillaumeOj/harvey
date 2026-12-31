import { CircleAlert } from "lucide-react";
import { useId } from "react";
import { t } from "@/i18n";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/** The most points a record may have, a company's head office included (#54). */
const MAX_POINTS = 50;

/** What a button that adds a point becomes at the limit: inert but focusable, with the `reason` to show under it. */
export function usePointLimit(count: number) {
  const id = useId();
  const full = count >= MAX_POINTS;
  return {
    full,
    buttonProps: full && { "aria-disabled": true, "aria-describedby": id },
    reason: full && (
      <p id={id} className="corps flex items-start gap-1 text-destructive">
        <CircleAlert className={cn(ICON_14, "mt-0.5")} strokeWidth={1.5} aria-hidden="true" />
        {t("validation.contact_point.too_many")}
      </p>
    ),
  };
}
