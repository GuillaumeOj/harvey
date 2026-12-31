// Temporary trees and git repositories for the tests of `bun run check`.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitEnv } from "./git.ts";
import type { ChangedFile } from "./types.ts";

const roots: string[] = [];

/** Writes `files` (path -> content) under `root`. */
export function write(root: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

/** A temporary tree, removed by `cleanUp`. */
export function tree(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "check-changed-")));
  roots.push(root);
  write(root, files);
  return root;
}

export function cleanUp() {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

export function git(root: string, ...args: string[]): string {
  const config = ["user.name=Test", "user.email=test@example.com", "commit.gpgsign=false", "core.hooksPath=/dev/null"];
  const cmd = ["git", ...config.flatMap((entry) => ["-c", entry]), ...args];
  // Without gitEnv, these commits could land in the repository the tests run from.
  const proc = Bun.spawnSync(cmd, { cwd: root, env: gitEnv() });
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${proc.stderr.toString()}`);
  return proc.stdout.toString().trim();
}

export function commitAll(root: string, message = "change") {
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", message);
}

/** A repository with `files` committed on `main`. */
export function repository(files: Record<string, string>): string {
  const root = tree(files);
  git(root, "init", "-q", "-b", "main");
  commitAll(root, "first");
  return root;
}

/** A command that runs `code` in Bun. */
export const bunEval = (code: string): string[] => [process.execPath, "-e", code];

export const modified = (...paths: string[]): ChangedFile[] => paths.map((path) => ({ path, status: "modified" }));
export const deleted = (...paths: string[]): ChangedFile[] => paths.map((path) => ({ path, status: "deleted" }));
