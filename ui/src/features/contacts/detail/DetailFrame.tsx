/** The page of a person, a company or a client (contacts-ux.md §2, clients-ux.md §7.1): name, actions, then sections. */
import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { SettingGroup } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import type { IpcError } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { type DeletableKind, RECORD } from "./entity";
import { ArchivedPill } from "./pills";
import { RecordActions } from "./RecordActions";
import { RecordFrame } from "./RecordFrame";
import { SkeletonRows } from "./SkeletonRows";

interface DetailFrameProps<R extends { archived_at: string | null }> {
  /** Its words and its section. */
  kind: DeletableKind;
  id: string;
  query: UseQueryResult<R, IpcError>;
  nameOf: (record: R) => string;
  /** `⌘N`; without it, the quick-create modal of the kind. */
  onNew?: (() => void) | undefined;
  /** The parts of the line under the name; the absent ones are left out. */
  subtitleOf?: (record: R) => (string | null | undefined)[];
  /** What the header has under the name, in place of a plain line. */
  headerOf?: (record: R) => ReactNode;
  /** The buttons before the « … » menu. */
  actions?: ReactNode;
  /** The confirmation of the hard delete. */
  deleteTextOf?: (record: R) => MessageKey;
  /** What follows the header; `undefined` while the record loads. */
  children: (record: R | undefined) => ReactNode;
}

/** The sections shown while a record loads, with their number of lines. */
export function SectionSkeletons({ sections }: { sections: readonly (readonly [title: MessageKey, rows: number])[] }) {
  return sections.map(([title, rows]) => (
    <SettingGroup key={title} title={t(title)} divided={false} spaced={false}>
      <SkeletonRows count={rows} />
    </SettingGroup>
  ));
}

export function DetailFrame<R extends { archived_at: string | null }>({
  kind,
  id,
  query,
  nameOf,
  onNew,
  subtitleOf,
  headerOf,
  actions,
  deleteTextOf,
  children,
}: DetailFrameProps<R>) {
  const { feminine } = RECORD[kind];
  return (
    <RecordFrame
      kind={kind}
      id={id}
      query={query}
      {...(onNew && { onNew })}
      header={({ record, loading, archived, heading, placeholder }) => {
        const subtitle = record && subtitleOf ? subtitleOf(record).filter(Boolean).join(" · ") : "";
        return (
          <>
            {/* The buttons go under the name when they do not fit beside it. */}
            <div className="flex flex-wrap items-start gap-2">
              {/* « Archivée » follows the name, under it once the name takes the whole line. */}
              <div className="flex min-w-0 flex-1 basis-60 flex-wrap items-center gap-x-3 gap-y-1">
                {/* The same element from loading to loaded: it keeps the focus the navigation gave it. */}
                <h1
                  {...heading}
                  className={cn("titre-page min-w-0 wrap-anywhere text-foreground outline-none", loading && "flex-1")}
                >
                  {record ? nameOf(record) : placeholder}
                </h1>
                {archived !== null && <ArchivedPill feminine={feminine} />}
              </div>
              {record && (
                <div className="flex min-h-(--coque-controle) max-w-full flex-wrap items-center gap-2">
                  {actions}
                  <RecordActions
                    kind={kind}
                    id={id}
                    name={nameOf(record)}
                    archived={archived !== null}
                    deleteText={deleteTextOf?.(record)}
                  />
                </div>
              )}
            </div>
            {subtitle && <p className="corps mt-1 wrap-anywhere text-muted-foreground">{subtitle}</p>}
            {record && headerOf?.(record)}
          </>
        );
      }}
    >
      {children}
    </RecordFrame>
  );
}
