/** « Épingler » in the header of a matter (#74 decision 14). An archived matter cannot be pinned. */
import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { Pin } from "lucide-react";
import { useRef, useState } from "react";
import { toastError } from "@/components/ui-kit";
import { Tip } from "@/components/ui-kit/Tip";
import { t } from "@/i18n";
import { ICON, ICON_BUTTON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { setMatterPinned } from "../writes";
import { type MatterProps, registerMatterHeaderSlot } from "./registry";

function PinButton({ matter }: MatterProps) {
  const client = useQueryClient();
  /** What was last asked for, until it is stored or refused: the button answers at once. */
  const [wanted, setWanted] = useState<boolean>();
  const asked = useRef(0);
  if (matter.archived_at !== null) return null;
  const pinned = wanted ?? matter.pinned;
  const name = t(pinned ? "matters.unpin" : "matters.pin");

  const toggle = () => {
    const mine = ++asked.current;
    setWanted(!pinned);
    void setMatterPinned(client, matter.id, !pinned)
      .catch(toastError)
      .finally(() => {
        // After the cache has told the page: else the button shows the state from before the write meanwhile.
        notifyManager.schedule(() => {
          if (mine === asked.current) setWanted(undefined);
        });
      });
  };

  return (
    <Tip text={name}>
      <button
        type="button"
        aria-label={name}
        onClick={toggle}
        className={cn(ICON_BUTTON, pinned && "text-primary hover:text-primary active:text-primary")}
      >
        <Pin className={cn(ICON, pinned && "fill-current")} aria-hidden="true" />
      </button>
    </Tip>
  );
}

export const registerPinButton = (): (() => void) => registerMatterHeaderSlot("pin", PinButton);
