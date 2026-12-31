/** A date in a text field that autosaves: typed as « 04/09/1978 », stored as `1978-09-04`, `""` for none. */
import { localDateSchema } from "@/components/ui-kit/form/schemas";
import { formatDate } from "@/lib/format";
import { parseLocalDate } from "@/lib/parse";

/** What a text means; one that is not a date stays as it is, for `isBadDate` to refuse. */
export function dateValue(text: string): string {
  const trimmed = text.trim();
  const date = parseLocalDate(trimmed);
  return date.ok ? date.value : trimmed;
}

/** How a stored date shows. */
export function dateText(value: string): string {
  const date = localDateSchema.safeParse(value);
  return date.success ? formatDate(date.data) : value;
}

export const isBadDate = (text: string): boolean => text.trim() !== "" && !parseLocalDate(text).ok;
