// biome-ignore-all lint/a11y/useSemanticElements: an ARIA grid of divs, not a <table>: rows are flex boxes that a pick-up reorders visually (ux §7.1).
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid has one tab stop (roving tabIndex); cells hold the controls.
import { CircleAlert, InfoIcon, XIcon } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type { RefList } from "@/bindings";
import { Button } from "@/components/ui/button";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { ON_TINT_ICON_BUTTON } from "@/lib/controlClasses";
import { useRefList } from "@/lib/reference/useRefList";
import { cn } from "@/lib/utils";
import { useMaintenanceContext } from "../context";
import { showsErrorBlock, useReportMaintenanceRead } from "../loading";
import { Illustration } from "../sections/Placeholder";
import { listName } from "./model";
import { type Notice, ValueGrid } from "./ValueGrid";
import { CELL_CLASS, cellsOf } from "./ValueRow";

/** Under this width (in rem, so it also fires at larger text sizes) the table folds (design/README.md, departure 1). */
export const COMPACT_BELOW_REM = 29;
/** Under this width the compact row has no room left for the label (200 % text): it stacks (ui review of T-716). */
export const STACKED_BELOW_REM = 20;

export type GridLayout = "full" | "compact" | "stacked";

/** The layout for the element's width; an element not measured yet counts as wide. */
export function useGridLayout(ref: RefObject<HTMLElement | null>): GridLayout {
  const [layout, setLayout] = useState<GridLayout>("full");
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width === 0) return;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setLayout(width < STACKED_BELOW_REM * rem ? "stacked" : width < COMPACT_BELOW_REM * rem ? "compact" : "full");
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return layout;
}

/** Six skeleton rows (ux §5.11). */
const SKELETON_KEYS = ["a", "b", "c", "d", "e", "f"];

/** The card while the list loads: six muted rows under the real header (ux §5.11). */
function GridSkeleton({ list }: { list: RefList }) {
  const cells = cellsOf(list, false);
  return (
    <div className="overflow-hidden rounded-(--rayon-grand) border border-border bg-card">
      <div role="grid" aria-busy="true" aria-label={t("ref.grid.label", { list: listName(list) })}>
        <span className="sr-only">{t("ref.loading")}</span>
        {SKELETON_KEYS.map((key) => (
          <div
            key={key}
            aria-hidden="true"
            className="flex h-12 items-center gap-1 border-b border-border px-2 last:border-b-0"
          >
            {cells.map((cell) => (
              <div key={cell} className={cn(CELL_CLASS[cell], "flex justify-center")}>
                <div
                  className={cn(
                    "rounded-full bg-surface-separateur motion-safe:animate-pulse",
                    cell === "label" ? "mr-auto h-2.5 w-[8.75rem] max-w-full" : "h-3 w-3/5",
                    (cell === "handle" || cell === "color") && "size-3",
                  )}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** « Impossible d’afficher cette liste » in the card's place (ux §5.11); the chooser above stays usable. */
function ListReadError({ storage, onRetry }: { storage: boolean; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center rounded-(--rayon-grand) border border-border bg-card px-6 py-10 text-center">
      <div role="alert" className="flex flex-col items-center">
        <Illustration>
          <CircleAlert className="size-10 text-destructive" strokeWidth={1.5} aria-hidden="true" />
        </Illustration>
        <h2 className="titre-carte mt-4 text-foreground">{t("ref.error.title")}</h2>
        <p className="corps mt-1.5 text-muted-foreground">{t(storage ? "ref.error.storage" : "ref.error.internal")}</p>
      </div>
      <Button variant="outline" className={cn(SECONDARY_BUTTON, "mt-4")} onClick={onRetry}>
        {t("ref.error.retry")}
      </Button>
    </div>
  );
}

/** The list-level notice (ux §5.9): `role="status"`, closed by « Fermer », a change of list or the next success. */
export function ListNotice({ notice, list, onClose }: { notice: Notice; list: RefList; onClose: () => void }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-(--rayon-moyen) border border-statut-info/35 bg-statut-info-fond p-3"
    >
      <InfoIcon className="mt-0.5 size-[1rem] shrink-0 text-statut-info" strokeWidth={1.5} aria-hidden="true" />
      <p className="corps flex-1 text-foreground">
        {t(notice === "reorder_mismatch" ? "ref.notice.reorder_mismatch" : "ref.notice.not_found", {
          list: listName(list),
        })}
      </p>
      <button type="button" aria-label={t("ref.notice.close")} onClick={onClose} className={ON_TINT_ICON_BUTTON}>
        <XIcon className="size-[1rem]" strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
}

/** One list: loading, read error, or its grid; a refused read under maintenance keeps the last data (#42 §6.5). */
export function ListEditor({ list, onNotice }: { list: RefList; onNotice: (notice: Notice | null) => void }) {
  const maintenance = useMaintenanceContext();
  const query = useRefList(list);
  const ref = useRef<HTMLDivElement>(null);
  const layout = useGridLayout(ref);
  useReportMaintenanceRead(query.error);

  let body: ReactNode;
  if (query.data) {
    body = (
      <ValueGrid
        list={list}
        values={query.data}
        compact={layout !== "full"}
        stacked={layout === "stacked"}
        maintenance={maintenance.active}
        markMaintenance={maintenance.markActive}
        onNotice={onNotice}
      />
    );
  } else if (query.error && showsErrorBlock(query.error)) {
    body = <ListReadError storage={query.error.error.kind === "storage"} onRetry={() => void query.refetch()} />;
  } else {
    body = <GridSkeleton list={list} />;
  }
  return (
    <div ref={ref} className="min-w-0">
      {body}
    </div>
  );
}
