/** Archive, restore and delete of a record (contacts-ux.md §10): the « … » menu and its dialogs. */
import { useNavigate } from "@tanstack/react-router";
import { EllipsisIcon } from "lucide-react";
import { type ReactNode, type Ref, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog, toast, toastError, toastUndo } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import { ICON, ICON_BUTTON, ICON_BUTTON_HELD } from "@/lib/controlClasses";
import { appErrorOf } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useClientArchive } from "../../clients/dialogs/useClientArchive";
import { useDeleteRecord, useRecordWrites } from "../writes";
import { type DeletableKind, RECORD, type RecordKind } from "./entity";
import { useDropPointForm } from "./points/usePointForms";

/** Archive and restore with their toasts. `archive` rejects; `restore` says its failure itself. */
export function useArchiving(kind: RecordKind, id: string) {
  const { entity, archived, restored } = RECORD[kind];
  const writes = useRecordWrites(entity, id);
  return {
    archive: async () => {
      await writes.archive();
      toastUndo({
        message: t(archived),
        undoneMessage: t("contacts.archive.undone"),
        onUndo: async () => void (await writes.restore()),
      });
    },
    restore: () => writes.restore().then(() => void toast.success(t(restored)), toastError),
  };
}

type OpenDialog = "delete" | "refused";

/** The « … » button of a record and its menu. */
export function RecordMenu({
  label,
  triggerRef,
  children,
}: {
  label: string;
  triggerRef: Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label={label}
          className={cn(ICON_BUTTON, menuOpen && ICON_BUTTON_HELD)}
        >
          <EllipsisIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** « Archiver » or « Restaurer », whichever applies. */
export function ArchiveMenuItem({
  archived,
  archive,
  restore,
}: { archived: boolean } & ReturnType<typeof useArchiving>) {
  return archived ? (
    <DropdownMenuItem onSelect={() => void restore()}>{t("contacts.action.restore")}</DropdownMenuItem>
  ) : (
    <DropdownMenuItem onSelect={() => void archive().catch(toastError)}>
      {t("contacts.action.archive")}
    </DropdownMenuItem>
  );
}

interface RecordActionsProps {
  kind: DeletableKind;
  id: string;
  name: string;
  archived: boolean;
  /** What goes with the record and what stays. */
  deleteText?: MessageKey | undefined;
}

export function RecordActions({ kind, id, name, archived, deleteText = "contacts.delete.text" }: RecordActionsProps) {
  const { entity, list, actions, deleted: deletedText, deleteTitle } = RECORD[kind];
  const deleteRecord = useDeleteRecord(entity, id);
  const archiving = useArchiving(kind, id);
  const { restore } = archiving;
  const navigate = useNavigate();
  const dropPointForm = useDropPointForm();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [dialog, setShownDialog] = useState<OpenDialog | null>(null);
  // The dialog that closes calls back with the functions of its last render: they read the current state here.
  const current = useRef<OpenDialog | null>(null);
  const setDialog = (next: OpenDialog | null) => {
    current.current = next;
    setShownDialog(next);
  };
  /** Whether the record was archived when the delete was refused: archiving it from there does not change the text. */
  const [refusedArchived, setRefusedArchived] = useState(false);
  const deleted = useRef(false);
  // A client's open matters are asked about first; a contact is archived at once.
  const clientArchive = useClientArchive({
    stage: kind === "prospect" ? "prospect" : "client",
    id,
    name,
    archived,
    onReturnFocus: () => triggerRef.current?.focus(),
  });
  const archive = entity === "client" ? clientArchive.request : archiving.archive;
  const close = (kind: OpenDialog) => (open: boolean) => {
    if (!open && current.current === kind) setDialog(null);
  };

  const remove = async () => {
    try {
      await deleteRecord();
    } catch (error) {
      const reason = appErrorOf(error);
      if (reason?.kind !== "conflict" || reason.key !== `${entity}.has_linked_data`) throw error;
      setRefusedArchived(archived);
      setDialog("refused");
      return;
    }
    deleted.current = true;
    // An open contact form goes with the record: the page is left without a question.
    dropPointForm();
    toast.success(t(deletedText));
  };

  /** Once a dialog has closed: the list after a delete, nothing if the refusal has opened, else the button. */
  const afterDialog = () => {
    if (deleted.current) void navigate({ to: list });
    else if (current.current === null && !clientArchive.asking()) triggerRef.current?.focus();
  };

  return (
    <>
      <RecordMenu label={t(actions)} triggerRef={triggerRef}>
        <ArchiveMenuItem archived={archived} archive={archive} restore={restore} />
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive" onSelect={() => setDialog("delete")}>
          {t("contacts.action.delete")}
        </DropdownMenuItem>
      </RecordMenu>
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={close("delete")}
        title={t(deleteTitle)}
        consequences={<p>{t(deleteText, { name })}</p>}
        confirmLabel={t("confirm.delete_forever")}
        onConfirm={remove}
        onReturnFocus={afterDialog}
      />
      <ConfirmDialog
        open={dialog === "refused"}
        onOpenChange={close("refused")}
        tone="neutral"
        title={t("contacts.delete.refused_title")}
        consequences={
          <p>{t(refusedArchived ? "contacts.delete.refused_archived" : `conflict.${entity}.has_linked_data`)}</p>
        }
        cancelLabel={t("a11y.close")}
        {...(!refusedArchived && {
          confirmLabel: t("contacts.delete.archive_instead"),
          onConfirm: archive,
        })}
        onReturnFocus={afterDialog}
      />
      {clientArchive.dialog}
    </>
  );
}
