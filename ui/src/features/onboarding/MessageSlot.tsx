import { CircleAlertIcon, InfoIcon } from "lucide-react";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

export interface SlotMessage {
  kind: "error" | "conflict";
  title: string;
  detail: string;
}

/**
 * The one message slot above the actions (D19): a failed save (error tint) or a conflict (attention tint). Announced
 * once by `role="alert"`; no button of its own, the primary action is the retry.
 */
export function MessageSlot({ message }: { message: SlotMessage }) {
  const error = message.kind === "error";
  const Icon = error ? CircleAlertIcon : InfoIcon;
  return (
    <div
      role="alert"
      className={cn(
        "flex gap-3 rounded-(--rayon-moyen) border px-4 py-3",
        error ? "border-statut-erreur bg-statut-erreur-fond" : "border-statut-attention bg-statut-attention-fond",
      )}
    >
      <Icon
        className={cn(ICON, "mt-0.5", error ? "text-statut-erreur" : "text-statut-attention")}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <div className="flex flex-col gap-0.5">
        <p className="corps-fort text-texte-principal">{message.title}</p>
        <p className="corps text-texte-secondaire">{message.detail}</p>
      </div>
    </div>
  );
}
