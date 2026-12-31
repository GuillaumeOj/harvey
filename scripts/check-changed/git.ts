// The changed set of `bun run check`: which branch to compare with, and the files that differ from it.
// Contract: .orchestrator/features/run-targeted-tests-locally/spec.md (decision 2).

import type { ChangedFile } from "./types.ts";

/** Bad command line, unknown base or not a git repository (exit code 2). */
export class UsageError extends Error {}

const TEAM_BRANCH = /^orch\/([^/]+)\/([^/]+)$/;

/**
 * The environment without git's own pointers to a repository. In a linked worktree, `git rebase -x`, aliases and hooks
 * export GIT_DIR, which wins over the folder a git command runs in.
 */
export function gitEnv(): Record<string, string | undefined> {
  const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, GIT_COMMON_DIR: _common, ...env } = process.env;
  return env;
}

function git(root: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(["git", ...args], { cwd: root, env: gitEnv() });
  return { ok: proc.exitCode === 0, stdout: proc.stdout.toString(), stderr: proc.stderr.toString().trim() };
}

function gitOrThrow(root: string, args: string[]): string {
  const { ok, stdout, stderr } = git(root, args);
  if (!ok) throw new UsageError(`git ${args[0]} failed: ${stderr}`);
  return stdout;
}

function isCommit(root: string, ref: string): boolean {
  return git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]).ok;
}

/**
 * The ref to compare with: `explicit` if given; on `orch/<feature>/<member>`, the feature's integration branch; else
 * `origin/main`, then `main`.
 */
export function detectBase(root: string, explicit?: string): string {
  if (explicit !== undefined) {
    if (!isCommit(root, explicit)) throw new UsageError(`unknown base: ${explicit}`);
    return explicit;
  }
  // Fails on a detached HEAD: no team branch then.
  const branch = git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]).stdout.trim();
  const [, feature, member] = TEAM_BRANCH.exec(branch) ?? [];
  const candidates = ["origin/main", "main"];
  if (feature && member !== "integration") candidates.unshift(`orch/${feature}/integration`);
  const base = candidates.find((ref) => isCommit(root, ref));
  if (!base) throw new UsageError(`no base branch found (tried ${candidates.join(", ")}); use --base <ref>`);
  return base;
}

/**
 * The files that differ between the merge base with `base` and the working tree: committed, staged, unstaged and
 * untracked (ignored files left out). Sorted by path, one entry per path.
 */
export function changedFiles(root: string, base: string): ChangedFile[] {
  const { ok, stdout } = git(root, ["merge-base", base, "HEAD"]);
  if (!ok) throw new UsageError(`no common ancestor between HEAD and ${base}`);

  const files = new Map<string, ChangedFile["status"]>();
  // Against the working tree, so one call covers commits, the index and unstaged edits.
  const diff = gitOrThrow(root, [
    "diff",
    "--no-renames",
    "--no-relative",
    "--ignore-submodules",
    "--name-status",
    "-z",
    stdout.trim(),
    "--",
  ]).split("\0");
  for (let i = 0; i + 1 < diff.length; i += 2) {
    const letter = diff[i];
    files.set(diff[i + 1] as string, letter === "A" ? "added" : letter === "D" ? "deleted" : "modified");
  }
  for (const path of gitOrThrow(root, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0")) {
    // `dir/` is a nested repository. A path the diff calls deleted was only removed from the index.
    if (path && !path.endsWith("/")) files.set(path, files.has(path) ? "modified" : "added");
  }
  return [...files].map(([path, status]) => ({ path, status })).sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** True when HEAD has the file `path`: a file argument gone from the disk is then a deleted file, not a typo. */
export function isInHead(root: string, path: string): boolean {
  // Fails when HEAD has no such path; a folder is a `tree`.
  return git(root, ["cat-file", "-t", `HEAD:${path}`]).stdout.trim() === "blob";
}
