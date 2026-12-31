# Dependency policy

Every dependency, toolchain and CI action is pinned to an exact version (SPEC §12.1). Updates reach `main` only as
reviewed, delayed (at least 7 days), grouped pull requests opened by Renovate. Rust dependencies are gated by
[cargo-deny](../deny.toml), and the bun and Cargo lockfiles are scanned by osv-scanner. The CI jobs that enforce this
are described in [ci.md](ci.md).

| File | Role |
| --- | --- |
| [`renovate.json`](../renovate.json) | Update schedule, grouping, release age, custom managers |
| [`deny.toml`](../deny.toml) | cargo-deny: advisories, licences, bans, sources |
| [`osv-scanner.toml`](../osv-scanner.toml) | osv-scanner ignore list (time-boxed) |
| [`.github/CODEOWNERS`](../.github/CODEOWNERS) | Files that need the owner's review |

## Exact pins

No range, no `^`, `~`, `*`, `latest` or branch reference. `bun scripts/deps-exact.ts` (job `deps-exact`) fails the
build on any of them. Lockfiles are committed and every install is frozen.

### Adding a dependency

| Ecosystem | How |
| --- | --- |
| Rust | Add `name = "=x.y.z"` to `[workspace.dependencies]` in the root `Cargo.toml`, then `name = { workspace = true }` in the crate. Commit `Cargo.lock`. |
| bun | `bun add --exact <package>` (add `--dev` for dev dependencies). CI installs with `bun install --frozen-lockfile`. |
| Swift | `exact: "x.y.z"` in `Package.swift`, then update `Package.resolved` (see `tools/swift-format-pin/Package.swift`). `crates/harvey-swift-bridge/swift/` has no dependency, so no `Package.resolved`. |
| GitHub Actions | `uses: owner/action@<full 40-character SHA>  # vX.Y.Z`. Never a tag or branch. |
| Python tools | Add the name with `==x.y.z` to `requirements-dev.in`, then regenerate `requirements-dev.txt` with hashes: `uv pip compile --generate-hashes --python-version 3.10 requirements-dev.in -o requirements-dev.txt`. |

A new dependency is reviewed like code: check what it does, who maintains it, and its licence.

### Licences

- **Rust**: `cargo deny --locked check` enforces the allowed licences in [`deny.toml`](../deny.toml).
- **JS packages: no licence gate in v1.** Nothing checks the licence of a bun package automatically, so the
  reviewer checks the licence of every new JS package by hand (including transitive additions in `bun.lock`).
- **BlockNote `xl-*` packages are forbidden** (`@blocknote/xl-*`: GPL or commercial licence, see #29). Only the
  MPL-2.0 core packages may be used.

## `trustedDependencies`

The root `package.json` keeps `"trustedDependencies": []`: no package may run lifecycle scripts (`postinstall`, …)
during `bun install`. An entry is added only if the package cannot work without its script. The pull request must say
which package, which script, and why there is no alternative. A change to `trustedDependencies` needs the owner's
review (`package.json` is in CODEOWNERS).

## Renovate

[`renovate.json`](../renovate.json) configures Renovate (the Renovate GitHub App must be installed on the repository
for it to run).

- **Schedule**: Mondays before 6 am, Europe/Paris. Lockfile maintenance runs on the same schedule.
- **Delay**: `minimumReleaseAge` is 7 days, with `internalChecksFilter: "strict"`, so a version younger than 7 days
  is never proposed. Lockfile maintenance is the exception: Renovate does not apply `minimumReleaseAge` to it, so it
  can move transitive dependencies to versions younger than 7 days. Review those pull requests with extra care and
  check the dates of the new versions.
- **No automerge**: `automerge` is `false` everywhere. A human merges every update.
- **Pins**: `rangeStrategy: "pin"` keeps exact versions. Actions keep their full SHA and the `# vX.Y.Z` comment.
- **Groups** (one pull request per group): `rust` (Cargo crates and `rust-toolchain.toml`), `ui` (bun packages and the
  bun version), `github-actions`, `swift`, `python-tools`, `specta` (`specta`, `specta-typescript`, `specta-serde`, `tauri-specta`),
  `tauri` (`tauri`, `tauri-build` and `@tauri-apps/*`, across Cargo and bun).
- **Custom managers**: the `channel` of `rust-toolchain.toml`, and every `bun-version:` input of the workflows (kept
  equal to `packageManager` in `package.json`; both are in the `ui` group so they move together).
- **Manual**: `rustfmt-nightly.toolchain` has no reliable datasource. Bump it by hand with the nightly date (see
  [dev-setup.md](dev-setup.md)). The tool versions pinned in the workflows outside `uses:` (`tool:` of
  `taiki-e/install-action`, `version:` of `astral-sh/setup-uv`, the cargo-deny and osv-scanner versions) have no
  Renovate manager either: bump them by hand. `scripts/fixtures/**` is never updated.

### Reviewing a Renovate pull request

1. Read the release notes and changelog of each updated package. Look for breaking changes and new install scripts.
2. Check the licence of every new or changed package (JS: by hand, see above).
3. CI is green, including `deps-exact`, `lint-rust` (cargo-deny) and `osv-scan`.
4. A new `trustedDependencies` entry, a changed `deny.toml` or `osv-scanner.toml`, or a new git or registry source is
   refused unless justified.
5. A bumped entry of the `overrides` table ([Advisories](#advisories)), or a bumped parent of one, means checking it
   again.
6. Merge manually. Do not merge a group with a red check, and do not bypass the 7-day delay.

### `bun.lock` support

Renovate's `bun` manager reads and updates the text lockfile. Checked against the source of Renovate 45.6.4: the
manager matches `bun.lock` and `bun.lockb` and the `package.json` files, takes over from the `npm` manager, and
supports lockfile maintenance. After editing `package.json` it runs `bun install` (with `--ignore-scripts` unless
scripts are allowed) to regenerate the lockfile, so the lockfile always matches `package.json`.

Limitations: the toolchain used by the Renovate run decides the lockfile format, so Renovate installs the bun version
from `packageManager` when it can. `bun.lock` changes in a Renovate pull request still go through CODEOWNERS review.

### Validating the configuration

Run it with an exact Renovate version (not a devDependency), from the repository root:

```sh
bunx --bun --package renovate@45.6.4 renovate-config-validator --strict
```

It validates `renovate.json` and fails on any error, warning or needed migration. `bunx biome ci .` also checks the
formatting of the file. Update the version in this command when Renovate is bumped.

## Advisories

Two scanners cover advisories. Fix first: upgrade the dependency (an exact-pin bump), or override a transitive one (see
below). If no fixed version exists or none can be used, add a time-boxed ignore with a reason and an expiry of at most
90 days. An expired entry fails CI or review, and the tracking issue must say what we are waiting for.

An exact override in the root `package.json` `overrides` is allowed when no parent release accepts the fixed version.
It forces that version on every dependent, so check that they all work with it, and again when one is added or
upgraded. It is removed once they accept the fix. Current overrides:

| Override | Advisory | Removed when |
| --- | --- | --- |
| `glob` | GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3 | `mocha` and `@wdio/config` accept `glob` >= 15.0.14 |

Where an ignore goes depends on the scanner:

- **cargo-deny** (`cargo deny --locked check`, step of `lint-rust`): add to `[advisories].ignore` in
  [`deny.toml`](../deny.toml):

  ```toml
  { id = "RUSTSEC-YYYY-NNNN", reason = "<why> — expires YYYY-MM-DD, tracked in #NNN" }
  ```

  cargo-deny cannot enforce the expiry: reviewers check the dates in `deny.toml` on every pull request touching it.

- **osv-scanner** (job `osv-scan`: `osv-scanner scan source --config osv-scanner.toml --lockfile bun.lock --lockfile Cargo.lock`):
  add to [`osv-scanner.toml`](../osv-scanner.toml):

  ```toml
  [[IgnoredVulns]]
  id = "GHSA-xxxx-xxxx-xxxx"
  ignoreUntil = 2027-01-31   # mandatory, at most 90 days ahead; expiry makes CI fail again
  reason = "<why>, tracked in #NNN"
  ```

Run both locally with the commands in [ci.md](ci.md).
