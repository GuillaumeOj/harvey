/**
 * Contact-point operations (spec #58 decision 17). The pure functions turn the latest stored list into the whole list
 * to send; `…ContactPoint` below apply them to the list stored when the write starts.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { ContactPoint_Serialize, ContactPointInput_Deserialize } from "@/bindings";
import { IpcError } from "@/lib/ipc";
import { ChangedElsewhere } from "./errors";
import type { RecordRef } from "./keys";
import { writeRecord } from "./writes";

export type ContactPoint = ContactPoint_Serialize;
export type ContactPointInput = ContactPointInput_Deserialize;
/** What a form holds: a point without its id. */
export type ContactPointValues = Omit<ContactPointInput, "id">;
/** A removed point as it was stored, to put it back. */
export type Removed = { point: ContactPoint; index: number; headOffice: boolean };

/** The label of a company's registered address (#55). */
export const HEAD_OFFICE = "Siège social";

/** The list is saved as its groups, in this order (ux D4). */
const KINDS: readonly ContactPointInput["kind"][] = ["email", "phone", "address", "other"];

const isHeadOffice = (point: ContactPointInput) => point.kind === "address" && point.label === HEAD_OFFICE;

/** A company's registered address: the first one with that label. */
export const headOfficeOf = (list: readonly ContactPoint[]): ContactPoint | undefined => list.find(isHeadOffice);

/** The address an invoice goes to, as the server chooses it: the primary one, else the head office, else the first. */
export function billingAddressOf(list: readonly ContactPoint[], company: boolean): ContactPoint | undefined {
  const addresses = list.filter((point) => point.kind === "address");
  return addresses.find((point) => point.is_primary) ?? (company ? headOfficeOf(addresses) : undefined) ?? addresses[0];
}

/**
 * The list as it is sent: grouped by kind, each group in its order, and on a company the head office first among the
 * addresses, so that a second « Siège social » never takes its place.
 */
export function arrange(list: readonly ContactPointInput[], company: boolean): ContactPointInput[] {
  const head = company ? list.find(isHeadOffice) : undefined;
  return KINDS.flatMap((kind) => {
    const group = list.filter((p) => p.kind === kind);
    return kind === "address" && head ? [head, ...group.filter((p) => p !== head)] : group;
  });
}

/** `list` with the primary flag cleared on every other point of the kind of `list[index]`, when that one is primary. */
function onePrimary(list: ContactPointInput[], index: number): ContactPointInput[] {
  const primary = list[index];
  if (!primary?.is_primary) return list;
  return list.map((p, i) => (i !== index && p.kind === primary.kind ? { ...p, is_primary: false } : p));
}

export function add(list: readonly ContactPoint[], values: ContactPointValues): ContactPointInput[] {
  return onePrimary([...list, { ...values }], list.length);
}

/**
 * `null` when the point is gone. A company's head office stays it while it keeps the label: an edit that labels an
 * address stored before it does not take its place.
 */
export function edit(
  list: readonly ContactPoint[],
  id: string,
  values: ContactPointValues,
  company: boolean,
): ContactPointInput[] | null {
  const index = list.findIndex((p) => p.id === id);
  if (index === -1) return null;
  const next = onePrimary(
    list.map((p, i) => (i === index ? { ...values, id } : p)),
    index,
  );
  const headId = company ? headOfficeOf(list)?.id : undefined;
  const head = next.find((p) => p.id === headId && isHeadOffice(p));
  return head ? [head, ...next.filter((p) => p !== head)] : next;
}

export function remove(list: readonly ContactPoint[], id: string): ContactPointInput[] | null {
  if (!list.some((p) => p.id === id)) return null;
  return list.filter((p) => p.id !== id);
}

/** The removed point again, without its id, at its old place; not primary if another of its kind became it. */
export function putBack(list: readonly ContactPoint[], { point, index, headOffice }: Removed): ContactPointInput[] {
  const { id: _, ...values } = point;
  const taken = list.some((p) => p.kind === point.kind && p.is_primary);
  const next: ContactPointInput[] = [...list];
  // A removed head office takes its place back before any other address.
  const at = headOffice ? 0 : Math.min(index, next.length);
  next.splice(at, 0, { ...values, is_primary: point.is_primary && !taken });
  return next;
}

/**
 * Moves a point to the place `to` of its group; a company's head office belongs to no group. `null` when there is
 * nothing to move.
 */
export function move(
  list: readonly ContactPoint[],
  id: string,
  to: number,
  company: boolean,
): ContactPointInput[] | null {
  const head = company ? headOfficeOf(list) : undefined;
  const point = list.find((p) => p.id === id);
  if (!point || point === head) return null;
  const group = list.filter((p) => p.kind === point.kind && p !== head);
  const from = group.indexOf(point);
  const target = Math.max(0, Math.min(to, group.length - 1));
  if (from === target) return null;
  group.splice(target, 0, ...group.splice(from, 1));
  const rest = list.filter((p) => !group.includes(p));
  return arrange([...rest, ...group], company);
}

export function setPrimary(list: readonly ContactPoint[], id: string): ContactPointInput[] | null {
  const index = list.findIndex((p) => p.id === id);
  if (index === -1 || list[index]?.is_primary) return null;
  return onePrimary(
    list.map((p, i) => (i === index ? { ...p, is_primary: true } : p)),
    index,
  );
}

/** The index and field a server error on `contact_points.<index>.<field>` names. */
export function parsePointField(path: string): { index: number; field: string } | null {
  const match = /^contact_points\.(\d+)\.(\w+)$/.exec(path);
  return match ? { index: Number(match[1]), field: match[2] as string } : null;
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
  const at = parsePointField(error.error.field);
  if (!at) return null;
  const point = sent[at.index];
  return point && (point.id ?? null) === pointId ? at.field : null;
}

type Operation = (list: ContactPoint[]) => ContactPointInput[] | null;

/**
 * Applies `operation` to the list stored when the write starts; a `null` result sends nothing. Resolves with `false`
 * when this window has deleted the record: nothing was written.
 */
async function writeContactPoints(
  client: QueryClient,
  ref: RecordRef,
  operation: Operation,
  submitted?: string | null,
): Promise<boolean> {
  let sent: ContactPointInput[] = [];
  try {
    const record = await writeRecord(client, ref, (current) => {
      const next = operation(current.contact_points);
      if (next === null) return null;
      sent = arrange(next, ref.entity === "company");
      return { contact_points: sent };
    });
    return record !== null;
  } catch (error) {
    const field = submitted === undefined ? null : pointErrorField(error, sent, submitted);
    if (field === null || !(error instanceof IpcError) || error.error.kind !== "validation") throw error;
    // Named as the form names it.
    throw new IpcError({ ...error.error, field });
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

type ComparedField = (typeof COMPARED)[number];

/** An absent field, `null` and `""` are all empty. */
const empty = (value: unknown) => value ?? "";

/** The fields of an address, which is written whole. */
export const ADDRESS_FIELDS = ["address_line1", "address_line2", "postal_code", "city", "country"] as const;

/** The fields of a contact form, as they are typed. */
export type PointFormValues = Record<"value" | (typeof ADDRESS_FIELDS)[number] | "label", string> & {
  is_primary: boolean;
};

/** A primary flag left as the form opened it keeps its stored value. */
const primaryOver = (mine: boolean, opened: boolean, stored: boolean) => (mine === opened ? stored : mine);

/**
 * What « Enregistrer ma saisie » writes over `stored`: what was typed or checked since the form `opened`, and the stored
 * value of the rest. An address is one: it is all the form's or all the stored one.
 */
export function mineOver(typed: PointFormValues, opened: PointFormValues, stored: PointFormValues): PointFormValues {
  const touched = (field: Exclude<keyof PointFormValues, "is_primary">) => typed[field].trim() !== opened[field].trim();
  const written = [
    ...(["value", "label"] as const).filter(touched),
    ...(ADDRESS_FIELDS.some(touched) ? ADDRESS_FIELDS : []),
  ];
  const mine = { ...stored, is_primary: primaryOver(typed.is_primary, opened.is_primary, stored.is_primary) };
  for (const field of written) mine[field] = typed[field];
  return mine;
}

/**
 * What a form opened on `base` would write over `stored`: its values, the primary flag it did not touch keeping its
 * stored value, and the fields that moved meanwhile to something else than what it holds.
 */
export function compareOpened(stored: ContactPoint, base: ContactPoint, values: ContactPointValues) {
  const is_primary = primaryOver(Boolean(values.is_primary), base.is_primary, stored.is_primary);
  const mine: ContactPointValues = { ...values, is_primary };
  const moved: ComparedField[] = COMPARED.filter((f) => stored[f] !== base[f] && empty(stored[f]) !== empty(mine[f]));
  return { mine, moved };
}

/**
 * The list with the form of `base`, the point as the form opened it, saved over it. A field of the stored point that
 * moved meanwhile, or the point being removed, refuses the write (`ChangedElsewhere`). The primary flag the form did not
 * touch keeps its stored value.
 */
function editOpened(list: ContactPoint[], base: ContactPoint, values: ContactPointValues, company: boolean) {
  const stored = list.find((p) => p.id === base.id);
  if (!stored) throw new ChangedElsewhere(["id"]);
  const { mine, moved } = compareOpened(stored, base, values);
  if (moved.length > 0) throw new ChangedElsewhere(moved);
  return edit(list, base.id, mine, company);
}

export function editContactPoint(client: QueryClient, ref: RecordRef, base: ContactPoint, values: ContactPointValues) {
  const company = ref.entity === "company";
  return writeContactPoints(client, ref, (list) => editOpened(list, base, values, company), base.id);
}

/**
 * Saves the « Siège social » block of a company: `base` is the point the form opened, `null` to create one. It is
 * primary only when the company has no other primary address.
 */
export function saveHeadOffice(client: QueryClient, id: string, base: ContactPoint | null, values: ContactPointValues) {
  return writeContactPoints(
    client,
    { entity: "company", id },
    (list) => {
      // One created elsewhere meanwhile: a second one would not be shown in the block.
      if (!base && headOfficeOf(list)) throw new ChangedElsewhere(["id"]);
      const taken = list.some((p) => p.kind === "address" && p.is_primary && p.id !== base?.id);
      const point: ContactPointValues = {
        ...values,
        kind: "address",
        label: HEAD_OFFICE,
        is_primary: base?.is_primary || !taken,
      };
      return base ? editOpened(list, base, point, true) : add(list, point);
    },
    base?.id ?? null,
  );
}

/** Removes a point; resolves with what was stored, for « Annuler », `null` if it was already gone. */
export async function removeContactPoint(client: QueryClient, ref: RecordRef, id: string): Promise<Removed | null> {
  let removed: Removed | null = null;
  await writeContactPoints(client, ref, (list) => {
    // Run again after a stale write: the point may be gone by then.
    removed = null;
    const index = list.findIndex((p) => p.id === id);
    const point = list[index];
    if (point) removed = { point, index, headOffice: ref.entity === "company" && point === headOfficeOf(list) };
    return remove(list, id);
  });
  return removed;
}

/** « Annuler » of a removal. It rejects once the record is deleted: there is nothing to say « undone » about. */
export async function putBackContactPoint(client: QueryClient, ref: RecordRef, removed: Removed): Promise<void> {
  const written = await writeContactPoints(client, ref, (list) => putBack(list, removed));
  if (!written) throw new IpcError({ kind: "not_found" });
}

export const moveContactPoint = (client: QueryClient, ref: RecordRef, id: string, to: number) =>
  writeContactPoints(client, ref, (list) => move(list, id, to, ref.entity === "company"));

export const setPrimaryContactPoint = (client: QueryClient, ref: RecordRef, id: string) =>
  writeContactPoints(client, ref, (list) => setPrimary(list, id));
