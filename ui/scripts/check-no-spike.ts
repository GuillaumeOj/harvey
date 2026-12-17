/**
 * Production-build guard for the BlockNote spike (#29): `ui/dist` must not contain the spike screen nor any code of
 * `ui/spike/`. Run after `bun run --cwd ui build`: `bun run --cwd ui check:no-spike [dir]`.
 *
 * Since #50 the production editor ships BlockNote and ProseMirror, so their names are allowed: the guard looks for
 * spike assets (any path naming the spike) and for strings that only the spike's code contains (its screen, its
 * diagnostic panel and its drop event). A spike module bundled by mistake carries at least one of them.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TEXT_EXTENSIONS = /\.(html|js|mjs|cjs|css|map|json|txt|svg|webmanifest)$/i;
/** Strings found only in `ui/spike/` (a test checks that `ui/src` has none of them). */
export const SPIKE_MARKERS = ["spike-editor", "spike-diagnostic", "harvey:file-drop-blocked", "Presse-papiers"];
const FORBIDDEN = new RegExp(SPIKE_MARKERS.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"));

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
    if (/spike/i.test(rel)) problems.push(`${rel}: spike asset`);
    if (!TEXT_EXTENSIONS.test(path)) continue;
    const match = FORBIDDEN.exec(readFileSync(path, "utf8"));
    if (match) problems.push(`${rel}: contains "${match[0]}"`);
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
    console.error(`check-no-spike: the production build contains spike code:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`check-no-spike: ${dist} has no spike asset and no spike code.`);
}
