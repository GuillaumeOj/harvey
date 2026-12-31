import { lazy, Suspense } from "react";
import { t } from "@/i18n";
import type { ContactEntity, Records } from "../keys";
import { SkeletonRows } from "./SkeletonRows";

/** The editor is large and no other page of the window has one: it is not loaded with the app. */
const load = () => import("./NotesSection");
const NotesSection = lazy(load);

/** Starts the loading beside that of the record. A failure is for `NotesSection` to meet. */
export const preloadNotes = () => void load().catch(() => {});

export function Notes({
  entity,
  record,
  name,
}: {
  entity: ContactEntity;
  record: Records[ContactEntity];
  name: string;
}) {
  return (
    <section className="contacts-notes relative">
      {/* Beside the editor's status row, which is part of the focus mode's layer. */}
      <h2 className="legende absolute top-0 left-0 flex h-7 items-center text-muted-foreground uppercase">
        {t("contacts.group.notes")}
      </h2>
      <Suspense
        fallback={
          <div className="mt-9 min-h-48 rounded-(--rayon-moyen) border border-border bg-card">
            <SkeletonRows count={3} />
          </div>
        }
      >
        <NotesSection entity={entity} record={record} name={name} />
      </Suspense>
    </section>
  );
}
