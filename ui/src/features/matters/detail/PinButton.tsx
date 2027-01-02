/** « Épingler » in the header of a matter (#74 decision 14). An archived matter cannot be pinned. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pin } from "lucide-react";
import { toastError } from "@/components/ui-kit";
import { Tip } from "@/components/ui-kit/Tip";
import { t } from "@/i18n";
import { ICON, ICON_BUTTON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { setMatterPinned } from "../writes";
import { type MatterProps, registerMatterHeaderSlot } from "./registry";

function PinButton({ matter }: MatterProps) {
  const client = useQueryClient();
  // No scope of its own: `setMatterPinned` queues in the matter's, and would wait for this one for ever.
  const write = useMutation({
    mutationFn: (pinned: boolean) => setMatterPinned(client, matter.id, pinned),
    onError: toastError,
  });
  if (matter.archived_at !== null) return null;
  // The last choice until it is stored or refused: the button answers at once.
  const pinned = write.isPending ? write.variables : matter.pinned;
  const name = t(pinned ? "matters.unpin" : "matters.pin");

  return (
    <Tip text={name}>
      <button
        type="button"
        aria-label={name}
        onClick={() => write.mutate(!pinned)}
        className={cn(ICON_BUTTON, pinned && "text-primary hover:text-primary active:text-primary")}
      >
        <Pin className={cn(ICON, pinned && "fill-current")} aria-hidden="true" />
      </button>
    </Tip>
  );
}

export const registerPinButton = (): (() => void) => registerMatterHeaderSlot("pin", PinButton);
