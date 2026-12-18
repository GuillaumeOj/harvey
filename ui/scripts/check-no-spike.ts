/**
 * Production-build guard for the BlockNote spike (#29): `ui/dist` must not contain the spike screen. Run after
 * `bun run --cwd ui build`: `bun run --cwd ui check:no-spike [dir]`.
 *
 * Since #50 the production editor ships BlockNote and ProseMirror, so their names are allowed. The module graph is
 * checked at build time by `forbid-spike-modules.ts` (a spike module fails the build); this script only checks the
 * output for spike assets (any path naming the spike), never for strings, so product copy cannot trip it.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

export function findSpikeLeaks(dist: string): string[] {
  const problems: string[] = [];
  for (const path of walk(dist)) {
    const rel = relative(dist, path);
    if (/spike|playground/i.test(rel)) problems.push(`${rel}: spike asset`);
  }
  return problems;
}

const self = fileURLToPath(import.meta.url);

if (process.argv[1] && resolve(process.argv[1]) === self) {
  const dist = resolve(process.argv[2] ?? join(dirname(self), "..", "dist"));
  if (!existsSync(dist)) {
    console.error(`check-no-spike: ${dist} does not exist; run \`bun run --cwd ui build\` first.`);
    process.exit(1);
  }
  const problems = findSpikeLeaks(dist);
  if (problems.length > 0) {
    console.error(`check-no-spike: the production build contains spike assets:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`check-no-spike: ${dist} has no spike asset.`);
}
