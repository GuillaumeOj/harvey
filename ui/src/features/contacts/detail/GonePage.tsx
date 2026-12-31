/** « Élément supprimé »: the page of a record that no longer exists, with its unsaved notes if there are any. */
import { Link } from "@tanstack/react-router";
import { FileQuestion } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PageBlock } from "@/app/shell/pages";
import { AutosaveNotice } from "@/components/editor/autosave/AutosaveNotice";
import { discardSession, heldSession } from "@/components/editor/autosave/registry";
import type { AutosaveSession } from "@/components/editor/autosave/session";
import { buttonVariants } from "@/components/ui/button";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { type ContactEntity, scopeId } from "../keys";
import { ENTITY } from "./entity";

export function GonePage({ entity, id }: { entity: ContactEntity; id: string }) {
  const { title, list, back } = ENTITY[entity];
  const key = scopeId({ entity, id });
  const rootRef = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<AutosaveSession>();
  const focusHeading = () => rootRef.current?.querySelector("h1")?.focus();

  // It can take the place of the record's page, without a navigation to move the focus.
  useEffect(focusHeading, []);

  // Read in an effect: the notes editor this page replaces has let its session go by then, kept only if unsaved.
  // Leaving this page gives those notes up, so that nothing raises them again, not even a quit.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    setSession(heldSession(key));
    return () => {
      shown.current = false;
      // StrictMode shows the page again at once.
      queueMicrotask(() => {
        if (!shown.current) discardSession(key);
      });
    };
  }, [key]);

  return (
    <div ref={rootRef} className="flex min-h-full flex-col *:flex-1">
      <PageBlock
        icon={FileQuestion}
        title={t("contacts.gone.title")}
        windowTitle={t(title)}
        footer={
          session && (
            <UnsavedNotes
              session={session}
              onDismiss={() => {
                discardSession(key);
                setSession(undefined);
                focusHeading();
              }}
            />
          )
        }
      >
        <p className="corps mt-3 text-muted-foreground">{t("contacts.gone.text")}</p>
        <Link to={list} className={cn(buttonVariants(), "mt-6 focus-visible:ring-0", FOCUS_RING)}>
          {t(back)}
        </Link>
      </PageBlock>
    </div>
  );
}

function UnsavedNotes({ session, onDismiss }: { session: AutosaveSession; onDismiss: () => void }) {
  const { notice } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  // Until the server has refused the last save, there is nothing to say.
  return (
    <AutosaveNotice
      notice={notice?.kind === "deleted" ? notice : null}
      onCopy={() => session.copyLocalVersion()}
      onDismiss={onDismiss}
    />
  );
}
