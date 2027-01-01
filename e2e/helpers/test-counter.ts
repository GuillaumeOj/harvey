// The test build's counter (#68): the `settings` row `e2e.counter`, and its mark in `high-water-mark.json`.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { databaseIn, sqlite } from "./sqlite.ts";

const SETTING = "e2e.counter";
const MARK = "e2e:counter";
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function databaseOf(dataDir: string): string {
  const database = databaseIn(dataDir);
  // `sqlite3` would create an empty one.
  if (!existsSync(database)) throw new Error(`no database at ${database}`);
  return database;
}

/** Sets the live counter: the only write to the database from outside the app. */
export async function setLiveCounter(dataDir: string, value: number): Promise<void> {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`not a counter value: ${value}`);
  const user = "(SELECT id FROM user ORDER BY id LIMIT 1)";
  const { error } = await sqlite(
    databaseOf(dataDir),
    `BEGIN IMMEDIATE;
     INSERT INTO settings (key, value_json, created_at, updated_at, created_by, updated_by)
     VALUES ('${SETTING}', '${value}', ${NOW}, ${NOW}, ${user}, ${user})
     ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json;
     COMMIT;`,
    { readonly: false },
  );
  if (error !== undefined) throw new Error(`cannot set the test counter: ${error}`);
}

/** `null` without a row. */
export async function liveCounter(dataDir: string): Promise<number | null> {
  const { stdout, error } = await sqlite(
    databaseOf(dataDir),
    `SELECT value_json FROM settings WHERE key = '${SETTING}';`,
    { readonly: true },
  );
  if (error !== undefined) throw new Error(`cannot read the test counter: ${error}`);
  return stdout.trim() === "" ? null : Number(stdout.trim());
}

/** `null` without a mark, or without the file. */
export async function counterMark(dataDir: string): Promise<number | null> {
  let text: string;
  try {
    text = await readFile(join(dataDir, "high-water-mark.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return (JSON.parse(text) as { marks?: Record<string, number> }).marks?.[MARK] ?? null;
}
