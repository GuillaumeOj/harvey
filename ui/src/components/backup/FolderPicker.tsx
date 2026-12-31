import { CloudIcon, FolderIcon, HardDriveIcon, InfoIcon, type LucideIcon } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { BackupFolderLocation } from "@/bindings";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import type { BackupCommands } from "@/lib/backup/commands";
import { backupErrorMessage } from "@/lib/backup/messages";
import type { BackupStatus } from "@/lib/backup/status";
import { ICON, ICON_SLOT } from "@/lib/controlClasses";
import { appErrorOf } from "@/lib/errors";
import { useLostFocus } from "@/lib/focus";
import { unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { ErrorLine, ROW, ROW_BUTTON, SMALL } from "./lines";

const MENU_ITEM =
  "py-[0.375rem] focus:bg-marque-primaire-teinte focus:text-marque-primaire-teinte-texte aria-disabled:focus:bg-surface-separateur aria-disabled:focus:text-foreground";

function OptionCard({
  location,
  icon: Icon,
  hint,
  unavailable = false,
  inert,
  disabled,
  buttonRef,
  onPick,
  heading: Title,
}: {
  heading: "h2" | "h3";
  location: BackupFolderLocation;
  icon: LucideIcon;
  hint?: string;
  unavailable?: boolean;
  /** The panel is open. */
  inert: boolean;
  disabled: boolean;
  buttonRef: Ref<HTMLButtonElement>;
  onPick: () => void;
}) {
  const hintId = useId();
  return (
    // Four lines shared by the two cards, so that both buttons sit on the same one.
    <div className="row-span-4 grid grid-rows-subgrid content-start gap-y-3 rounded-(--rayon-moyen) border border-border bg-card p-4 text-foreground @max-[25.5rem]:flex @max-[25.5rem]:flex-col">
      <Title className="corps-fort flex items-center gap-2">
        <Icon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
        {t(`backup.folder.${location}.title`)}
      </Title>
      <p className="corps">{t(`backup.folder.${location}.body`)}</p>
      <Button
        ref={buttonRef}
        variant="outline"
        className={cn(SECONDARY_BUTTON, WRAPPING_BUTTON, "w-full")}
        disabled={disabled}
        aria-disabled={unavailable || inert || undefined}
        aria-describedby={hint ? hintId : undefined}
        onClick={() => unavailable || onPick()}
      >
        {t(`backup.folder.${location}.button`)}
      </Button>
      {hint && (
        <p id={hintId} className={cn(SMALL, "text-muted-foreground")}>
          {hint}
        </p>
      )}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className={cn(ROW, "flex items-start gap-2")}>
      <span className={ICON_SLOT}>
        <InfoIcon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <p className="corps min-w-0 text-foreground">{children}</p>
    </div>
  );
}

export interface FolderPickerProps {
  status: Pick<BackupStatus, "folder" | "icloud_available">;
  /** When `status` was read: the new folder's name comes with the read that follows the choice. */
  readAt: number;
  pickFolder: BackupCommands["pickFolder"];
  announce: (message: string) => void;
  /** A folder was chosen: the caller starts its first backup. */
  onChosen: () => void;
  /** The database is in maintenance. */
  onMaintenance?: () => void;
  disabled?: boolean;
  /** The level of the two choices' titles, under the host's. */
  heading?: "h2" | "h3";
}

/** The backup folder: two equal choices, then the folder with « Changer… » (backup-ux.md §3.1). For both windows. */
export function FolderPicker({
  status,
  readAt,
  pickFolder,
  announce,
  onChosen,
  onMaintenance,
  disabled = false,
  heading = "h3",
}: FolderPickerProps) {
  const { folder, icloud_available: icloud } = status;
  const [picking, setPicking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moved, setMoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const icloudRef = useRef<HTMLButtonElement>(null);
  const otherRef = useRef<HTMLButtonElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const errorId = useId();
  const hintId = useId();
  const lostFocus = useLostFocus(root);
  const toAnnounce = useRef(false);

  const pick = async (location: BackupFolderLocation) => {
    if (picking) return;
    setPicking(true);
    setError(null);
    try {
      const choice = await unwrap(pickFolder(location));
      if (choice.kind === "chosen") {
        toAnnounce.current = true;
        setMoved(choice.moved);
        onChosen();
      }
    } catch (reason) {
      if (appErrorOf(reason)?.kind === "maintenance" && onMaintenance) onMaintenance();
      else setError(backupErrorMessage(reason, "folder"));
    } finally {
      setPicking(false);
      // WebKit does not focus a clicked button, and may not give the focus back after the native panel.
      if (document.activeElement === document.body) {
        (changeRef.current ?? (location === "icloud" ? icloudRef : otherRef).current)?.focus();
      }
    }
  };

  // The cards gave way to the folder, and the focused button went with them.
  useLayoutEffect(() => {
    if (lostFocus()) changeRef.current?.focus();
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: said at the first read after the choice.
  useEffect(() => {
    if (!toAnnounce.current || !folder) return;
    toAnnounce.current = false;
    announce(t("backup.folder.announce", { name: folder.name, kind: t(`backup.folder.kind.${folder.kind}`) }));
  }, [readAt]);

  if (!folder) {
    return (
      <div ref={root} className="@container">
        <div className="grid grid-cols-2 gap-x-3 @max-[25.5rem]:flex @max-[25.5rem]:flex-col @max-[25.5rem]:gap-3">
          <OptionCard
            heading={heading}
            location="icloud"
            icon={CloudIcon}
            hint={t(icloud ? "backup.folder.icloud.hint" : "backup.folder.icloud.unavailable")}
            unavailable={!icloud}
            inert={picking}
            disabled={disabled}
            buttonRef={icloudRef}
            onPick={() => void pick("icloud")}
          />
          <OptionCard
            heading={heading}
            location="other"
            icon={HardDriveIcon}
            inert={picking}
            disabled={disabled}
            buttonRef={otherRef}
            onPick={() => void pick("other")}
          />
        </div>
        {error && <ErrorLine className="mt-2">{error}</ErrorLine>}
      </div>
    );
  }

  return (
    <div ref={root} className="@container divide-y divide-border rounded-(--rayon-moyen) border border-border bg-card">
      <div className={cn(ROW, "flex items-start gap-2")}>
        <span className={ICON_SLOT}>
          <FolderIcon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 @max-[18rem]:basis-full">
            <p className="corps-fort truncate text-foreground" title={folder.name}>
              {folder.name}
            </p>
            <p className={cn(SMALL, "mt-0.5 text-muted-foreground")}>{t(`backup.folder.kind.${folder.kind}`)}</p>
          </div>
          <DropdownMenu open={menuOpen} onOpenChange={(open) => setMenuOpen(open && !picking)}>
            <DropdownMenuTrigger asChild>
              <Button
                ref={changeRef}
                variant="outline"
                className={cn(SECONDARY_BUTTON, ROW_BUTTON)}
                disabled={disabled}
                aria-disabled={picking || undefined}
                aria-describedby={error ? errorId : undefined}
              >
                {t("backup.folder.change")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[15.5rem] max-w-[calc(100vw-1rem)]">
              <DropdownMenuItem
                className={cn(MENU_ITEM, !icloud && "flex-col items-start gap-0.5")}
                aria-disabled={!icloud || undefined}
                aria-describedby={icloud ? undefined : hintId}
                onSelect={(event) => {
                  if (!icloud) return event.preventDefault();
                  void pick("icloud");
                }}
              >
                <span className={cn(!icloud && "opacity-50")}>{t("backup.folder.change_icloud")}</span>
                {!icloud && (
                  <span id={hintId} className={cn(SMALL, "text-muted-foreground")}>
                    {t("backup.folder.icloud.unavailable")}
                  </span>
                )}
              </DropdownMenuItem>
              <DropdownMenuItem className={MENU_ITEM} onSelect={() => void pick("other")}>
                {t("backup.folder.change_other")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {error && (
        <div className={ROW}>
          <ErrorLine id={errorId}>{error}</ErrorLine>
        </div>
      )}
      {folder.kind === "local" && <Note>{t("backup.folder.local_note")}</Note>}
      {moved && <Note>{t("backup.folder.moved_note")}</Note>}
    </div>
  );
}
