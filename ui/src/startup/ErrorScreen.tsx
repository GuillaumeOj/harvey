import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { MessageScreen } from "./MessageScreen";

type Copy = { title: string; body: string };

const KINDS = ["schema_mismatch", "migration_failed", "maintenance", "storage"] as const;

function copyOf(kind: "internal" | (typeof KINDS)[number]): Copy {
  return { title: t(`startup.error.${kind}.title`), body: t(`startup.error.${kind}.body`) };
}

/** The screen copy for an `AppError` kind; unknown kinds (and `internal`) get the generic one. */
export function copyFor(kind: string): Copy {
  return copyOf((KINDS as readonly string[]).includes(kind) ? (kind as (typeof KINDS)[number]) : "internal");
}

/** Blocking startup error. The kind only selects the copy; it is never shown. `onQuit` closes the app. */
export function ErrorScreen({ kind, onQuit }: { kind: string; onQuit: () => void }) {
  const { title, body } = copyFor(kind);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return (
    <MessageScreen title={title} body={body} alert>
      <Button ref={button} type="button" className="focus-visible:ring-ring" onClick={onQuit}>
        {t("startup.quit")}
      </Button>
    </MessageScreen>
  );
}
