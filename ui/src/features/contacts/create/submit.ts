/** What both quick-create modals share (contacts-ux.md §9). */

import { appErrorOf } from "@/lib/errors";
import { IpcError } from "@/lib/ipc";
import type { ContactPointInput } from "../contactPoints";

const POINT_FIELDS = ["email", "phone"] as const;

/** The typed email and phone, as the primary points of their kind. */
export function primaryPoints(values: { email: string; phone: string }): ContactPointInput[] {
  return POINT_FIELDS.flatMap((kind) => {
    const value = values[kind].trim();
    return value === "" ? [] : [{ kind, value, is_primary: true }];
  });
}

/** An error on `contact_points.<i>.value` is put on the field of the point sent at that index. */
export function onFormField(error: unknown, points: readonly ContactPointInput[]): unknown {
  const appError = appErrorOf(error);
  if (appError?.kind !== "validation") return error;
  const index = /^contact_points\.(\d+)\.value$/.exec(appError.field)?.[1];
  const kind = index === undefined ? undefined : points[Number(index)]?.kind;
  return kind ? new IpcError({ ...appError, field: kind }) : error;
}

/** The new page's heading, once the modal is gone. */
export const focusPageHeading = (): void => document.querySelector<HTMLElement>("main h1")?.focus();

/** The typed text of the filled fields only. */
export function filled<K extends string>(values: Record<K, string>): Partial<Record<K, string>> {
  return Object.fromEntries(
    Object.entries<string>(values).flatMap(([key, value]) => (value.trim() === "" ? [] : [[key, value.trim()]])),
  ) as Partial<Record<K, string>>;
}
