// Small databases for the helper tests, made with the system `sqlite3`.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { databaseIn, sqlite } from "./sqlite.ts";

const folders: string[] = [];

export async function emptyFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "harvey-e2e-helpers-"));
  folders.push(folder);
  return folder;
}

export async function removeFolders(): Promise<void> {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
}

export async function run(dataDir: string, sql: string): Promise<void> {
  const { error } = await sqlite(databaseIn(dataDir), sql, { readonly: false });
  if (error !== undefined) throw new Error(error);
}

/** A data dir with a database made by `sql`. */
export async function dataDirWith(sql: string): Promise<string> {
  const dataDir = await emptyFolder();
  await run(dataDir, sql);
  return dataDir;
}
