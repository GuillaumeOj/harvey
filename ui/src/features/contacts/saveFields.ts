/** The `save` of the plain fields of a record, for `useFieldAutosave`. */
import type { QueryClient } from "@tanstack/react-query";
import type { Patches } from "./api";
import type { FieldAutosaveConfig } from "./autosave/fieldAutosave";
import { ChangedElsewhere } from "./errors";
import type { RecordEntity, RecordRef, Records } from "./keys";
import { explainMissing, writeRecord } from "./writes";

export function saveFields<E extends RecordEntity, F extends string>(
  client: QueryClient,
  ref: RecordRef<E>,
  toPatch: (values: Partial<Record<F, string>>) => Patches[E],
  /** The fields whose value is one of a reference list: it may have been deleted meanwhile. */
  references: readonly F[] = [],
): FieldAutosaveConfig<Records[E], F>["save"] {
  return (values, guard) =>
    writeRecord(client, ref, (current) => {
      const changed = guard(current);
      if (changed.length > 0) throw new ChangedElsewhere(changed);
      return toPatch(values);
    }).catch(async (error) => {
      const chosen = references.find((field) => values[field]);
      throw chosen ? await explainMissing(client, ref, chosen, error) : error;
    });
}
