import type { RefValue_Serialize } from "@/bindings";
import { t } from "@/i18n";

/**
 * The options of a list filter, in list order; a chosen value stays even when it is not offered any more. One deleted
 * from the list comes last, so that its chip never shows an id. `values` is `undefined` until the list is read.
 * `offered`: by default, active or deactivated but still in use.
 */
export function filterOptions(
  values: readonly RefValue_Serialize[] | undefined,
  chosen: readonly string[],
  offered: (value: RefValue_Serialize) => boolean = (value) => value.active || value.in_use,
) {
  const known = (values ?? [])
    .filter((value) => offered(value) || chosen.includes(value.id))
    .map(({ id, label, active }) => ({ value: id, label: active ? label : `${label} · ${t("form.inactive")}` }));
  const unknown = chosen
    .filter((id) => !known.some((option) => option.value === id))
    .map((id) => ({ value: id, label: t(values ? "contacts.gone.title" : "table.loading") }));
  return [...known, ...unknown];
}
