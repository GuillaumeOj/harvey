/**
 * The mention chip (spec §3.14, ui-notes « Chips »): type icon + label, no `@`. The label is the resolved current one
 * (`Present`), else the stored snapshot (unknown, pending, error); archived and deleted have their own look, and a
 * deleted target never shows its old label. Click (edit and read-only) opens the entity. Never logs.
 */
import { Archive, Building2, FolderOpen, User } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { harveyFr } from "../locale/fr";
import type { HarveyEditor } from "../schema";
import { openMention } from "./open-mention";
import type { MentionEntity } from "./provider";
import { useMentionResolution } from "./resolution";
import { useChipSelection } from "./useChipSelection";

const ICONS = { person: User, company: Building2, matter: FolderOpen } as const;

export type MentionChipProps = {
  entity: MentionEntity;
  id: string;
  label: string;
  editor: HarveyEditor;
  getPos: () => number | undefined;
};

export function MentionChip({ entity, id, label, editor, getPos }: MentionChipProps) {
  const t = harveyFr.mentions;
  const resolution = useMentionResolution({ entity, id });
  const selection = useChipSelection(editor, getPos);
  const [hover, setHover] = useState(false);

  const deleted = resolution.status === "deleted";
  const archived = resolution.status === "present" && resolution.archived;
  const shown = resolution.status === "present" ? resolution.label : label;
  const type = t.types[entity];
  const Icon = archived ? Archive : ICONS[entity];

  const open = () => void openMention({ entity, id });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") open();
  };

  if (deleted) {
    return (
      <span
        className="harvey-chip"
        data-chip="mention"
        data-state="deleted"
        data-selection={selection ?? undefined}
        data-entity={entity}
      >
        {t.deleted}
      </span>
    );
  }

  return (
    <TooltipProvider>
      <Tooltip open={hover || selection === "node"} onOpenChange={setHover}>
        <TooltipTrigger asChild>
          {/* biome-ignore lint/a11y/useSemanticElements: an atom inside contenteditable text cannot be an <a>; VoiceOver reads « lien » */}
          {/* biome-ignore lint/a11y/useFocusableInteractive: the editor keeps the DOM focus; the chip is reached by node selection */}
          <span
            className="harvey-chip"
            data-chip="mention"
            data-state={archived ? "archived" : "normal"}
            data-selection={selection ?? undefined}
            data-entity={entity}
            role="link"
            aria-label={t.chipName(shown, type, archived)}
            onClick={open}
            onKeyDown={onKeyDown}
          >
            <Icon className="harvey-chip-icon" aria-hidden="true" />
            <span className="harvey-chip-label">{shown}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent aria-hidden="true">{t.chipTooltip(type, archived)}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
