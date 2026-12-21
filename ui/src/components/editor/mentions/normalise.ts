/** Lower case, no accents, `’` as `'`: how the menu compares what the user typed and what it offers. */
export function normalise(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\u2019\u2018\u02bc]/g, "'");
}
