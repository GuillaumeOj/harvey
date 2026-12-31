/** The affiliations of a contact (contacts-ux.md §7.1): on its own page with their actions, elsewhere to read only. */
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { StatusBadge } from "@/components/ui-kit";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { Affiliation } from "../../affiliations";
import type { ContactEntity } from "../../keys";
import { ENTITY } from "../entity";
import { ArchivedPill, PrimaryPill } from "../pills";
import { periodText } from "./dates";

/** The current ones, then the past ones. */
export const inOrder = (affiliations: readonly Affiliation[]): Affiliation[] => [
  ...affiliations.filter((entry) => entry.active),
  ...affiliations.filter((entry) => !entry.active),
];

function Row({
  entity,
  affiliation,
  actions,
}: {
  entity: ContactEntity;
  affiliation: Affiliation;
  actions: ReactNode;
}) {
  const { other } = ENTITY[entity];
  const { role, is_primary_contact } = affiliation;
  const party = affiliation[other];
  const period = periodText(affiliation.start_date, affiliation.end_date);
  return (
    <li className="flex min-h-[4.75rem] items-center gap-2 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={ENTITY[other].page}
            params={{ id: party.id }}
            className={cn(
              "corps min-w-0 rounded-(--rayon-petit) wrap-anywhere text-primary underline hover:decoration-2",
              FOCUS_RING,
            )}
          >
            {party.display_name}
          </Link>
          {is_primary_contact && <PrimaryPill>{t("contacts.affiliation.primary")}</PrimaryPill>}
          {party.archived && <ArchivedPill />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge color={role.color} label={role.label} inactive={!role.active} size="detail" />
          {period && <span className="corps text-muted-foreground tabular-nums">{period}</span>}
        </div>
      </div>
      {actions}
    </li>
  );
}

export function AffiliationList({
  entity,
  affiliations,
  actionsOf,
}: {
  /** The contact they are read from: each row names the other side. */
  entity: ContactEntity;
  affiliations: readonly Affiliation[];
  actionsOf?: (affiliation: Affiliation) => ReactNode;
}) {
  const headingId = useId();
  const rows = (entries: readonly Affiliation[], labelledBy?: string) => (
    <ul aria-labelledby={labelledBy} className="flex flex-col divide-y divide-surface-separateur">
      {entries.map((entry) => (
        <Row key={entry.id} entity={entity} affiliation={entry} actions={actionsOf?.(entry)} />
      ))}
    </ul>
  );
  const group = (key: "active" | "past") => {
    const entries = affiliations.filter((entry) => entry.active === (key === "active"));
    if (entries.length === 0) return null;
    return (
      <div className="pt-3">
        <h3 id={`${headingId}-${key}`} className="corps-fort text-foreground">
          {t(`contacts.affiliation.${key}`)}
        </h3>
        {rows(entries, `${headingId}-${key}`)}
      </div>
    );
  };
  return (
    <div className="px-4">
      {affiliations.length === 0 ? (
        <p className="corps py-4 text-muted-foreground">{t(`contacts.affiliation.empty_${entity}`)}</p>
      ) : affiliations.every((entry) => entry.active) ? (
        rows(affiliations)
      ) : (
        <>
          {group("active")}
          {group("past")}
        </>
      )}
    </div>
  );
}
