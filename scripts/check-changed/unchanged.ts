#!/usr/bin/env bun
// Runs a command and fails if that run changed a file: `export_bindings` rewrites ui/src/bindings.ts when it is stale.
// Unlike `git diff --exit-code`, a file already modified in the branch passes when the command leaves it as it is.
// Usage: bun scripts/check-changed/unchanged.ts <file> -- <command…>

import { existsSync, readFileSync } from "node:fs";

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

if (import.meta.main) {
  const [file, separator, ...cmd] = process.argv.slice(2);
  if (!file || separator !== "--" || cmd.length === 0) {
    console.error("usage: bun scripts/check-changed/unchanged.ts <file> -- <command…>");
    process.exit(2);
  }
  const before = read(file);
  const { exitCode } = Bun.spawnSync(cmd, { stdio: ["inherit", "inherit", "inherit"] });
  // Said even when the command fails: the file is rewritten by then, and the next run would pass without a word.
  const stale = read(file) !== before;
  if (stale) console.error(`${file} was out of date. It is now regenerated: check it and commit it.`);
  if (exitCode !== 0) process.exit(exitCode ?? 1);
  if (stale) process.exit(1);
}
