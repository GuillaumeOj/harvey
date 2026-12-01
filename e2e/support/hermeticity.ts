// Hermeticity report: which files did the suite create outside its temp dirs? (spec #28 §4)
// The test app has its own identifier, so anything under these folders comes from the e2e runs.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The identifier comes from the overlay the test build is made with, never a copy of it.
const OVERLAY = new URL("../../crates/harvey-app/tauri.e2e.conf.json", import.meta.url);
const IDENTIFIER = (JSON.parse(readFileSync(OVERLAY, "utf8")) as { identifier: string }).identifier;
const ROOTS = ["Application Support", "Caches", "WebKit"].map((dir) => join(homedir(), "Library", dir, IDENTIFIER));

function walk(path: string, into: Map<string, number>): void {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  into.set(path, stat.size);
  if (stat.isDirectory()) for (const entry of readdirSync(path)) walk(join(path, entry), into);
}

export function snapshot(): Map<string, number> {
  const files = new Map<string, number>();
  for (const root of ROOTS) if (existsSync(root)) walk(root, files);
  return files;
}

/** Print every path (file or folder) under the three Library folders that was not there before. */
export function reportNewFiles(before: Map<string, number>): void {
  const created = [...snapshot()].filter(([path]) => !before.has(path));
  console.log(
    `\n[e2e] hermeticity: ${created.length} new path(s) under ~/Library/{${ROOTS.map((r) => r.split("/").at(-2)).join(",")}}/${IDENTIFIER}`,
  );
  for (const [path, size] of created) console.log(`  ${path} (${size} B)`);
}
