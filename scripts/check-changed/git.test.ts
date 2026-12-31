import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { changedFiles, detectBase, isInHead, UsageError } from "./git.ts";
import { cleanUp, commitAll, git, repository, write } from "./testing.ts";

afterEach(cleanUp);

describe("base", () => {
  test("--base wins, and must name a commit", () => {
    const root = repository({ a: "" });
    git(root, "branch", "other");
    expect(detectBase(root, "other")).toBe("other");
    expect(() => detectBase(root, "nope")).toThrow(new UsageError("unknown base: nope"));
    expect(() => detectBase(root, "--all")).toThrow(UsageError);
  });

  test("a team member compares with the feature's integration branch", () => {
    const root = repository({ a: "" });
    git(root, "branch", "orch/feat/integration");
    git(root, "checkout", "-q", "-b", "orch/feat/back-1");
    expect(detectBase(root)).toBe("orch/feat/integration");
  });

  test("the integration branch, and a member without one, compare with main", () => {
    const root = repository({ a: "" });
    git(root, "checkout", "-q", "-b", "orch/feat/integration");
    expect(detectBase(root)).toBe("main");
    git(root, "checkout", "-q", "-b", "orch/other/back-1");
    expect(detectBase(root)).toBe("main");
  });

  test("origin/main before main, also on a detached HEAD", () => {
    const root = repository({ a: "" });
    git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
    expect(detectBase(root)).toBe("origin/main");
    git(root, "checkout", "-q", "--detach");
    expect(detectBase(root)).toBe("origin/main");
  });

  test("no candidate is a usage error", () => {
    const root = repository({ a: "" });
    git(root, "branch", "-m", "trunk");
    expect(() => detectBase(root)).toThrow("no base branch found (tried origin/main, main); use --base <ref>");
  });
});

describe("changed files", () => {
  test("committed, staged, unstaged and untracked files, without the ignored ones", () => {
    const root = repository({ ".gitignore": "ignored\n", staged: "1", unstaged: "1", same: "1" });
    git(root, "checkout", "-q", "-b", "work");
    write(root, { committed: "1" });
    commitAll(root);
    write(root, { staged: "2", "staged-new": "1" });
    git(root, "add", "-A");
    write(root, { unstaged: "2", "dir/untracked é.md": "1", ignored: "1" });
    expect(changedFiles(root, "main")).toEqual([
      { path: "committed", status: "added" },
      { path: "dir/untracked é.md", status: "added" },
      { path: "staged", status: "modified" },
      { path: "staged-new", status: "added" },
      { path: "unstaged", status: "modified" },
    ]);
  });

  test("a rename is a deleted path and an added path", () => {
    const root = repository({ old: "some content\n" });
    git(root, "mv", "old", "new");
    const renamed = [
      { path: "new", status: "added" as const },
      { path: "old", status: "deleted" as const },
    ];
    expect(changedFiles(root, "main")).toEqual(renamed);
    git(root, "checkout", "-q", "-b", "work");
    commitAll(root);
    expect(changedFiles(root, "main")).toEqual(renamed);
  });

  test("deleted files; one only removed from the index is still there", () => {
    const root = repository({ gone: "1", kept: "1" });
    rmSync(join(root, "gone"));
    git(root, "rm", "-q", "--cached", "kept");
    expect(changedFiles(root, "main")).toEqual([
      { path: "gone", status: "deleted" },
      { path: "kept", status: "modified" },
    ]);
  });

  test("changes made on the base since the fork are not ours", () => {
    const root = repository({ a: "1" });
    git(root, "branch", "work");
    write(root, { theirs: "1" });
    commitAll(root);
    git(root, "checkout", "-q", "work");
    expect(changedFiles(root, "main")).toEqual([]);
  });

  test("unrelated histories are a usage error", () => {
    const root = repository({ a: "1" });
    git(root, "checkout", "-q", "--orphan", "alone");
    commitAll(root);
    expect(() => changedFiles(root, "main")).toThrow("no common ancestor between HEAD and main");
  });
});

test("an inherited GIT_DIR (git rebase -x in a worktree) is ignored, by the fixtures too", () => {
  const outer = repository({ outer: "1" });
  const head = git(outer, "rev-parse", "HEAD");
  process.env.GIT_DIR = join(outer, ".git");
  try {
    const root = repository({ inner: "1" });
    write(root, { inner: "2" });
    expect(changedFiles(root, "main")).toEqual([{ path: "inner", status: "modified" }]);
  } finally {
    delete process.env.GIT_DIR;
  }
  expect(git(outer, "rev-parse", "HEAD")).toBe(head);
});

test("isInHead", () => {
  const root = repository({ "dir/a": "1" });
  expect([isInHead(root, "dir/a"), isInHead(root, "dir/b"), isInHead(root, "dir")]).toEqual([true, false, false]);
});
