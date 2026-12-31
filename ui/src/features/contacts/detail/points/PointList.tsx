/** The contact points of a record to read only, on the page of its client record (clients-ux.md §8.2). */
import { useId } from "react";
import { t } from "@/i18n";
import type { ContactPoint } from "../../contactPoints";
import { PointLine } from "./PointRow";
import { KIND, KINDS } from "./pointText";

export function PointList({ points }: { points: readonly ContactPoint[] }) {
  const id = useId();
  if (points.length === 0) return <p className="corps text-muted-foreground">{t("contacts.point.empty")}</p>;
  return KINDS.map((kind) => {
    const group = points.filter((point) => point.kind === kind);
    if (group.length === 0) return null;
    return (
      <div key={kind}>
        <h3 id={`${id}-${kind}`} className="corps-fort text-foreground">
          {t(KIND[kind].group)}
        </h3>
        <ul aria-labelledby={`${id}-${kind}`} className="flex flex-col">
          {group.map((point) => (
            <li key={point.id} className="flex items-start gap-2">
              <PointLine point={point} />
            </li>
          ))}
        </ul>
      </div>
    );
  });
}
