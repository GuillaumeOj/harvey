/** The points of one kind: their rows, reordered by pointer or keyboard, and the form of one of them. */
import { useQueryClient } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ContactPointKind } from "@/bindings";
import { toast, useAnnounce } from "@/components/ui-kit";
import { moveTo, sameMembers } from "@/components/ui-kit/reorder";
import { useRowReorder } from "@/components/ui-kit/useRowReorder";
import { t } from "@/i18n";
import { formatAppError } from "@/lib/errors";
import {
  type ContactPoint,
  HEAD_OFFICE,
  headOfficeOf,
  moveContactPoint,
  setPrimaryContactPoint,
} from "../../contactPoints";
import type { RecordRef } from "../../keys";
import { PointForm } from "./PointForm";
import { PointRow } from "./PointRow";
import { KIND, valueText } from "./pointText";
import { usePointForms } from "./usePointForms";
import { useRemovePoint } from "./useRemovePoint";

export interface GoneRow {
  id: string;
  kind: ContactPointKind;
  index: number;
}

interface PointGroupProps {
  recordRef: RecordRef;
  kind: ContactPointKind;
  /** The points of the group, without a company's head office. */
  points: readonly ContactPoint[];
  /** The point being edited, no longer among `points`. */
  gone: GoneRow | null;
  /** Every point of the record. */
  all: readonly ContactPoint[];
}

export function PointGroup({ recordRef, kind, points, gone, all }: PointGroupProps) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const { open, show, focusAfter } = usePointForms();
  const removePoint = useRemovePoint(recordRef);
  const titleId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const byId = new Map(points.map((point) => [point.id, point]));
  const stored = points.map((point) => point.id);

  /** The order just asked for, shown until it is stored. */
  const [asked, setAsked] = useState<readonly string[] | null>(null);
  const ids = asked && sameMembers(asked, stored) ? asked : stored;

  // Moving a row in the DOM drops the focus of its handle: it is given back, unless the user has moved it.
  const keepHandle = useRef<string | null>(null);
  const rowOf = (id: string) => listRef.current?.querySelector(`[data-point-row="${CSS.escape(id)}"]`);
  useLayoutEffect(() => {
    if (keepHandle.current === null) return;
    if (document.activeElement === document.body) {
      rowOf(keepHandle.current)?.querySelector<HTMLElement>("[data-point-handle]")?.focus();
    }
    // Put down where it was, or stored: no row moves any more.
    if (asked === null) keepHandle.current = null;
  });

  const reorder = useRowReorder({
    ids,
    listName: t(KIND[kind].group),
    labelOf: (id) => {
      const point = byId.get(id);
      return point && valueText(point);
    },
    containerRef: listRef,
    rowsRef: listRef,
    rowElement: rowOf,
    onKeyboardDrop: (id) => {
      keepHandle.current = id;
    },
    onReorder: (id, order) => {
      setAsked(order);
      moveContactPoint(client, recordRef, id, order.indexOf(id))
        .catch((error) => {
          announce(t("ref.reorder.failed"));
          toast.error(formatAppError(error));
        })
        .then(() =>
          // After the query's own notification, or the old order would show in between.
          // A newer order asked for meanwhile stays.
          setTimeout(() => setAsked((current) => (current === order ? null : current)), 0),
        );
    },
  });
  const { drag } = reorder;

  const makePrimary = (point: ContactPoint) =>
    setPrimaryContactPoint(client, recordRef, point.id).then(
      () => announce(t("contacts.point.primary_announce", { value: valueText(point) })),
      (error) => void toast.error(formatAppError(error)),
    );

  const remove = (id: string, row: Element | null) => {
    const at = ids.indexOf(id);
    const next = ids[at + 1] ?? ids[at - 1];
    removePoint(id, () => focusAfter(next ? `edit:${next}` : "add", row));
  };

  const adding = open === `add:${kind}`;
  const editing = open?.startsWith("edit:") ? open.slice("edit:".length) : null;
  const form = (id: string) => (
    <PointForm
      recordRef={recordRef}
      kind={kind}
      stored={all.find((point) => point.id === id)}
      onClosed={(saved) => {
        const becomesHead =
          recordRef.entity === "company" && kind === "address" && saved?.label === HEAD_OFFICE && !headOfficeOf(all);
        if (becomesHead) focusAfter("head:edit");
        else focusAfter(byId.has(id) && !saved?.added ? `edit:${id}` : "add");
      }}
    />
  );
  const shown = gone ? moveTo(ids, gone.id, gone.index) : ids;
  return (
    <div>
      <h3 id={titleId} className="corps-fort px-2 text-foreground">
        {t(KIND[kind].group)}
      </h3>
      <ul ref={listRef} aria-labelledby={titleId} className="relative flex flex-col">
        {shown.map((id) => {
          // The held row moves by `order`, so that the DOM, and the focus, stay put until it is dropped.
          const order = drag?.mode === "keyboard" ? drag.order.indexOf(id) : undefined;
          if (editing === id) {
            return (
              <li key={id} data-point-row={id} style={{ order }} className="py-1">
                {form(id)}
              </li>
            );
          }
          const point = byId.get(id);
          if (!point) return null;
          const held = drag?.id === id;
          return (
            <PointRow
              key={id}
              point={point}
              picked={held}
              lift={held && drag.mode === "pointer" ? drag.lift : null}
              style={{ order }}
              handle={
                ids.length > 1
                  ? {
                      picked: held,
                      onKeyDown: (event) => reorder.onKeyDown(id, event),
                      onPointerDown: (event) => reorder.onPointerDown(id, event),
                      onBlur: () => reorder.onBlur(id),
                    }
                  : null
              }
              onEdit={() => show(`edit:${id}`)}
              onMakePrimary={() => void makePrimary(point)}
              onRemove={(row) => remove(id, row)}
            />
          );
        })}
        {drag?.mode === "pointer" && drag.indicator !== null && (
          <li
            aria-hidden="true"
            data-drop-indicator
            style={{ top: drag.indicator - 1 }}
            className="pointer-events-none absolute right-1.5 left-1.5 z-20 h-0.5 bg-primary before:absolute before:-top-0.5 before:-left-0.5 before:size-1.5 before:rounded-full before:bg-primary"
          />
        )}
      </ul>
      {adding && (
        <div className="py-1">
          <PointForm
            recordRef={recordRef}
            kind={kind}
            stored={undefined}
            firstOfKind={!all.some((point) => point.kind === kind)}
            onClosed={() => focusAfter("add")}
          />
        </div>
      )}
    </div>
  );
}
