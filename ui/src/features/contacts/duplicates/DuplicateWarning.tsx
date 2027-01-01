import { Building2, LoaderCircle, TriangleAlert, User } from "lucide-react";
import { useCallback, useId, useRef } from "react";
import { ON_TINT_SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { t, tn } from "@/i18n";
import { ARCHIVED_PILL, ICON, ICON_SLOT } from "@/lib/controlClasses";
import type { DuplicateCandidate } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { HeldField } from "./HeldField";
import { scrollPanelIntoView } from "./scrollPanelIntoView";

export interface DuplicateWarningProps {
  candidates: DuplicateCandidate[];
  /** A new answer is awaited: the candidates shown are those of the previous one. */
  checking?: boolean | undefined;
  onOpen: (candidate: DuplicateCandidate) => void;
  /** « Utiliser ce contact » shows only when this is given. */
  onUse?: ((candidate: DuplicateCandidate) => void) | undefined;
}

const BUTTON = cn(ON_TINT_SECONDARY_BUTTON, WRAPPING_BUTTON);

/**
 * « Un contact semblable existe déjà ». Advice, never a gate. Keep it mounted with an empty list: its live region must
 * exist before the first candidates to announce them. Focus never moves.
 */
export function DuplicateWarning({ candidates, checking = false, onOpen, onUse }: DuplicateWarningProps) {
  const titleId = useId();
  const regionRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /** It runs when the box appears, not when its candidates change. */
  const reveal = useCallback((node: HTMLDivElement | null) => {
    panelRef.current = node;
    if (node) scrollPanelIntoView(node);
  }, []);
  const title = candidates.length > 0 ? tn("contacts.duplicates.title", candidates.length) : "";
  const StatusIcon = checking ? LoaderCircle : TriangleAlert;

  return (
    <HeldField candidates={candidates} regionRef={regionRef} panelRef={panelRef}>
      <div ref={regionRef} role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {title}
      </div>
      {candidates.length > 0 && (
        <div
          ref={reveal}
          className="flex flex-col gap-1 rounded-(--rayon-moyen) bg-statut-attention-fond px-3 pt-3 pb-1"
        >
          <div className="flex items-start gap-2">
            <span className={ICON_SLOT}>
              <StatusIcon
                aria-hidden="true"
                className={cn(ICON, "text-statut-attention", checking && "animate-spin motion-reduce:animate-none")}
              />
            </span>
            <p id={titleId} className="corps-fort text-foreground">
              {title}
            </p>
          </div>
          <ul aria-labelledby={titleId}>
            {candidates.map((candidate) => (
              <Candidate key={candidate.id} candidate={candidate} onOpen={onOpen} onUse={onUse} />
            ))}
          </ul>
        </div>
      )}
    </HeldField>
  );
}

function Candidate({
  candidate,
  onOpen,
  onUse,
}: {
  candidate: DuplicateCandidate;
  onOpen: DuplicateWarningProps["onOpen"];
  onUse: DuplicateWarningProps["onUse"];
}) {
  const Kind = candidate.kind === "company" ? Building2 : User;
  const name = candidate.display_name;
  const open = (
    <button
      type="button"
      className={BUTTON}
      aria-label={t("contacts.duplicates.open.label", { name })}
      onClick={() => onOpen(candidate)}
    >
      {t("contacts.duplicates.open")}
    </button>
  );

  return (
    <li className="flex items-center gap-2 border-surface-bordure-controle py-2 not-first:border-t">
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <span className={ICON_SLOT}>
          <Kind aria-hidden="true" className={cn(ICON, "text-muted-foreground")} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="corps-fort wrap-anywhere text-foreground">{name}</span>
            {candidate.archived && <span className={ARCHIVED_PILL}>{t("table.archived.badge.feminine")}</span>}
          </div>
          <p className="corps mt-0.5 text-muted-foreground">
            {candidate.criteria.map((criterion) => t(`contacts.duplicates.criterion.${criterion}`)).join(" · ")}
          </p>
          {onUse && (
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className={BUTTON}
                aria-label={t("contacts.duplicates.use.label", { name })}
                onClick={() => onUse(candidate)}
              >
                {t("contacts.duplicates.use")}
              </button>
              {open}
            </div>
          )}
        </div>
      </div>
      {!onUse && open}
    </li>
  );
}
