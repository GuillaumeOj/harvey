/** « Sociétés » of a person, « Personnes rattachées » of a company (contacts-ux.md §7). */
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PencilIcon, PlusIcon, UnlinkIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, SettingGroup, StatusBadge, useAnnounce } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { FOCUS_RING, ICON, ROW_ICON_BUTTON } from "@/lib/controlClasses";
import { useRefList } from "@/lib/reference/useRefList";
import { cn } from "@/lib/utils";
import { type Affiliation, useAffiliationWrites } from "../../affiliations";
import { isNotFound } from "../../errors";
import { type ContactEntity, detailKey, type Records } from "../../keys";
import { AffiliationDialog } from "./AffiliationDialog";
import { periodText } from "./dates";

const SIDE = {
  person: { other: "company", to: "/societes/$id", title: "contacts.group.companies" },
  company: { other: "person", to: "/personnes/$id", title: "contacts.group.persons" },
} as const;

type FocusTarget = "add" | `edit:${string}` | `remove:${string}`;

const focusId = (target: FocusTarget) => ({ "data-affiliation-focus": target });

interface RowProps {
  entity: ContactEntity;
  affiliation: Affiliation;
  onEdit: () => void;
  onRemove: () => void;
}

function Row({ entity, affiliation, onEdit, onRemove }: RowProps) {
  const { other, to } = SIDE[entity];
  const { id, role, is_primary_contact } = affiliation;
  const party = affiliation[other];
  const names = { name: party.display_name, role: role.label };
  const period = periodText(affiliation.start_date, affiliation.end_date);
  return (
    <li className="flex min-h-[4.75rem] items-center gap-2 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={to}
            params={{ id: party.id }}
            className={cn(
              "corps min-w-0 rounded-(--rayon-petit) wrap-anywhere text-primary hover:underline",
              FOCUS_RING,
            )}
          >
            {party.display_name}
          </Link>
          {is_primary_contact && (
            <span className="etiquette inline-flex h-5 items-center rounded-full bg-marque-accent-teinte px-2 text-foreground">
              {t("contacts.affiliation.primary")}
            </span>
          )}
          {party.archived && (
            <span className="etiquette inline-flex h-5 items-center rounded-full border border-surface-bordure-controle px-2 text-muted-foreground">
              {t("table.archived.badge.feminine")}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge color={role.color} label={role.label} inactive={!role.active} size="detail" />
          {period && <span className="corps text-muted-foreground tabular-nums">{period}</span>}
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        <button
          type="button"
          {...focusId(`edit:${id}`)}
          aria-label={t("contacts.affiliation.edit", names)}
          onClick={onEdit}
          className={cn(ROW_ICON_BUTTON, FOCUS_RING)}
        >
          <PencilIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <button
          type="button"
          {...focusId(`remove:${id}`)}
          aria-label={t("contacts.affiliation.remove", names)}
          onClick={onRemove}
          className={cn(ROW_ICON_BUTTON, FOCUS_RING)}
        >
          <UnlinkIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

export function AffiliationSection<E extends ContactEntity>({ entity, record }: { entity: E; record: Records[E] }) {
  const client = useQueryClient();
  const writes = useAffiliationWrites();
  const announce = useAnnounce();
  const headingId = useId();
  // Read with the page: the dialog's « Rôle » takes the focus as it opens.
  useRefList("affiliation_role");
  /**
   * The dialog: the affiliation edited, `null` for a new one. It stays mounted once closed, so that it gives the focus
   * back; `opening` gives each opening a fresh form.
   */
  const [editing, setEditing] = useState<{ affiliation: Affiliation | null; open: boolean; opening: number } | null>(
    null,
  );
  const openDialog = (affiliation: Affiliation | null) =>
    setEditing((last) => ({ affiliation, open: true, opening: (last?.opening ?? 0) + 1 }));
  /** Kept while the confirmation closes, for its text. */
  const [removing, setRemoving] = useState<Affiliation | null>(null);
  const [confirming, setConfirming] = useState(false);
  /** Where the focus goes once the confirmation has closed; set when the removal has worked. */
  const afterRemoval = useRef<FocusTarget | null>(null);

  const active = record.affiliations.filter((entry) => entry.active);
  const past = record.affiliations.filter((entry) => !entry.active);
  const shown = [...active, ...past];

  // ---- Focus: the row may come with the stored record, after the dialog has gone ----
  const rootRef = useRef<HTMLDivElement>(null);
  const pending = useRef<FocusTarget | null>(null);
  const [, render] = useState(0);
  useLayoutEffect(() => {
    if (!pending.current) return;
    const element = rootRef.current?.querySelector<HTMLElement>(
      `[data-affiliation-focus="${CSS.escape(pending.current)}"]`,
    );
    const free = document.activeElement === null || document.activeElement === document.body;
    if (free && !element) return;
    pending.current = null;
    if (free) element?.focus();
  });
  const focusAfter = (target: FocusTarget) => {
    pending.current = target;
    render((n) => n + 1);
  };

  const askRemoval = (affiliation: Affiliation) => {
    afterRemoval.current = null;
    setRemoving(affiliation);
    setConfirming(true);
  };

  const remove = async (affiliation: Affiliation) => {
    const index = shown.findIndex((entry) => entry.id === affiliation.id);
    const next = shown[index + 1] ?? shown[index - 1];
    try {
      await writes.remove(affiliation);
    } catch (error) {
      // Removed elsewhere: the wish is met.
      if (!isNotFound(error)) throw error;
      await client.invalidateQueries({ queryKey: detailKey({ entity, id: record.id }), exact: true });
    }
    afterRemoval.current = next ? `edit:${next.id}` : "add";
    announce(t("contacts.affiliation.removed"));
  };

  const rows = (entries: Affiliation[], labelledBy?: string) => (
    <ul aria-labelledby={labelledBy} className="flex flex-col divide-y divide-surface-separateur">
      {entries.map((entry) => (
        <Row
          key={entry.id}
          entity={entity}
          affiliation={entry}
          onEdit={() => openDialog(entry)}
          onRemove={() => askRemoval(entry)}
        />
      ))}
    </ul>
  );

  return (
    <div ref={rootRef} className="contents">
      <SettingGroup
        title={t(SIDE[entity].title)}
        divided={false}
        spaced={false}
        action={
          <Button variant="outline" {...focusId("add")} className={SECONDARY_BUTTON} onClick={() => openDialog(null)}>
            <PlusIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
            {t("contacts.affiliation.add")}
          </Button>
        }
      >
        <div className="px-4">
          {shown.length === 0 ? (
            <p className="corps py-4 text-muted-foreground">{t(`contacts.affiliation.empty_${entity}`)}</p>
          ) : past.length === 0 ? (
            rows(active)
          ) : (
            (
              [
                ["active", active],
                ["past", past],
              ] as const
            ).map(
              ([group, entries]) =>
                entries.length > 0 && (
                  <div key={group} className="pt-3">
                    <h3 id={`${headingId}-${group}`} className="corps-fort text-foreground">
                      {t(`contacts.affiliation.${group}`)}
                    </h3>
                    {rows(entries, `${headingId}-${group}`)}
                  </div>
                ),
            )
          )}
        </div>
      </SettingGroup>
      {editing && (
        <AffiliationDialog
          key={editing.opening}
          open={editing.open}
          entity={entity}
          record={record}
          affiliation={editing.affiliation}
          onClose={() => setEditing((last) => last && { ...last, open: false })}
          onDone={(id) => focusAfter(`edit:${id}`)}
        />
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("contacts.affiliation.remove_title")}
        consequences={
          removing && (
            <p>
              {t("contacts.affiliation.remove_text", {
                person: removing.person.display_name,
                company: removing.company.display_name,
                role: removing.role.label,
              })}
            </p>
          )
        }
        confirmLabel={t("contacts.affiliation.remove_confirm")}
        onConfirm={async () => {
          if (removing) await remove(removing);
        }}
        onReturnFocus={() => removing && focusAfter(afterRemoval.current ?? `remove:${removing.id}`)}
      />
    </div>
  );
}
