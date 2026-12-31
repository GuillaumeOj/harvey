/** « Coordonnées » of a record (contacts-ux.md §5). */
import { ChevronDownIcon, CircleAlert, PlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SettingGroup } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { ICON, ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { type ContactPoint, headOfficeOf } from "../../contactPoints";
import type { RecordRef } from "../../keys";
import { type GoneRow, PointGroup } from "./PointGroup";
import { KIND, KINDS } from "./pointText";
import { type FormId, focusId, usePointForms } from "./usePointForms";

/** The most points a record may have, a company's head office included (#54). */
export const MAX_POINTS = 50;

interface ContactPointsProps {
  recordRef: RecordRef;
  points: readonly ContactPoint[];
}

export function ContactPoints({ recordRef, points }: ContactPointsProps) {
  const { open } = usePointForms();
  const head = recordRef.entity === "company" ? headOfficeOf(points) : undefined;
  const rows = points.filter((point) => point !== head);
  const gone = useGoneRow(open, rows);
  const groups = KINDS.map((kind) => ({
    kind,
    points: rows.filter((point) => point.kind === kind),
    gone: gone?.kind === kind ? gone : null,
  })).filter((group) => group.points.length > 0 || group.gone || open === `add:${group.kind}`);
  return (
    <SettingGroup title={t("contacts.group.points")} divided={false} spaced={false}>
      <div className="flex flex-col gap-3 px-2 py-3">
        {groups.length === 0 && <p className="corps px-2 text-muted-foreground">{t("contacts.point.empty")}</p>}
        {groups.map((group) => (
          <PointGroup key={group.kind} recordRef={recordRef} all={points} {...group} />
        ))}
        <AddPoint full={points.length >= MAX_POINTS} />
      </div>
    </SettingGroup>
  );
}

/**
 * The place of the point being edited once it has left the rows (deleted elsewhere, or now the head office): its form
 * stays there, with what was typed.
 */
function useGoneRow(open: FormId | null, rows: readonly ContactPoint[]): GoneRow | null {
  const last = useRef<GoneRow | null>(null);
  const id = open?.startsWith("edit:") ? open.slice("edit:".length) : null;
  const point = rows.find((row) => row.id === id);
  if (point) {
    const { kind } = point;
    last.current = { id: point.id, kind, index: rows.filter((row) => row.kind === kind).indexOf(point) };
    return null;
  }
  return last.current?.id === id ? last.current : null;
}

/** « Ajouter une coordonnée » and its menu of kinds. */
function AddPoint({ full }: { full: boolean }) {
  const { show } = usePointForms();
  const [menuOpen, setMenuOpen] = useState(false);
  const chosen = useRef<FormId | null>(null);
  const reasonId = useId();
  return (
    <div className="flex flex-col items-start gap-1 px-2">
      <DropdownMenu open={menuOpen} onOpenChange={(next) => setMenuOpen(next && !full)}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            {...focusId("add")}
            className={cn(SECONDARY_BUTTON, "aria-disabled:cursor-not-allowed")}
            aria-disabled={full || undefined}
            aria-describedby={full ? reasonId : undefined}
          >
            <PlusIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
            {t("contacts.point.add")}
            <ChevronDownIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-(--radix-dropdown-menu-trigger-width)"
          onCloseAutoFocus={(event) => {
            if (!chosen.current) return;
            // The form opens once the menu has closed: until then the menu holds the focus.
            event.preventDefault();
            show(chosen.current);
            chosen.current = null;
          }}
        >
          {KINDS.map((kind) => (
            <DropdownMenuItem
              key={kind}
              onSelect={() => {
                chosen.current = `add:${kind}`;
              }}
            >
              {t(KIND[kind].one)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {full && <TooManyPoints id={reasonId} />}
    </div>
  );
}

export function TooManyPoints({ id }: { id: string }) {
  return (
    <p id={id} className="corps flex items-start gap-1 text-destructive">
      <CircleAlert className={cn(ICON_14, "mt-0.5")} strokeWidth={1.5} aria-hidden="true" />
      {t("validation.contact_point.too_many")}
    </p>
  );
}
