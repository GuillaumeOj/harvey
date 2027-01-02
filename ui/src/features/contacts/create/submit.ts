/** What both quick-create modals share (contacts-ux.md §9). */

import { appErrorOf } from "@/lib/errors";
import { IpcError } from "@/lib/ipc";
import { type ContactPointInput, parsePointField } from "../contactPoints";

const POINT_FIELDS = ["email", "phone"] as const;

/** The typed email and phone, as the primary points of their kind. */
export function primaryPoints(values: { email: string; phone: string }): ContactPointInput[] {
  return POINT_FIELDS.flatMap((kind) => {
    const value = values[kind];
    return value === "" ? [] : [{ kind, value, is_primary: true }];
  });
}

/** An error on `contact_points.<i>.value` is put on the field of the point sent at that index. */
export function onFormField(error: unknown, points: readonly ContactPointInput[]): unknown {
  const appError = appErrorOf(error);
  if (appError?.kind !== "validation") return error;
  const at = parsePointField(appError.field);
  const kind = at?.field === "value" ? points[at.index]?.kind : undefined;
  return kind ? new IpcError({ ...appError, field: kind }) : error;
}

/** The refusal of a contact created with something else, put on its field under `prefix` (`new_person`). */
export function underPrefix(error: unknown, prefix: string, points: readonly ContactPointInput[]): unknown {
  const mapped = appErrorOf(onFormField(error, points));
  return mapped?.kind === "validation" ? new IpcError({ ...mapped, field: `${prefix}.${mapped.field}` }) : error;
}

/** The filled fields only. */
export function filled<K extends string>(values: Record<K, string>): Partial<Record<K, string>> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== "")) as Partial<Record<K, string>>;
}
