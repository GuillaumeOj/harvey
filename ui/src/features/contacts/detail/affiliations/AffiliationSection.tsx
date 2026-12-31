/** « Sociétés » of a person, « Personnes rattachées » of a company (contacts-ux.md §7). */
import { PencilIcon, PlusIcon, UnlinkIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, SettingGroup, useAnnounce } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { FOCUS_RING, ICON, ROW_ICON_BUTTON } from "@/lib/controlClasses";
import { useRefList } from "@/lib/reference/useRefList";
import { cn } from "@/lib/utils";
import { type Affiliation, useAffiliationWrites } from "../../affiliations";
import type { ContactEntity, Records } from "../../keys";
import { ENTITY } from "../entity";
import { useFocusAfter } from "../useFocusAfter";
import { AffiliationDialog } from "./AffiliationDialog";
import { AffiliationList, inOrder } from "./AffiliationList";

type FocusTarget = "add" | `edit:${string}` | `remove:${string}`;

const focusId = (target: FocusTarget) => ({ "data-affiliation-focus": target });

export function AffiliationSection<E extends ContactEntity>({ entity, record }: { entity: E; record: Records[E] }) {
  const writes = useAffiliationWrites();
  const announce = useAnnounce();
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

  const shown = inOrder(record.affiliations);

  const rootRef = useRef<HTMLDivElement>(null);
  const { focusAfter } = useFocusAfter<FocusTarget>(rootRef, "data-affiliation-focus");

  const askRemoval = (affiliation: Affiliation) => {
    afterRemoval.current = null;
    setRemoving(affiliation);
    setConfirming(true);
  };

  const remove = async (affiliation: Affiliation) => {
    const index = shown.findIndex((entry) => entry.id === affiliation.id);
    const next = shown[index + 1] ?? shown[index - 1];
    await writes.remove(affiliation);
    afterRemoval.current = next ? `edit:${next.id}` : "add";
    announce(t("contacts.affiliation.removed"));
  };

  const actionsOf = (affiliation: Affiliation) => {
    const { id, role } = affiliation;
    const names = { name: affiliation[ENTITY[entity].other].display_name, role: role.label };
    return (
      <div className="flex shrink-0 gap-1">
        <button
          type="button"
          {...focusId(`edit:${id}`)}
          aria-label={t("contacts.affiliation.edit", names)}
          onClick={() => openDialog(affiliation)}
          className={cn(ROW_ICON_BUTTON, FOCUS_RING)}
        >
          <PencilIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <button
          type="button"
          {...focusId(`remove:${id}`)}
          aria-label={t("contacts.affiliation.remove", names)}
          onClick={() => askRemoval(affiliation)}
          className={cn(ROW_ICON_BUTTON, FOCUS_RING)}
        >
          <UnlinkIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
    );
  };

  return (
    <div ref={rootRef} className="contents">
      <SettingGroup
        title={t(ENTITY[entity].affiliations)}
        divided={false}
        spaced={false}
        action={
          <Button variant="outline" {...focusId("add")} className={SECONDARY_BUTTON} onClick={() => openDialog(null)}>
            <PlusIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
            {t("contacts.affiliation.add")}
          </Button>
        }
      >
        <AffiliationList entity={entity} affiliations={record.affiliations} actionsOf={actionsOf} />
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
