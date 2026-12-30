/** The `save` of the plain fields of a record, for `useFieldAutosave`. */
import type { QueryClient } from "@tanstack/react-query";
import type { Patches } from "./api";
import type { FieldAutosaveConfig } from "./autosave/fieldAutosave";
import { ChangedElsewhere } from "./errors";
import type { ContactEntity, RecordRef, Records } from "./keys";
import { writeRecord } from "./writes";

export function saveFields<E extends ContactEntity, F extends string>(
  client: QueryClient,
  ref: RecordRef<E>,
  toPatch: (values: Partial<Record<F, string>>) => Patches[E],
): FieldAutosaveConfig<Records[E], F>["save"] {
  return (values, guard) =>
    writeRecord(client, ref, (current) => {
      const changed = guard(current);
      if (changed.length > 0) throw new ChangedElsewhere(changed);
      return toPatch(values);
    });
}
