# Developer setup

Harvey targets macOS 14+ on Apple silicon (NFR-06). Linux is used by CI only, with `fake-platform`.

## Prerequisites

- Xcode (Swift 6.0 or later), selected with `sudo xcode-select -s /Applications/Xcode.app`. Cargo runs `swift build` for
  `harvey-swift-bridge`, except with `--features fake-platform`. The Command Line Tools alone are not enough with Swift
  6.4: `swift-rs` reads the Xcode version to find the built library, and without it the build stops on
  ``could not find native static library `HarveySwiftBridge` ``.
- [rustup](https://rustup.rs). The toolchain is pinned in `rust-toolchain.toml` and installs itself on the first
  `cargo` call. `scripts/fmt.sh` uses the nightly pinned in `rustfmt-nightly.toolchain`.
- [bun](https://bun.sh), the version in the root `package.json` (`packageManager`).
- [Git LFS](https://git-lfs.com) (`brew install git-lfs`), then [its setup](#6-git-lfs).

```sh
bun install --frozen-lockfile
```

## Run the app

```sh
bun run dev
```

This runs `tauri dev --config crates/harvey-app/tauri.dev.conf.json`: it starts Vite on `http://localhost:1420`
(`bun run --cwd ui dev`) and opens the **Harvey Dev** window, with the dev identifier `com.harvey.dev`, so it never
touches production data. A debug or dev build without the dev overlay (`bun run tauri dev`, even with `--release`)
refuses to start (it would use `com.harvey`).

`bun run tauri …` is the raw Tauri CLI (pinned `@tauri-apps/cli`).

## Build a bundle

```sh
bun run tauri build --bundles app                                                   # Harvey.app, com.harvey
bun run tauri build --bundles app --config crates/harvey-app/tauri.dev.conf.json    # Harvey Dev.app, com.harvey.dev
```

Bundles land in `target/release/bundle/macos/`. Both are release builds: no devtools, the production CSP, and no dev
server origin in the navigation allow-list. A `--debug` bundle (`tauri build --debug`) with the production identifier
hits the dev-identifier guard and refuses to start: add the dev overlay.

## Release build

`scripts/release/build.sh` builds the unsigned release: it produces `Harvey.app`, a zip and a checksum file in `dist/`:

```sh
scripts/release/build.sh                      # channel "release": Harvey.app, com.harvey
HARVEY_CHANNEL=dev scripts/release/build.sh   # channel "dev": Harvey Dev.app, com.harvey.dev
```

Outputs, all in `dist/`:

- `Harvey-<version>-arm64-unsigned.zip`
- `SHA256SUMS`
- `Harvey.app` (not uploaded by CI)

With `HARVEY_CHANNEL=dev` the names become `Harvey Dev.app` and `Harvey-Dev-<version>-arm64-unsigned.zip`.

In CI, the `build-macos` job (`.github/workflows/ci.yml`) runs the script on `macos-15` for every pull request and push
to `main`, last, once all the other jobs are green ([ci.md](ci.md#job-order)). It uploads the zip and `SHA256SUMS` as the `harvey-macos-unsigned` artifact, kept 5 days. Signing and
notarization are not part of this job. The script's options, steps and checks are described in
[`scripts/release/README.md`](../scripts/release/README.md).

## Database location, Team ID and `dev-ids`

`harvey-db` resolves where the live database lives (`crates/harvey-db/src/paths.rs`):

| Build | Directory |
| --- | --- |
| release | `~/Library/Group Containers/<TeamID>.com.harvey/Harvey` |
| development (debug, or `dev-ids`) | `~/Library/Group Containers/<TeamID>.com.harvey.dev/Harvey` |
| `HARVEY_DATA_DIR` set | that directory (absolute path; used by e2e and tests) |

`HARVEY_LOCAL_DIR` does the same for device-local settings (default `~/Library/Application Support/com.harvey[.dev]/`).
The home directory comes from the password database, never `$HOME`. A data directory under
`~/Library/Mobile Documents` (iCloud Drive), also through a symlink, is refused. Off macOS there is no default: set
`HARVEY_DATA_DIR`. The apps read the two variables at start-up (#36); `harvey-db` only resolves them.

`HARVEY_TEAM_ID` (10 characters, `A-Z0-9`) names the App Group directory and is baked in at build time by
`crates/harvey-db/build.rs`:

- Debug builds use the placeholder `0000000000` (with a build warning) when it is not set.
- **Release builds fail without it.** Export your Apple Team ID, or build with `--features dev-ids` (forwarded by every
  crate: `cargo build --release -p harvey-app --features dev-ids`), which selects the development channel and the
  placeholder. Every `--release` command (`cargo test --release`, `cargo check --release`, `scripts/build-ffi.sh`, so the
  widget's Xcode build phase) needs the variable too. CI builds the unsigned release with the placeholder; the signing pipeline (#116) must refuse it.

```sh
HARVEY_TEAM_ID=ABCDE12345 cargo build --release
cargo build --release --features dev-ids -p harvey-app
```

## Rust checks

See `docs/architecture.md` › Commands. In short, from the repo root:

```sh
cargo build  --workspace --locked [--features fake-platform]
cargo test   --workspace --locked [--features fake-platform]
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
scripts/fmt.sh --check
```

### sqlx offline query data

`sqlx::query!` macros check SQL against a database at compile time; builds read the committed `.sqlx/` instead
(`SQLX_OFFLINE=true` in `.cargo/config.toml`). Install the matching CLI once (the version is the `sqlx` pin in the root
`Cargo.toml`; the script fails with this command if yours differs):

```sh
cargo install sqlx-cli --version =0.9.1 --locked --no-default-features --features sqlite
```

Run `scripts/sqlx-prepare.sh` after adding or changing a `query!` macro or a migration, and commit `.sqlx/`. It
creates `target/sqlx-dev/harvey.sqlite` with `harvey-db-dev` (latest schema, no hooks) and runs
`cargo sqlx prepare --workspace`; `--check` only verifies (CI). There is no `query!` yet, so `.sqlx/` holds a
`.gitkeep` and sqlx-cli prints "no queries found".

## Regenerate the IPC bindings

`ui/src/bindings.ts` is generated from the Rust commands and committed. After changing a command or a type it uses:

```sh
cargo test -p harvey-app export_bindings
```

CI fails when the committed file is stale:

```sh
cargo test -p harvey-app export_bindings && git diff --exit-code ui/src/bindings.ts
```

## Check that the WebView keeps nothing on disk

The main window is `incognito` (non-persistent WebKit data store, NFR-02). After a session with `bun run dev` or a
bundle, quit the app and check that nothing was written:

```sh
ls -d ~/Library/WebKit/com.harvey* ~/Library/Caches/com.harvey* 2>/dev/null
```

The command prints nothing when no WebKit data exists. If a folder does exist, it must hold no cache, cookie or
`LocalStorage` files (`find ~/Library/WebKit/com.harvey* -type f`).

## Check `harvey://` links by hand

`bun run dev` has no bundle, so use a dev bundle, whose scheme is `harvey-dev`:

```sh
HARVEY_CHANNEL=dev scripts/release/build.sh
open "dist/Harvey Dev.app"   # once, so macOS registers the scheme; finish the onboarding
URL="harvey-dev://matter/0190a5c0-0000-7000-8000-00000000000a"
```

Run `open "$URL"` in each state. Each time, one main window comes to the front on the matter page (the id does not have to
exist).

1. The app is closed (⌘Q first).
2. The app is open, behind another app.
3. The main window is minimised.
4. Only Réglages is open (open it with ⌘, then close the main window).

Then the refusals. The app may come to the front, since macOS activates it, but the page must not change:

```sh
open "harvey-dev://matter/42"
open "harvey-dev://invoice/0190a5c0-0000-7000-8000-00000000000a"
open "$URL?x=1"
```

To see the log, quit the app and start it from a terminal with
`"dist/Harvey Dev.app/Contents/MacOS/harvey-app"`, then open the URLs from another one. Each refusal prints `harvey_url.rejected` with
a `reason`, and no part of the URL.

## Linux (CI)

Tauri needs the WebKitGTK stack on Ubuntu runners (#21):

```sh
sudo apt-get install -y --no-install-recommends \
  libwebkit2gtk-4.1-dev libsoup-3.0-dev libayatana-appindicator3-dev librsvg2-dev build-essential pkg-config
```

CI builds and tests with `--features fake-platform`. The CI jobs, required checks and local commands are in [ci.md](ci.md).

## Lint and format tooling

How to install the pinned tools and the git hooks. Every tool version is pinned in exactly one place (spec §12.1);
CI (#21) runs the same commands as the hooks, never with extra flags.

### Pinned versions

| Tool | Version | Pinned in |
| --- | --- | --- |
| bun | 1.4.2 | `package.json` `packageManager` |
| Biome | 2.6.9 | root `package.json` `devDependencies` |
| Tauri CLI | 2.12.6 | root `package.json` `devDependencies` |
| lefthook | 2.2.4 | root `package.json` `devDependencies` |
| markdownlint-cli2 | 0.24.2 | root `package.json` `devDependencies` |
| sqlfluff | 4.5.0 | `requirements-dev.in` (locked with hashes in `requirements-dev.txt`) |
| yamllint | 1.38.0 | `requirements-dev.in` (locked with hashes in `requirements-dev.txt`) |
| swift-format | 604.0.0 | `tools/swift-format-pin/Package.swift` (`exact:`) + `Package.resolved` |
| sqlx-cli | 0.9.1 | root `Cargo.toml` (`sqlx`; `scripts/sqlx-prepare.sh` reads it) |
| Rust | 1.100.0 | `rust-toolchain.toml` |
| rustfmt (nightly) | nightly-2026-11-01 | `rustfmt-nightly.toolchain` |

### 1. JavaScript tools (bun)

```sh
bun install --frozen-lockfile
```

Installs Biome, lefthook and markdownlint-cli2 from `bun.lock`. `trustedDependencies` is empty, so no package
install script runs (lefthook's npm postinstall included); the hooks are installed explicitly in step 5.

### 2. Python tools (sqlfluff, yamllint)

They live in a repo-local virtualenv `.venv/` (gitignored). The wrappers in `scripts/` always call `.venv/bin/<tool>`,
never whatever is on `PATH`.

With [uv](https://docs.astral.sh/uv/):

```sh
uv venv .venv
uv pip install --python .venv --require-hashes -r requirements-dev.txt
```

Without uv (Python 3.10 or later, with `venv` and `pip`):

```sh
python3 -m venv .venv
.venv/bin/pip install --require-hashes -r requirements-dev.txt
```

To change a version, edit `requirements-dev.in` (top-level tools only, `name==x.y.z`), then regenerate the lockfile
with the command recorded in its header:

```sh
uv pip compile --generate-hashes --python-version 3.10 requirements-dev.in -o requirements-dev.txt
```

### 3. swift-format

Needs Xcode (or the Command Line Tools) with Swift 6.4. swift-format is pinned by a tiny SwiftPM package,
`tools/swift-format-pin/`, whose release matches the Swift toolchain's major.minor (604.x for Swift 6.4). The
directory is not named `tools/swift-format/` because SwiftPM names a root package after its directory and that name
would clash with the `swift-format` dependency.

```sh
swift build --package-path tools/swift-format-pin -c release --product swift-format
```

The first build compiles swift-format and swift-syntax from source and takes a few minutes; later runs reuse
`tools/swift-format-pin/.build/` (gitignored). `scripts/swift-format.sh` builds it on demand if you skip this step.
Use the pinned tool, not Xcode's bundled `swift format`, which drifts with Xcode updates.

When Xcode moves to a new Swift minor version, bump `exact:` in `Package.swift` to the matching swift-format release
and run `swift package --package-path tools/swift-format-pin update` to refresh `Package.resolved`.

### 4. Nightly rustfmt

`scripts/fmt.sh` formats Rust with the nightly pinned in `rustfmt-nightly.toolchain` (stable rustfmt lacks the
import-grouping options in `rustfmt.toml`):

```sh
rustup toolchain install "$(cat rustfmt-nightly.toolchain)" --component rustfmt
```

### 5. Git hooks (lefthook)

```sh
bunx lefthook install
```

`lefthook.yml` defines:

- **pre-commit** (parallel, staged files only): `scripts/fmt.sh` (Rust), Biome `check --write` (TS/JS/JSON/CSS),
  `scripts/sqlfluff.sh fix` + `lint` (migrations), markdownlint-cli2 (Markdown), `scripts/yamllint.sh` (YAML),
  `scripts/swift-format.sh format` + `lint` (Swift), and `bun scripts/deps-exact.ts` when a dependency or toolchain
  file is staged. Formatters re-stage the files they fix; linters block the commit.
- **pre-push**: `git lfs pre-push` only (`.lefthook/pre-push/git-lfs.sh`), which uploads the [Git LFS](#6-git-lfs) objects. It checks nothing.
- **check** (on demand): the same as `bun run check` (below).
- **check-all** (parallel, on demand): clippy with `-D warnings`, the UI typecheck, `cargo test` with `fake-platform`,
  and the UI tests, on the whole repository. Heavy: CI runs all of it.

Neither `check` nor `check-all` is a git hook, so they never run by themselves.

#### Checking what you changed

Run this from the repository root (in `ui/`, `bun run check` is the UI's own Biome script), before you push:

```sh
bun run check                          # the files the branch changed
bun run check ui/src/lib/format.ts     # these files only
bun run check --dry-run                # print the plan, run nothing
```

The changed files are those committed since the merge base with the base branch (`--base <ref>`; else the feature's
integration branch on a team branch, else `origin/main`, then `main`), plus staged, unstaged and untracked ones.
Format and lint fix what they can and stage nothing. Then come the typechecks, the nearest tests and, for each changed
crate, clippy. Steps run one at a time, and what the run does not cover is listed as "left to CI".

No check runs on `git push`: the push stays fast and CI is the gate for clippy, tests and typecheck. To get the checks
back on push locally, create an untracked `lefthook-local.yml` (git ignores it). Its commands run beside the LFS
upload of `pre-push`; do not `skip` that hook, which would push without the images:

```yaml
pre-push:
  parallel: true
  commands:
    clippy:
      run: cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
    ui-typecheck:
      run: bun run --cwd ui typecheck
    rust-test:
      run: cargo test --workspace --locked --features fake-platform
    ui-test:
      run: bun run --cwd ui test
      env:
        PERF_BUDGET_FACTOR: "5"
```

Keep the commands in step with `check-all` in `lefthook.yml`.

Generated files are never linted: `brand/generated/`, `ui/src/bindings.ts`, `.sqlx/`, `Package.resolved`,
`bun.lock`, `Cargo.lock`. `scripts/swift-format.sh` also skips `scripts/fixtures/`: the `Package.swift` test data
for `deps-exact` is deliberately written in forms swift-format rejects (e.g. a `.package` entry split over two lines).

### 6. Git LFS

The PNGs under `.orchestrator/` are stored with [Git LFS](https://git-lfs.com): git keeps a small pointer, and the
image is uploaded and downloaded apart. The app's own PNGs (`brand/`) stay in git. Once per clone, from any of its
worktrees:

```sh
brew install git-lfs
bunx lefthook install   # first: with no `pre-push` hook, git-lfs adds hooks of its own
scripts/setup-lfs.sh
git lfs pull   # in each worktree where images were checked out before this, as text
```

The script writes the LFS filter to the repository's config, shared by all its worktrees, with the absolute path of
`git-lfs`. Do not run `git lfs install` instead: it writes the global config, which a tool that has its own (an agent)
does not read. `--worktree` sets up the current worktree only.

Where neither `.git/lfs` nor the index can be written (a sandboxed agent), the filter writes its files under `$TMPDIR`,
and still reads the images that `.git/lfs` holds, so that `git status` and `git diff` still work. Nothing can be staged
there. Run the script again in a clone that was set up without
this fallback.

The upload runs in the lefthook `pre-push` hook (step 5). The images are not uploaded, and are then missing on the
server, when:

- `git push --no-verify` or `LEFTHOOK=0 git push` skips the hook;
- the hook does not find lefthook (no `bun install` in the worktree): it prints `Can't find lefthook in PATH` and lets
  the push go on;
- the checkout you push from has a `lefthook.yml` without the `pre-push` entry (a branch, or a `main`, older than it).

In each case, send them with `git lfs push origin <branch>`.

If git-lfs did add `post-checkout`, `post-commit` and `post-merge` hooks, delete them from `.git/hooks`: they are for file
locking, unused here, and fail where `git-lfs` is not in `PATH` (an app started from the Finder), so that `git switch`
and `git worktree add` report a failure.

#### A branch with raw PNGs

A branch that added PNGs before they went to LFS, or from a clone without the filter, holds the images themselves, and
CI refuses it. Bring `main` in first (an older branch has neither the script nor the hook), do the setup above if this
clone has not had it, then:

```sh
git add --renormalize .orchestrator
git commit -m "chore: store the PNGs with Git LFS"
git lfs fsck --pointers HEAD
```

CI only checks the last commit: the raw images stay in the branch's history, and reach `main` with it unless the
pull request is squashed.

### SQL migrations and the FTS5 / trigger convention

sqlfluff's SQLite dialect cannot parse `CREATE VIRTUAL TABLE … USING fts5(…)` or `CREATE TRIGGER … BEGIN … END;`.
Keep those statements in dedicated migration files whose description ends in `_fts5` or `_triggers`, for example
`0005_notes_fts5.sql` or `0006_change_log_triggers.sql` (naming and the other migration rules:
[`schema.md`](schema.md)). `.sqlfluffignore` excludes
`crates/harvey-db/migrations/*_fts5.sql` and `*_triggers.sql`; that file is the only place the patterns live.
sqlfluff honours it for files passed explicitly too (the hook case), as long as it runs from the repo root, which
`scripts/sqlfluff.sh` ensures. Every other migration must pass `scripts/sqlfluff.sh lint`.

`scripts/fixtures/sqlfluff/` holds sample files that prove the configuration: a clean file, a badly formatted file
that `fix` repairs, and an `_fts5` file. They are not migrations, so `.sqlfluffignore` does not apply to them where
they are; to check the exclusion, copy them into `crates/harvey-db/migrations/` in a scratch checkout and run
`scripts/sqlfluff.sh fix` then `lint` (the `_fts5` file is left untouched and not reported).

### Dependency pins (`deps-exact`)

```sh
bun scripts/deps-exact.ts          # exit 0 when every dependency and toolchain pin is exact
bun scripts/deps-exact.ts --json   # machine-readable output
```

It checks every `package.json`, `Cargo.toml`, `Package.swift`, `requirements*.in` / `requirements*.txt`, workflow
`uses:`, `bunfig.toml`, `rust-toolchain.toml` and `rustfmt-nightly.toolchain`, offline. Its tests run with
`bun test scripts/`.

### Full-repo commands (what CI runs)

The same commands, with no file arguments, run on the whole repository. They are heavy: while working, use
`bun run check` (above). CI (#21) calls these, except that it runs the Rust and UI tests under coverage
(`cargo llvm-cov`, `test:coverage`, see [ci.md](ci.md)):

```sh
scripts/fmt.sh --check
bunx biome ci .
scripts/sqlfluff.sh lint
bunx markdownlint-cli2
scripts/yamllint.sh
scripts/swift-format.sh lint
bun scripts/deps-exact.ts
bun test scripts/
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
cargo test --workspace --locked --features fake-platform
bun run --cwd ui typecheck
bun run --cwd ui test
```

To fix instead of check locally: `scripts/fmt.sh`, `bunx biome check --write .`, `scripts/sqlfluff.sh fix`,
`scripts/swift-format.sh format`.
