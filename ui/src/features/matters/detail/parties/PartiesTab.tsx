/** The « Parties » tab of a matter (matters-ux.md §7, §8). */
import { PlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmDialog, SettingGroup, useAnnounce } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { formatReadError } from "@/lib/errors";
import { useRefList } from "@/lib/reference/useRefList";
import { SkeletonRows } from "../../../contacts/detail/SkeletonRows";
import { useFocusAfter } from "../../../contacts/detail/useFocusAfter";
import { usePartyWrites } from "../../parties";
import { type MatterParty, useMatterParties } from "../../queries";
import type { MatterProps } from "../registry";
import { PartyDialog } from "./PartyDialog";
import { focusId, PartyLine } from "./PartyLine";

type FocusTarget = "add" | `edit:${string}` | `remove:${string}`;

export default function PartiesTab({ matter }: MatterProps) {
  const query = useMatterParties(matter.id);
  const writes = usePartyWrites(matter.id);
  const announce = useAnnounce();
  // Read with the tab: the dialog's « Rôle » takes the focus as it opens.
  useRefList("party_role");
  /**
   * The dialog: the party edited, `null` for a new one. It stays mounted once closed, so that it gives the focus back;
   * `opening` gives each opening a fresh form.
   */
  const [editing, setEditing] = useState<{ party: MatterParty | null; open: boolean; opening: number } | null>(null);
  const openDialog = (party: MatterParty | null) =>
    setEditing((last) => ({ party, open: true, opening: (last?.opening ?? 0) + 1 }));
  /** Kept while the confirmation closes, for its text. */
  const [removing, setRemoving] = useState<MatterParty | null>(null);
  const [confirming, setConfirming] = useState(false);
  /** Where the focus goes once the confirmation has closed; set when the removal has worked. */
  const afterRemoval = useRef<FocusTarget | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const { focusAfter } = useFocusAfter<FocusTarget>(rootRef, "data-party-focus");

  const parties = query.data ?? [];

  const remove = async (party: MatterParty) => {
    const index = parties.findIndex((entry) => entry.id === party.id);
    const next = parties[index + 1] ?? parties[index - 1];
    await writes.remove(party);
    afterRemoval.current = next ? `edit:${next.id}` : "add";
    announce(t("matters.party.removed"));
  };

  const content = () => {
    if (query.data === undefined) {
      return query.isError ? (
        <div className="flex flex-col items-start gap-2 p-4">
          <p className="corps-fort text-foreground">{t("matters.party.read_error")}</p>
          <p role="alert" className="corps text-muted-foreground">
            {formatReadError(query.error)}
          </p>
          <Button
            variant="outline"
            className={SECONDARY_BUTTON}
            onClick={() => void query.refetch().then(() => focusAfter("add"))}
          >
            {t("table.error.retry")}
          </Button>
        </div>
      ) : (
        <SkeletonRows count={3} />
      );
    }
    if (parties.length === 0) {
      return (
        <div className="flex flex-col gap-1 p-4">
          <p className="corps text-foreground">{t("matters.party.empty")}</p>
          <p className="corps text-muted-foreground">{t("matters.party.empty_hint")}</p>
        </div>
      );
    }
    return (
      <ul aria-label={t("matters.tab.parties")} className="flex flex-col divide-y divide-border">
        {parties.map((party) => (
          <PartyLine
            key={party.id}
            party={party}
            onEdit={() => openDialog(party)}
            onRemove={() => {
              afterRemoval.current = null;
              setRemoving(party);
              setConfirming(true);
            }}
          />
        ))}
      </ul>
    );
  };

  return (
    <TooltipProvider>
      <div ref={rootRef} className="contents">
        <SettingGroup
          title={t("matters.tab.parties")}
          divided={false}
          spaced={false}
          action={
            <Button variant="outline" {...focusId("add")} className={SECONDARY_BUTTON} onClick={() => openDialog(null)}>
              <PlusIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
              {t("matters.party.add")}
            </Button>
          }
        >
          {content()}
        </SettingGroup>
        {editing && (
          <PartyDialog
            key={editing.opening}
            open={editing.open}
            matterId={matter.id}
            party={editing.party}
            onClose={() => setEditing((last) => last && { ...last, open: false })}
            onDone={(id) => focusAfter(`edit:${id}`)}
          />
        )}
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={t("matters.party.remove_title")}
          consequences={
            removing && (
              <p>
                {t(`matters.party.remove_text.${removing.kind === "free" ? "free" : "contact"}`, {
                  name: removing.display_name,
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
    </TooltipProvider>
  );
}
