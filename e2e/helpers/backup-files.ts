// The encrypted files that the app writes: the backups of the chosen folder, and the safety copies of the restores.

import { readdir } from "node:fs/promises";
import { join } from "node:path";

const namesIn = async (folder: string, pattern: RegExp) =>
  (await readdir(folder)).filter((name) => pattern.test(name)).sort();

/** The names of the backups in `backupDir`: what the restore wizard knows them by. */
export const backupFiles = (backupDir: string) => namesIn(backupDir, /^Harvey-.*\.harvey-backup$/);

/** The names of the copies that the restores made of the data they replaced. */
export const safetyCopies = (dataDir: string) => namesIn(join(dataDir, "snapshots"), /^pre-restore-.*\.harvey-backup$/);
