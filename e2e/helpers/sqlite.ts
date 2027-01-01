// The system `sqlite3`, without a shell and without the user's `~/.sqliterc`.

import { execFile } from "node:child_process";
import { join } from "node:path";

const SQLITE = "/usr/bin/sqlite3";
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
const BUSY_TIMEOUT_MS = 5_000;

export const databaseIn = (dataDir: string) => join(dataDir, "harvey.sqlite");

export interface SqliteRun {
  readonly stdout: string;
  /** The first line of what `sqlite3` refused, or `undefined`. Never the output: it holds the rows. */
  readonly error: string | undefined;
}

export function sqlite(database: string, sql: string, options: { readonly: boolean }): Promise<SqliteRun> {
  const args = ["-init", "/dev/null", "-batch", "-bail", "-list", "-noheader", "-cmd", `.timeout ${BUSY_TIMEOUT_MS}`];
  if (options.readonly) args.push("-readonly");
  return new Promise((done) => {
    execFile(SQLITE, [...args, database, sql], { maxBuffer: MAX_OUTPUT_BYTES }, (failure, stdout, stderr) => {
      const error = failure ? stderr.trim().split("\n")[0] || `sqlite3 failed (${failure.code})` : undefined;
      done({ stdout, error });
    });
  });
}
