/** Archive, restore and delete of a record (contacts-ux.md §10): the « … » menu and its dialogs. */
import { useNavigate } from "@tanstack/react-router";
import { EllipsisIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog, toast, toastUndo } from "@/components/ui-kit";
import { t } from "@/i18n";
import { ICON, ICON_BUTTON, ICON_BUTTON_HELD } from "@/lib/controlClasses";
import { appErrorOf, formatAppError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import type { ContactEntity } from "../keys";
import { useRecordWrites } from "../writes";
import { ENTITY } from "./entity";
import { usePointForms } from "./points/usePointForms";

const toastError = (error: unknown) => void toast.error(formatAppError(error));

/** Archive and restore with their toasts. `archive` rejects; `restore` says its failure itself. */
export function useArchiving(entity: ContactEntity, id: string) {
  const writes = useRecordWrites(entity, id);
  return useMemo(
    () => ({
      archive: async () => {
        await writes.archive();
        toastUndo({
          message: t(`contacts.${entity}.archived`),
          undoneMessage: t("contacts.archive.undone"),
          onUndo: async () => void (await writes.restore()),
        });
      },
      restore: () => writes.restore().then(() => void toast.success(t(`contacts.${entity}.restored`)), toastError),
    }),
    [entity, writes],
  );
}

/** `archived`: whether the record was when the delete was refused, so that archiving it does not change the text. */
type OpenDialog = { kind: "delete" } | { kind: "refused"; archived: boolean };

interface RecordActionsProps {
  entity: ContactEntity;
  id: string;
  name: string;
  archived: boolean;
}

export function RecordActions({ entity, id, name, archived }: RecordActionsProps) {
  const writes = useRecordWrites(entity, id);
  const { archive, restore } = useArchiving(entity, id);
  const navigate = useNavigate();
  const { release } = usePointForms();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setShownDialog] = useState<OpenDialog | null>(null);
  // The dialog that closes calls back with the functions of its last render: they read the current state here.
  const current = useRef<OpenDialog | null>(null);
  const setDialog = (next: OpenDialog | null) => {
    current.current = next;
    setShownDialog(next);
  };
  const deleted = useRef(false);
  const close = (kind: OpenDialog["kind"]) => (open: boolean) => {
    if (!open && current.current?.kind === kind) setDialog(null);
  };

  const remove = async () => {
    try {
      await writes.remove();
    } catch (error) {
      const reason = appErrorOf(error);
      if (reason?.kind !== "conflict" || reason.key !== `${entity}.has_linked_data`) throw error;
      setDialog({ kind: "refused", archived });
      return;
    }
    deleted.current = true;
    release();
    toast.success(t(`contacts.${entity}.deleted`));
  };

  /** Once a dialog has closed: the list after a delete, nothing if the refusal has opened, else the button. */
  const afterDialog = () => {
    if (deleted.current) void navigate({ to: ENTITY[entity].list });
    else if (current.current === null) triggerRef.current?.focus();
  };

  const refused = dialog?.kind === "refused";
  // Kept while the dialog closes.
  const refusedArchived = useRef(false);
  if (refused) refusedArchived.current = dialog.archived;

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            aria-label={t(`contacts.${entity}.actions`)}
            className={cn(ICON_BUTTON, menuOpen && ICON_BUTTON_HELD)}
          >
            <EllipsisIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {archived ? (
            <DropdownMenuItem onSelect={() => void restore()}>{t("contacts.action.restore")}</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => void archive().catch(toastError)}>
              {t("contacts.action.archive")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-destructive" onSelect={() => setDialog({ kind: "delete" })}>
            {t("contacts.action.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={dialog?.kind === "delete"}
        onOpenChange={close("delete")}
        title={t(`contacts.${entity}.delete_title`)}
        consequences={<p>{t("contacts.delete.text", { name })}</p>}
        confirmLabel={t("confirm.delete_forever")}
        onConfirm={remove}
        onReturnFocus={afterDialog}
      />
      <ConfirmDialog
        open={refused}
        onOpenChange={close("refused")}
        tone="neutral"
        title={t("contacts.delete.refused_title")}
        consequences={
          <p>
            {t(refusedArchived.current ? "contacts.delete.refused_archived" : `conflict.${entity}.has_linked_data`)}
          </p>
        }
        cancelLabel={t("a11y.close")}
        {...(!refusedArchived.current && {
          confirmLabel: t("contacts.delete.archive_instead"),
          onConfirm: archive,
        })}
        onReturnFocus={afterDialog}
      />
    </>
  );
}
