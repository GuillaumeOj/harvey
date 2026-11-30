# Spec — Release pipeline skeleton (unsigned build) and `build-macos` CI job (#23)

Issue: GuillaumeOj/harvey#23 (epic #3). Spec refs: SPEC §13 steps 1–5, §12.3, §6.5, §6.6, §8.2, NFR-06.

## Goal

`scripts/release/build.sh` builds an **unsigned** `dist/Harvey.app` for arm64 / macOS 14: the Tauri app, plus
`harvey-mcp` copied in, a patched `Info.plist` and the French `InfoPlist.strings`. It packages the app as
`dist/Harvey-<version>-arm64-unsigned.zip` with `dist/SHA256SUMS`. A `build-macos` CI job runs it on every PR and every
push to `main`, with no secrets, and uploads the zip and `SHA256SUMS`. Widget, `actool`, signing, notarization and DMG
are stubs that #116 and #117 fill in.

## Differences from the issue (decided by the lead)

| Issue says | We do | Why |
|---|---|---|
| identifier `com.fusily.harvey` (dev `com.fusily.harvey.dev`) | **`com.harvey`** / **`com.harvey.dev`**, read from `tauri.conf.json` and never hard-coded | `main` renamed the identifier after the issue was written (SPEC §6.5, ADR-001, entitlements, #19 spec). |
| `.github/workflows/ci.yml` "from #21" | We **create** `.github/workflows/ci.yml`, holding the workflow header #21 asks for (triggers, `permissions: contents: read`, `concurrency`) and the `build-macos` job only | #21 has not started and no workflow exists on any branch. #21 adds its jobs to this file later (it was going to add them next to `build-macos` anyway). |
| "e2e feature: build-time constant exported by `app_info`, or `strings`/symbol check" | **No Rust change.** `40-verify.sh` checks the dependency graph (`cargo tree`) and the binary (`strings`) | The `e2e` feature does not exist yet (#28). A graph check plus a binary check catches it when #28 adds it, and this feature stays scripts-only. |
| `shellcheck` in `lint-docs` (optional) | Not wired into CI; scripts must pass `shellcheck` locally when it is installed | `lint-docs` is #21's job and does not exist yet. |

## Base branch

The integration branch was cut from an old `main` (`da1e6a6`). `origin/main` already holds #19 (the `harvey-app` crate,
`tauri.conf.json`, `tauri.dev.conf.json`) and the `scripts/release/entitlements/` folder. The lead brings `main` in
before the first task starts. Tasks build on `origin/main`'s layout.

## Scope

### `scripts/release/` (owner: back)

All bash scripts start with `#!/usr/bin/env bash` and `set -euo pipefail`. Each one resolves the repo root itself
(`git rev-parse --show-toplevel`, or the script's location), so it works from any working directory. Each step can run
on its own. Shared code (paths, channel, version, logging, `require_tool`, `die`) lives in `scripts/release/lib.sh`,
which the steps source. The step order and file names below are fixed: #116 and #117 depend on them.

| File | Does |
|---|---|
| `build.sh` | Removes `dist/` and creates it again, then runs 10 → 20 → 30 → 40 → 50. Does not run 60–80. Prints one line per step, and the artifact paths at the end. |
| `10-build-app.sh` | `bun install --frozen-lockfile`; `unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID`; `bunx tauri build --bundles app --target aarch64-apple-darwin --ci`, with `--config crates/harvey-app/tauri.dev.conf.json` when `HARVEY_CHANNEL=dev`. Copies the bundle from `target/aarch64-apple-darwin/release/bundle/macos/` to `dist/` with `ditto`, after removing any older copy. |
| `20-build-mcp.sh` | `cargo build --release --locked -p harvey-mcp --target aarch64-apple-darwin`. |
| `30-assemble.sh` | Copies `harvey-mcp` into `Contents/MacOS/` (mode 755). Patches `Contents/Info.plist` (see below). Writes `Contents/Resources/fr.lproj/InfoPlist.strings`. Logs the widget and `actool` placeholders as `SKIPPED … TODO(#116)`. Safe to run twice on the same bundle (patching uses set-or-add, never a duplicate add). |
| `40-verify.sh` | Checks, listed below. Exits non-zero with a message naming the failed check. Read-only. |
| `50-package-unsigned.sh` | `ditto -c -k --keepParent "dist/<App>.app" "dist/<zip>"`; then `shasum -a 256` of the zip written to `dist/SHA256SUMS`, with paths relative to `dist/`, so `cd dist && shasum -a 256 -c SHA256SUMS` passes. |
| `60-sign.sh`, `70-notarize.sh`, `80-dmg.sh` | Stubs: print `not implemented — see #116 / #117 (SPEC §13 step N)` to stderr and `exit 1`. `60-sign.sh` keeps the comment: sign inside-out, frameworks/dylibs → `harvey-mcp` → widget `.appex` → `Harvey.app`, **never `codesign --deep`**, entitlements from `scripts/release/entitlements/`. |
| `README.md` | Step list matching §13, with what is done now and what is a placeholder or stub (and which issue fills it). Inputs, outputs, how to run locally, the Gatekeeper quarantine note. |

**Inputs (environment):**

- `HARVEY_CHANNEL`: `release` (default) or `dev`. Any other value fails with an error.
- `HARVEY_VERSION`: optional. When it is set, it must equal the app version, or the build fails. #117 uses it to tie a
  tag to the build. It never overrides the version.

**Version (single source):** `[workspace.package] version` in `Cargo.toml`. `tauri.conf.json` has no `version`, so Tauri
uses the crate version. Read it with `cargo metadata --no-deps --format-version 1 --locked` (with `jq`, which macOS 15
ships, or `bun -e`). `40-verify.sh` asserts that `CFBundleShortVersionString` equals it.

**Channel table:**

| | `release` | `dev` |
|---|---|---|
| Bundle | `dist/Harvey.app` | `dist/Harvey Dev.app` |
| Identifier (from config) | `com.harvey` | `com.harvey.dev` |
| URL scheme | `harvey` | `harvey-dev` |
| Zip | `dist/Harvey-<v>-arm64-unsigned.zip` | `dist/Harvey-Dev-<v>-arm64-unsigned.zip` |

**Info.plist patch** (`/usr/libexec/PlistBuddy` or `plutil -replace`):

- `NSCalendarsFullAccessUsageDescription` = « Harvey ajoute les audiences, rendez-vous et échéances que vous créez dans
  les calendriers que vous avez choisis. »
- `NSRemindersFullAccessUsageDescription` = « Harvey crée les rappels que vous lui demandez dans les listes que vous
  avez choisies. »
- `CFBundleURLTypes` = one dict: `CFBundleURLName` = the bundle identifier, `CFBundleURLSchemes` = [`harvey`] or
  [`harvey-dev`]. #48 handles the scheme at runtime.
- `LSMinimumSystemVersion` = `14.0`. Tauri already writes it; we set it again so it cannot drift.
- `CFBundleDevelopmentRegion` = `fr`.
- `fr.lproj/InfoPlist.strings`: the same two keys with the same French text, UTF-8, valid for `plutil -lint`.
- Use typographic quotes « » and the apostrophes exactly as above. Escape them for `.strings` syntax.

**`40-verify.sh` checks:**

1. `plutil -lint` passes on `Info.plist` and on `fr.lproj/InfoPlist.strings`.
2. `Info.plist` has the 5 patched keys with the expected values, including the channel's scheme.
3. `lipo -archs` is exactly `arm64` for `Contents/MacOS/<main binary>` (`CFBundleExecutable`) and for
   `Contents/MacOS/harvey-mcp`.
4. `harvey-mcp` exists, is a regular file and is executable.
5. `CFBundleShortVersionString` equals the workspace version.
6. **No e2e / devtools in the release build:**
   - `cargo tree --locked -p harvey-app --target aarch64-apple-darwin -e features` (with default features, as
     `tauri build` uses) shows no `tauri` feature `devtools` and no crate whose name contains `webdriver`.
   - `strings` on the main binary finds no `webdriver` (case-insensitive) and no `tauri-plugin-webdriver`.
   - `--debug` builds are not supported by `build.sh`.
7. Code signature status. It passes when one of these holds:
   - `codesign --verify` passes;
   - `codesign` reports "not signed at all";
   - the bundle is unsealed: the main executable and `harvey-mcp` carry only the `linker-signed` ad-hoc signature that
     `ld` gives every arm64 binary, with no sealed resources.

   It fails when the bundle has sealed resources that no longer verify (a seal the patch broke), or when a signature
   that is not linker-signed does not verify. Tauri must not sign: no `signingIdentity`, the `APPLE_*` variables unset,
   `--ci`. `10` fails if it finds a sealed bundle. Nothing in 10–50 runs `codesign -s`. (Decision from the back node's
   plan: on arm64, plain `codesign --verify` always fails on an honest unsigned bundle, "code has no resources but
   signature indicates they must be present".)
8. Prints the bundle tree (`find "<App>.app" -maxdepth 4` or similar).

**Rules:**

- Never `codesign --deep`. No signing identity, certificate, keychain, Apple ID or notary credential anywhere in these
  steps.
- The build never launches the app, never reads or writes `~/Library/Group Containers/*`,
  `~/Library/Application Support/com.harvey*` or any user data. It writes only under `target/`, `dist/` and
  `node_modules/`.
- Before each step, check for the tools it needs (`bun`, `cargo`, `plutil`, `lipo`, `ditto`, `shasum`, `jq`/`bun`) and
  fail with a clear message if one is missing. Fail fast when a step needs an earlier step's output that is missing
  ("run 10-build-app.sh first").
- Linux: `build.sh` exits early with "macOS only".
- `dist/` is already in `.gitignore`.

### `.github/workflows/ci.yml` (owner: front)

- `name: CI`. `on: pull_request` (all branches) and `push: branches: [main]`. Never `pull_request_target`.
- Top-level `permissions: contents: read`. `concurrency: group: ${{ github.workflow }}-${{ github.ref }}`,
  `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`.
- Job id and name **`build-macos`** (a required status check later). `runs-on: macos-15`. `timeout-minutes: 45`.
- Steps:
  1. `actions/checkout` (SHA-pinned, `persist-credentials: false`).
  2. `oven-sh/setup-bun` (SHA-pinned), `bun-version` equal to `packageManager` in `package.json` (`1.4.2`).
  3. Rust: the runner's `rustup` installs from `rust-toolchain.toml` (for example `rustup show`). No third-party
     toolchain action needed.
  4. `Swatinem/rust-cache` (SHA-pinned) for cargo. Bun cache optional (`actions/cache`, SHA-pinned, keyed on
     `bun.lock`).
  5. `scripts/release/build.sh` (`HARVEY_CHANNEL` not set, so `release`).
  6. `actions/upload-artifact` (SHA-pinned): `name: harvey-macos-unsigned`, `path: dist/*.zip` and `dist/SHA256SUMS`,
     `if-no-files-found: error`, `retention-days: 5`.
- Every `uses:` is pinned to a full 40-character commit SHA with a `# vX.Y.Z` comment. Get SHAs with
  `git ls-remote --tags https://github.com/<owner>/<repo>` (GitHub is readable that way from the sandbox). Use the
  latest stable release of each action.
- No `secrets.` reference, no `env` holding Apple variables, no `id-token` permission.
- The file must pass `yamllint` with the default config if it is installed (#20 adds the repo config).
- Docs: a "Release build" section in `docs/dev-setup.md` that points to `scripts/release/README.md`, and a comment at
  the top of `ci.yml` saying the other CI jobs come with #21 and `sign-notarize` lives in a separate workflow (#117).

## Out of scope

Widget build and embedding, `actool`/`Assets.car`/`CFBundleIconName`, inside-out signing, DMG (#116). `sign-notarize`
job (#117). `.mcpb` (#115). URL scheme handling at runtime (#48). The other CI jobs (#21). Any Rust or UI code change.

## Acceptance

- On a Mac (arm64), `scripts/release/build.sh` from a clean checkout produces `dist/Harvey.app` with
  `Contents/MacOS/harvey-mcp`, the patched `Info.plist` and `fr.lproj/InfoPlist.strings`, then the zip and `SHA256SUMS`.
  Running it twice in a row gives the same result.
- `HARVEY_CHANNEL=dev scripts/release/build.sh` produces `dist/Harvey Dev.app` (`com.harvey.dev`, scheme `harvey-dev`).
- `40-verify.sh` passes on that output. It fails, naming the check, when one of these is done by hand: `harvey-mcp`
  removed, its execute bit removed, a usage string removed, or `LSMinimumSystemVersion` changed. The back node shows these
  4 failures in its report.
- `HARVEY_VERSION=9.9.9 scripts/release/build.sh` fails at the start with a version-mismatch message.
- `60`/`70`/`80` exit 1 with the "not implemented" message. `30` logs the 2 `TODO(#116)` placeholders.
- `shellcheck scripts/release/*.sh` is clean (when installed).
- `ci.yml` has the `build-macos` job as above. It has no secrets, and every action is pinned by SHA (also checked by
  `bun scripts/deps-exact.ts` once #20 has merged into `main`). The job goes green on the feature PR and uploads the
  artifact (this is the integration test).

## Tasks (planned)

1. **back** — `scripts/release/` in full (lib, steps 10–80, `build.sh`, README), run end to end on the Mac, with
   evidence for both channels and the 4 verify failures. Model: opus (`plan_first`).
2. **front** — `.github/workflows/ci.yml` `build-macos` job plus the `docs/dev-setup.md` section, coded against
   `api-contract.md`. Can run in parallel with task 1.

The lead merges both. The PR's CI run is the end-to-end test.
