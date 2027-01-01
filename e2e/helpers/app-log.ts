// What the app has written to its log: no data of a client may be there.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { currentApp } from "../support/app.ts";

/** Accents and case do not count: the app folds the names it compares. */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Those of `names` that `app.log` holds: none, if all is well. Give each name alone, and only words that a log would not
 * have by chance: « Éléonore » and not « Éléonore Test », which misses a log of the first name only.
 */
export async function namesInLog(
  names: readonly string[],
  artifactsDir: string = currentApp().artifactsDir,
): Promise<string[]> {
  const log = fold(await readFile(join(artifactsDir, "app.log"), "utf8"));
  return names.filter((name) => log.includes(fold(name)));
}
