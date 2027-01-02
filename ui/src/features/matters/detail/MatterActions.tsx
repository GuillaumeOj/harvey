/** The « … » menu of a matter: its reference, the registered entries, then archive or restore. No hard delete. */
import { useRef, useState } from "react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { t } from "@/i18n";
import { ArchiveMenuItem, RecordMenu, useArchiving } from "../../contacts/detail/RecordActions";
import type { Matter } from "../../contacts/keys";
import { ReferenceDialog } from "./ReferenceDialog";
import { useMatterActions } from "./registry";

export function MatterActions({ matter }: { matter: Matter }) {
  const archiving = useArchiving("matter", matter.id);
  const actions = useMatterActions();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  return (
    <>
      <RecordMenu label={t("matters.actions")} triggerRef={triggerRef}>
        <DropdownMenuItem onSelect={() => setEditing(true)}>{t("matters.action.reference")}</DropdownMenuItem>
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.id}
            onSelect={() => triggerRef.current && action.onSelect(matter, triggerRef.current)}
          >
            {t(action.label)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <ArchiveMenuItem archived={matter.archived_at !== null} {...archiving} />
      </RecordMenu>
      {editing && <ReferenceDialog matter={matter} opener={triggerRef.current} onClose={() => setEditing(false)} />}
    </>
  );
}
