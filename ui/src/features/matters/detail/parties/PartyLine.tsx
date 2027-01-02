/** One party of the list (matters-ux.md §7). */
import { ChevronDownIcon, ChevronRightIcon, PencilIcon, PenLineIcon, UnlinkIcon } from "lucide-react";
import { useId, useState } from "react";
import { ENTITY_ICONS } from "@/components/editor/mentions/entity-icons";
import { RichTextEditor } from "@/components/editor/RichTextEditor";
import type { EditorDocument } from "@/components/editor/schema";
import { StatusBadge } from "@/components/ui-kit";
import { TEXT_BUTTON } from "@/components/ui-kit/buttons";
import { Tip } from "@/components/ui-kit/Tip";
import { t } from "@/i18n";
import { FOCUS_RING, ICON, ROW_ICON_BUTTON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { ContactLink } from "../../../contacts/detail/ContactLink";
import { ArchivedPill } from "../../../contacts/detail/pills";
import type { MatterParty } from "../../queries";

/** What the focus goes to after a dialog. */
export const focusId = (target: "add" | `edit:${string}` | `remove:${string}`) => ({ "data-party-focus": target });

const KIND_NOUN = {
  person: "contacts.affiliation.field.person",
  company: "contacts.affiliation.field.company",
  free: "matters.party.kind.free",
} as const;

/** « Notes », folded on each visit; open, the read-only editor. */
function Notes({ notes }: { notes: EditorDocument }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className={cn(TEXT_BUTTON, "-ml-1 inline-flex items-center gap-1 text-muted-foreground")}
      >
        <Chevron className="size-[0.875rem] shrink-0" aria-hidden="true" />
        {t("contacts.group.notes")}
      </button>
      {open && (
        <div id={id} className="w-full pl-[1.125rem]">
          <RichTextEditor variant="compact" readOnly value={notes} ariaLabel={t("contacts.group.notes")} />
        </div>
      )}
    </div>
  );
}

export function PartyLine({
  party,
  onEdit,
  onRemove,
}: {
  party: MatterParty;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { id, kind, display_name, role, court, chamber, case_number, other_references, notes } = party;
  const Icon = kind === "free" ? PenLineIcon : ENTITY_ICONS[kind];
  const contactId = party.person_id ?? party.company_id;
  const procedure = [
    court,
    chamber,
    case_number && t("matters.party.case_number_line", { number: case_number }),
  ].filter(Boolean);
  const references = other_references && t("matters.party.other_references_line", { value: other_references });
  const names = { name: display_name, role: role.label };
  return (
    <li className="flex items-start gap-2 px-4 py-3">
      <Icon className={cn(ICON, "mt-1.5 text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          {kind !== "free" && contactId ? (
            <ContactLink entity={kind} id={contactId} name={display_name} />
          ) : (
            <span className="corps min-w-0 wrap-anywhere text-foreground">{display_name}</span>
          )}
          {/* Read after the name, as the icon says it before. */}
          <span className="sr-only">{t(KIND_NOUN[kind])}</span>
          {party.archived && <ArchivedPill />}
          <StatusBadge color={role.color} label={role.label} inactive={!role.active} size="detail" />
        </div>
        {procedure.length > 0 && <p className="corps wrap-anywhere text-muted-foreground">{procedure.join(" · ")}</p>}
        {references && (
          <Tip text={references}>
            <p className="corps truncate text-muted-foreground">{references}</p>
          </Tip>
        )}
        {notes != null && <Notes notes={notes as EditorDocument} />}
      </div>
      <div className="flex shrink-0 gap-1">
        <button
          type="button"
          {...focusId(`edit:${id}`)}
          aria-label={t("matters.party.edit", names)}
          onClick={onEdit}
          className={cn(ROW_ICON_BUTTON, FOCUS_RING)}
        >
          <PencilIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <button
          type="button"
          {...focusId(`remove:${id}`)}
          aria-label={t("matters.party.remove", names)}
          onClick={onRemove}
          className={cn(ROW_ICON_BUTTON, FOCUS_RING)}
        >
          <UnlinkIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}
