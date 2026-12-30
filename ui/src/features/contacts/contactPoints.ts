/**
 * Contact-point operations (spec #58 decision 17). The pure functions turn the latest stored list into the whole list
 * to send; `…ContactPoint` below apply them to the list stored when the write starts.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { ContactPoint_Serialize, ContactPointInput_Deserialize } from "@/bindings";
import { IpcError } from "@/lib/ipc";
import { ChangedElsewhere } from "./errors";
import type { ContactEntity, RecordRef } from "./keys";
import { writeRecord } from "./writes";

export type ContactPoint = ContactPoint_Serialize;
export type ContactPointInput = ContactPointInput_Deserialize;
/** What a form holds: a point without its id. */
export type ContactPointValues = Omit<ContactPointInput, "id">;
/** A removed point as it was stored, to put it back. */
export type Removed = { point: ContactPoint; index: number };

const toInput = (point: ContactPoint): ContactPointInput => ({ ...point });

/** `list` with the primary flag cleared on every other point of the kind of `list[index]`, when that one is primary. */
function onePrimary(list: ContactPointInput[], index: number): ContactPointInput[] {
  const primary = list[index];
  if (!primary?.is_primary) return list;
  return list.map((p, i) => (i !== index && p.kind === primary.kind ? { ...p, is_primary: false } : p));
}

export function add(list: readonly ContactPoint[], values: ContactPointValues): ContactPointInput[] {
  return onePrimary([...list.map(toInput), { ...values }], list.length);
}

/** `null` when the point is gone. */
export function edit(
  list: readonly ContactPoint[],
  id: string,
  values: ContactPointValues,
): ContactPointInput[] | null {
  const index = list.findIndex((p) => p.id === id);
  if (index === -1) return null;
  return onePrimary(
    list.map((p, i) => (i === index ? { ...values, id } : toInput(p))),
    index,
  );
}

export function remove(list: readonly ContactPoint[], id: string): ContactPointInput[] | null {
  if (!list.some((p) => p.id === id)) return null;
  return list.filter((p) => p.id !== id).map(toInput);
}

/** The removed point again, without its id, at its old place; not primary if another of its kind became it. */
export function putBack(list: readonly ContactPoint[], { point, index }: Removed): ContactPointInput[] {
  const { id: _, ...values } = point;
  const taken = list.some((p) => p.kind === point.kind && p.is_primary);
  const next = list.map(toInput);
  next.splice(Math.min(index, next.length), 0, { ...values, is_primary: point.is_primary && !taken });
  return next;
}

/** `null` when there is nothing to move. */
export function move(list: readonly ContactPoint[], id: string, to: number): ContactPointInput[] | null {
  const from = list.findIndex((p) => p.id === id);
  const target = Math.max(0, Math.min(to, list.length - 1));
  if (from === -1 || from === target) return null;
  const next = list.map(toInput);
  next.splice(target, 0, ...next.splice(from, 1));
  return next;
}

export function setPrimary(list: readonly ContactPoint[], id: string): ContactPointInput[] | null {
  const index = list.findIndex((p) => p.id === id);
  if (index === -1 || list[index]?.is_primary) return null;
  return onePrimary(
    list.map((p, i) => (i === index ? { ...p, is_primary: true } : toInput(p))),
    index,
  );
}

/**
 * The field of a `contact_points.<index>.<field>` validation error that belongs to the point `pointId` of the list
 * sent (`null`: the one without id), else `null`.
 */
export function pointErrorField(
  error: unknown,
  sent: readonly ContactPointInput[],
  pointId: string | null,
): string | null {
  if (!(error instanceof IpcError) || error.error.kind !== "validation") return null;
  const match = /^contact_points\.(\d+)\.(\w+)$/.exec(error.error.field);
  if (!match) return null;
  const point = sent[Number(match[1])];
  return point && (point.id ?? null) === pointId ? (match[2] as string) : null;
}

/** A validation error of the submitted form, `field` named as in `ContactPointInput`. */
export class PointFieldError extends IpcError {
  readonly field: string;

  constructor(error: IpcError, field: string) {
    super(error.error);
    this.name = "PointFieldError";
    this.field = field;
  }
}

type Operation = (list: ContactPoint[]) => ContactPointInput[] | null;

/** Applies `operation` to the list stored when the write starts; a `null` result sends nothing. */
export async function writeContactPoints<E extends ContactEntity>(
  client: QueryClient,
  ref: RecordRef<E>,
  operation: Operation,
  submitted?: string | null,
): Promise<void> {
  let sent: ContactPointInput[] = [];
  try {
    await writeRecord(client, ref, (current) => {
      const next = operation(current.contact_points);
      if (next === null) return null;
      sent = next;
      return { contact_points: next };
    });
  } catch (error) {
    const field = submitted === undefined ? null : pointErrorField(error, sent, submitted);
    throw field === null ? error : new PointFieldError(error as IpcError, field);
  }
}

export const addContactPoint = (client: QueryClient, ref: RecordRef, values: ContactPointValues) =>
  writeContactPoints(client, ref, (list) => add(list, values), null);

const COMPARED = [
  "kind",
  "label",
  "value",
  "address_line1",
  "address_line2",
  "postal_code",
  "city",
  "country",
  "is_primary",
] as const;

/** An absent field, `null` and `""` are all empty. */
const empty = (value: unknown) => value ?? "";

/**
 * Saves the form of `base`, the point as the form opened it. A field of the stored point that moved meanwhile, or the
 * point being removed, refuses the write (`ChangedElsewhere`). The primary flag the form did not touch keeps its
 * stored value.
 */
export function editContactPoint(client: QueryClient, ref: RecordRef, base: ContactPoint, values: ContactPointValues) {
  return writeContactPoints(
    client,
    ref,
    (list) => {
      const stored = list.find((p) => p.id === base.id);
      if (!stored) throw new ChangedElsewhere(["id"]);
      const keepPrimary = Boolean(values.is_primary) === base.is_primary;
      const mine: ContactPointValues = keepPrimary ? { ...values, is_primary: stored.is_primary } : values;
      const changed = COMPARED.filter(
        (f) => !(f === "is_primary" && keepPrimary) && stored[f] !== base[f] && empty(stored[f]) !== empty(mine[f]),
      );
      if (changed.length > 0) throw new ChangedElsewhere(changed);
      return edit(list, base.id, mine);
    },
    base.id,
  );
}

/** Removes a point; resolves with what was stored, for « Annuler », `null` if it was already gone. */
export async function removeContactPoint(client: QueryClient, ref: RecordRef, id: string): Promise<Removed | null> {
  let removed: Removed | null = null;
  await writeContactPoints(client, ref, (list) => {
    const index = list.findIndex((p) => p.id === id);
    const point = list[index];
    if (point) removed = { point, index };
    return remove(list, id);
  });
  return removed;
}

export const putBackContactPoint = (client: QueryClient, ref: RecordRef, removed: Removed) =>
  writeContactPoints(client, ref, (list) => putBack(list, removed));

export const moveContactPoint = (client: QueryClient, ref: RecordRef, id: string, to: number) =>
  writeContactPoints(client, ref, (list) => move(list, id, to));

export const setPrimaryContactPoint = (client: QueryClient, ref: RecordRef, id: string) =>
  writeContactPoints(client, ref, (list) => setPrimary(list, id));
