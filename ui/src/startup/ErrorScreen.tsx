import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

type Copy = { title: string; body: string };

const fallback: Copy = {
  title: "Harvey ne peut pas démarrer",
  body: "Une erreur inattendue est survenue. Relancez Harvey.",
};

const copies: Record<string, Copy> = {
  schema_mismatch: {
    title: "Version de Harvey trop ancienne",
    body: "Cette base de données a été créée par une version plus récente de Harvey. Mettez Harvey à jour.",
  },
  migration_failed: {
    title: "Mise à jour impossible",
    body: "La mise à jour de la base de données a échoué. Vos données n’ont pas été modifiées. Harvey ne peut pas démarrer.",
  },
  maintenance: {
    title: "Harvey est en maintenance",
    body: "Une opération de maintenance est en cours. Relancez Harvey dans un instant.",
  },
  storage: {
    title: "Base de données inaccessible",
    body: "Harvey ne parvient pas à ouvrir ses données. Vérifiez l’espace disque et les droits d’accès, puis relancez Harvey.",
  },
  internal: fallback,
};

export function copyFor(kind: string): Copy {
  return (Object.hasOwn(copies, kind) ? copies[kind] : undefined) ?? fallback;
}

/** Blocking startup error. The kind only selects the copy; it is never shown. `onQuit` closes the app. */
export function ErrorScreen({ kind, onQuit }: { kind: string; onQuit: () => void }) {
  const { title, body } = copyFor(kind);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return (
    <main className="flex min-h-screen w-full flex-col items-center justify-center bg-background p-8">
      <div role="alert" className="flex w-full max-w-120 flex-col items-center gap-8 text-center">
        <div className="flex flex-col gap-3">
          <h1 className="titre-page text-foreground">{title}</h1>
          <p className="corps text-muted-foreground">{body}</p>
        </div>
        <Button ref={button} type="button" className="focus-visible:ring-ring" onClick={onQuit}>
          Quitter
        </Button>
      </div>
    </main>
  );
}
