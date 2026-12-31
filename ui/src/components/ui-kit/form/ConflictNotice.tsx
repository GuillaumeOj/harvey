import { InfoIcon } from "lucide-react";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

export interface ConflictNoticeProps {
  id: string;
  message: string;
  /** What happens to the user's text. */
  held?: string;
  retryLabel: string;
  onRetry: () => void;
  disabled?: boolean;
}

/** A field changed elsewhere: the text is kept, with a retry. */
export function ConflictNotice({ id, message, held, retryLabel, onRetry, disabled }: ConflictNoticeProps) {
  return (
    <div id={id} className="flex gap-2 rounded-(--rayon-petit) bg-statut-attention-fond px-2.5 py-2">
      <InfoIcon className={cn(ICON_14, "mt-0.5 text-statut-attention")} strokeWidth={1.5} aria-hidden="true" />
      <div className="min-w-0">
        <p role="alert" className="etiquette text-texte-principal">
          {message}
        </p>
        <p className="etiquette flex flex-wrap gap-x-6 text-texte-secondaire">
          {held && <span>{held}</span>}
          <button
            type="button"
            disabled={disabled}
            onClick={onRetry}
            className="etiquette text-marque-primaire underline disabled:opacity-50"
          >
            {retryLabel}
          </button>
        </p>
      </div>
    </div>
  );
}
