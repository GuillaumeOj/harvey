// The walker of the source guards: tests that read `src/**` as text.
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** Every file under `dir` whose name matches `extension`, tests left out. */
export function sourceFiles(dir: string, extension: RegExp = /\.tsx?$/): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path, extension);
    return extension.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
