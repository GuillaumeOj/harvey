import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";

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
    <main
      data-tauri-drag-region
      className="flex min-h-screen w-full flex-col items-center justify-center bg-background p-8"
    >
      <div role="alert" className="flex w-full max-w-120 flex-col items-center gap-8 text-center">
        <div className="flex flex-col gap-3">
          <h1 className="titre-page text-foreground">{title}</h1>
          <p className="corps text-muted-foreground">{body}</p>
        </div>
        <Button ref={button} type="button" className="focus-visible:ring-ring" onClick={onQuit}>
          {t("startup.quit")}
        </Button>
      </div>
    </main>
  );
}
