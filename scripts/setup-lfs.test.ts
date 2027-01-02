import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT = resolve(import.meta.dir, "setup-lfs.sh");
const HOOK = resolve(import.meta.dir, "../.lefthook/pre-push/git-lfs.sh");
const GIT = Bun.which("git") as string;
const GIT_LFS = Bun.which("git-lfs") as string;
if (!GIT_LFS) throw new Error("git-lfs not found: run `brew install git-lfs`");

let dir: string;
let repo: string;
let env: Record<string, string>;

function run(cmd: string[], cwd = repo, extra: Record<string, string> = {}) {
  const proc = Bun.spawnSync(cmd, { cwd, env: { ...env, ...extra } });
  return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

function git(...args: string[]): string {
  const result = run([GIT, ...args]);
  expect(result, result.stderr).toMatchObject({ code: 0 });
  return result.stdout;
}

const setup = (cwd = repo, args: string[] = [], extra: Record<string, string> = {}) =>
  run([join(cwd, "scripts/setup-lfs.sh"), ...args], cwd, extra);

/** A repository with its own copy of the script, which configures the repository it sits in. */
function init(path: string) {
  mkdirSync(join(path, "scripts"), { recursive: true });
  copyFileSync(SCRIPT, join(path, "scripts/setup-lfs.sh"));
  chmodSync(join(path, "scripts/setup-lfs.sh"), 0o755);
  run([GIT, "init", "--quiet", "--initial-branch=main"], path);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "setup-lfs-"));
  repo = join(dir, "repo");
  // Without the GIT_* variables of a calling hook, and without the user's or the system's git config.
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"));
  env = {
    ...(Object.fromEntries(inherited) as Record<string, string>),
    HOME: dir,
    XDG_CONFIG_HOME: dir,
    GIT_CONFIG_GLOBAL: join(dir, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.invalid",
  };
  init(repo);
});

afterEach(() => {
  Bun.spawnSync(["chmod", "-R", "u+w", dir]); // after `readOnly`
  rmSync(dir, { recursive: true, force: true });
});

/** What a sandbox does to an agent, which only has the permission bits to simulate it: these mean nothing to root. */
const readOnly = (path: string) => expect(run(["chmod", "-R", "a-w", path]).code).toBe(0);

const filterKeys = (scope: string) => run([GIT, "config", scope, "--get-regexp", "^filter\\.lfs\\."]).stdout;

describe("setup-lfs.sh", () => {
  test("writes the filter to the repository config, with the absolute path of git-lfs", () => {
    expect(setup().code).toBe(0);

    const value = (key: string) => git("config", "--local", "--get-all", `filter.lfs.${key}`).trimEnd();
    expect(value("clean")).toEndWith(`\nexec '${GIT_LFS}' clean -- %f`);
    expect(value("smudge")).toEndWith(`\nexec '${GIT_LFS}' smudge -- %f`);
    expect(value("process")).toEndWith(`\nexec '${GIT_LFS}' filter-process`);
    expect(value("required")).toBe("true");
    expect(existsSync(env.GIT_CONFIG_GLOBAL as string)).toBe(false);
    expect(existsSync(join(repo, ".git/hooks/pre-push"))).toBe(false);
    expect(existsSync(join(repo, ".git/lfs"))).toBe(true);
  });

  test("asks for lefthook's hooks when there is no pre-push hook yet", () => {
    expect(setup().stderr).toContain("bunx lefthook install");

    writeFileSync(join(repo, ".git/hooks/pre-push"), "#!/bin/sh\n", { mode: 0o755 });

    expect(setup().stderr).toBe("");
  });

  test("changes nothing the second time, and leaves the hooks alone", () => {
    const hook = join(repo, ".git/hooks/pre-push");
    writeFileSync(hook, "#!/bin/sh\n# lefthook\n", { mode: 0o755 });
    expect(setup().code).toBe(0);
    const config = readFileSync(join(repo, ".git/config"), "utf8");

    expect(setup().code).toBe(0);

    expect(readFileSync(join(repo, ".git/config"), "utf8")).toBe(config);
    expect(readFileSync(hook, "utf8")).toBe("#!/bin/sh\n# lefthook\n");
  });

  test("fails with the install command when git-lfs is missing", () => {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    for (const tool of ["bash", "dirname", "git"]) symlinkSync(Bun.which(tool) as string, join(bin, tool));

    const result = setup(repo, [], { PATH: bin });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("brew install git-lfs");
    expect(filterKeys("--local")).toBe("");
  });

  test("refuses an unknown argument", () => {
    const result = setup(repo, ["--global"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("usage:");
    expect(filterKeys("--local")).toBe("");
  });

  test("refuses --worktree when git would write the shared config", () => {
    const result = setup(repo, ["--worktree"]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("extensions.worktreeConfig true");
    expect(filterKeys("--local")).toBe("");
  });

  test("with --worktree, configures the current worktree only", () => {
    git("add", "scripts");
    git("commit", "--quiet", "-m", "script");
    git("config", "extensions.worktreeConfig", "true");
    const other = join(dir, "other");
    git("worktree", "add", "--quiet", other);

    expect(setup(other, ["--worktree"]).code).toBe(0);

    expect(run([GIT, "config", "--get", "filter.lfs.required"], other).stdout.trim()).toBe("true");
    expect(run([GIT, "config", "--get", "filter.lfs.required"]).code).toBe(1);
    expect(filterKeys("--local")).toBe("");
  });

  test("quotes a git-lfs path with spaces and a quote", () => {
    const bin = join(dir, "it's a bin");
    mkdirSync(bin);
    symlinkSync(GIT_LFS, join(bin, "git-lfs"));
    expect(setup(repo, [], { PATH: `${bin}:${env.PATH}` }).code).toBe(0);
    writeFileSync(join(repo, ".gitattributes"), "*.png filter=lfs -text\n");
    writeFileSync(join(repo, "a.png"), "image");

    git("add", "a.png");

    expect(git("show", ":a.png")).toStartWith("version https://git-lfs.github.com/spec/");
  });

  // What the `lint-docs` CI job relies on.
  test("`git lfs fsck --pointers` passes on pointers and fails on a raw PNG", () => {
    writeFileSync(join(repo, ".gitattributes"), ".orchestrator/**/*.png filter=lfs diff=lfs merge=lfs -text\n");
    mkdirSync(join(repo, ".orchestrator/design"), { recursive: true });
    writeFileSync(join(repo, ".orchestrator/design/a.png"), "first image");
    // Without the filter, the file is committed raw, without any error.
    git("add", ".");
    git("commit", "--quiet", "-m", "raw");
    const raw = run([GIT, "lfs", "fsck", "--pointers", "HEAD"]);
    expect(raw.code).not.toBe(0);
    expect(raw.stdout + raw.stderr).toContain(".orchestrator/design/a.png");

    expect(setup().code).toBe(0);
    git("add", "--renormalize", ".orchestrator");
    git("commit", "--quiet", "-m", "pointers");

    expect(run([GIT, "lfs", "fsck", "--pointers", "HEAD"]).code).toBe(0);
  });
});

describe.skipIf(process.getuid?.() === 0)("the filter, where `.git` cannot be written", () => {
  const png = () => join(repo, "a.png");

  /** A repository with the filter on and `a.png` committed as a pointer. */
  function commitImage() {
    expect(setup().code).toBe(0);
    writeFileSync(join(repo, ".gitattributes"), "*.png filter=lfs -text\n");
    writeFileSync(png(), "first image");
    git("add", ".gitattributes", "a.png");
    git("commit", "--quiet", "-m", "image");
    env.TMPDIR = join(dir, "tmp");
    mkdirSync(env.TMPDIR);
  }

  /** Makes git read the file again, whatever its index says. */
  const touch = () => utimesSync(png(), new Date(0), new Date(0));
  const status = () => run([GIT, "status", "--porcelain", "--untracked-files=no"]);

  test("stores the object in `.git/lfs` when it can", () => {
    commitImage();

    const oid = new Bun.CryptoHasher("sha256").update("first image").digest("hex");
    expect(existsSync(join(repo, ".git/lfs/objects", oid.slice(0, 2), oid.slice(2, 4), oid))).toBe(true);
    expect(run([GIT, "lfs", "fsck"]).code).toBe(0);
  });

  test("shows a clean status for a file it has to read again", () => {
    commitImage();
    readOnly(".git");
    touch();

    expect(status()).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  test("shows a change of the same size", () => {
    commitImage();
    readOnly(".git");
    writeFileSync(png(), "other image");
    touch();

    expect(status()).toMatchObject({ code: 0, stdout: " M a.png\n" });
    expect(run([GIT, "diff", "--stat"]).code).toBe(0);
  });

  test("still fails to stage where the index can be written but not `.git/lfs`", () => {
    commitImage();
    readOnly(".git/lfs");
    writeFileSync(join(repo, "b.png"), "second image");

    expect(run([GIT, "add", "b.png"]).code).not.toBe(0);
    expect(git("ls-files", "b.png")).toBe("");
  });

  test("reads an image that is already in `.git/lfs`", () => {
    commitImage();
    readOnly(".git");

    expect(run([GIT, "cat-file", "--filters", "HEAD:a.png"])).toMatchObject({ code: 0, stdout: "first image" });
  });

  test("adds the temporary storage to the config the environment passes", () => {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const stub = '#!/bin/sh\necho "$(git config lfs.storage) $(git config test.count) $(git config test.parameter)"\n';
    writeFileSync(join(bin, "git-lfs"), stub, { mode: 0o755 });
    expect(setup(repo, [], { PATH: `${bin}:${env.PATH}` }).code).toBe(0);
    writeFileSync(join(repo, "a.txt"), "text");
    git("add", "a.txt");
    readOnly(".git");

    // The clean command as git would run it: through a shell.
    const clean = git("config", "filter.lfs.clean").replace("%f", "a.png");
    const result = run(["sh", "-c", clean], repo, {
      TMPDIR: "/scratch",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "test.count",
      GIT_CONFIG_VALUE_0: "kept",
      GIT_CONFIG_PARAMETERS: "'test.parameter=kept'",
    });

    expect(result.stdout).toBe("/scratch/git-lfs-read-only kept kept\n");
  });

  test("lets git switch from a commit without `.gitattributes` and `scripts/`", () => {
    git("commit", "--quiet", "--allow-empty", "-m", "before");
    git("branch", "before");
    git("add", "scripts");
    commitImage();

    git("switch", "--quiet", "before");
    expect(existsSync(join(repo, "scripts"))).toBe(false);
    git("switch", "--quiet", "main");

    expect(readFileSync(png(), "utf8")).toBe("first image");
    expect(status()).toMatchObject({ code: 0, stdout: "" });
  });
});

// The script of lefthook's `pre-push`, with a stand-in for git-lfs: nothing is uploaded.
describe(".lefthook/pre-push/git-lfs.sh", () => {
  test("runs `git lfs pre-push` with the hook's arguments and refs, and passes its failure on", () => {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "git-lfs"), '#!/bin/sh\necho "$*"\ncat\nexit 3\n', { mode: 0o755 });
    const proc = Bun.spawnSync(["sh", HOOK, "origin", "https://example.invalid/r.git"], {
      cwd: repo,
      env: { ...env, PATH: `${bin}:${env.PATH}` },
      stdin: Buffer.from("refs/heads/x aaa refs/heads/x bbb\n"),
    });

    expect(proc.stdout.toString()).toBe(
      "pre-push origin https://example.invalid/r.git\nrefs/heads/x aaa refs/heads/x bbb\n",
    );
    expect(proc.exitCode).toBe(3);
  });
});
