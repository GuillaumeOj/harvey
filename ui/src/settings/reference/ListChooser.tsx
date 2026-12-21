import { useId } from "react";
import type { RefList } from "@/bindings";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { t } from "@/i18n";
import { LIST_ORDER, listDescription, listName, REF_LISTS } from "./model";

const GROUPS = [
  { key: "status", title: "ref.group.status" },
  { key: "other", title: "ref.group.other_lists" },
] as const;

/** « Liste »: the 13 lists in a grouped select, the chosen list's description under it (ux §2.1, D1, D2). */
export function ListChooser({ value, onChange }: { value: RefList; onChange: (list: RefList) => void }) {
  const id = useId();
  const descriptionId = `${id}-description`;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="libelle text-foreground">
        {t("ref.chooser.label")}
      </Label>
      <Select value={value} onValueChange={(next) => onChange(next as RefList)}>
        <SelectTrigger id={id} aria-describedby={descriptionId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-80">
          {GROUPS.map((group) => (
            <SelectGroup key={group.key}>
              <SelectLabel>{t(group.title)}</SelectLabel>
              {LIST_ORDER.filter((list) => REF_LISTS[list].group === group.key).map((list) => (
                <SelectItem key={list} value={list}>
                  {listName(list)}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      <p id={descriptionId} className="corps text-muted-foreground">
        {listDescription(value)}
      </p>
    </div>
  );
}
