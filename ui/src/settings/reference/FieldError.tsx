import { CircleAlertIcon } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

/** A message under a field or a row (ux §5.8): `role="alert"`, the « Erreur : » prefix for screen readers only. */
export function FieldError({ id, message, band = false }: { id?: string; message: string; band?: boolean }) {
  return (
    <p
      id={id}
      role="alert"
      className={cn(
        "corps flex items-start gap-1.5 text-destructive",
        band ? "bg-statut-erreur-fond px-3 py-2" : "mt-1",
      )}
    >
      <CircleAlertIcon className="mt-0.5 size-[1rem] shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span>
        <span className="sr-only">{`${t("form.error_prefix")} `}</span>
        {message}
      </span>
    </p>
  );
}
