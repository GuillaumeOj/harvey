# Spec — Dependency policy: Renovate, cargo-deny, osv-scanner, CODEOWNERS, trustedDependencies (#22)

Spec refs: SPEC §12.1, §12.3 (`lint-rust` includes cargo-deny), §6.10. Parent epic #3.

## Goal

Updates reach `main` only as reviewed, delayed (≥ 7 days), grouped, exact-pinned PRs; Rust dependencies are
gated on advisories, licences, bans and sources; the bun (and Cargo) lockfiles are scanned by osv-scanner;
sensitive files need the owner's review.

## Base

The work builds on `main` **with #21 merged** (`.github/workflows/ci.yml` with `lint-rust`, `docs/ci.md`,
`scripts/deps-exact.ts`, `Cargo.lock`, `bun.lock`, root `package.json` with `"trustedDependencies": []`).
The integration branch is rebased onto the current `main` before any task starts. No `deps-audit.yml`
fallback is needed once #21 is in `main`.

## Deliverables

### 1. `deny.toml` (repo root) — owner: back

- `[graph]`: `targets = ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"]` (the app ships on macOS arm64;
  CI builds on Linux x86_64). Windows-only crates are therefore not licence-checked; `all-features = true`.
- `[advisories]`: vulnerabilities are always errors (cargo-deny ≥ 0.18 semantics), `unmaintained = "workspace"`,
  `unsound = "all"`, `yanked = "deny"`, `ignore = []` preceded by a comment template:
  ```toml
  # Every entry: { id = "RUSTSEC-YYYY-NNNN", reason = "<why it does not apply / what we wait for> — expires YYYY-MM-DD, tracked in #NNN" }
  ```
- `[licenses]`: allow `MIT`, `Apache-2.0`, `Apache-2.0 WITH LLVM-exception`, `BSD-2-Clause`, `BSD-3-Clause`,
  `ISC`, `Zlib`, `Unicode-3.0`, `CC0-1.0`, `MPL-2.0`, `0BSD`; everything else denied; `confidence-threshold = 0.9`;
  `[licenses.private] ignore = true` (workspace crates are `publish = false`).
  **MPL-2.0 is accepted** (file-level copyleft; already in the graph through `uniffi` and tauri's
  `cssparser`/`selectors`; we do not modify MPL files). Any licence found in the real graph that is not
  on this list (e.g. `BSL-1.0`, `CDLA-Permissive-2.0`, `Unicode-DFS-2016`) is **not** added silently: the
  task reports the crate(s) and licence to the lead, who decides (or asks the owner). Per-crate
  `[[licenses.exceptions]]` are preferred over widening the global list.
- `[bans]`: `multiple-versions = "warn"`, `wildcards = "deny"`, `allow-wildcard-paths = true`,
  `highlight = "all"`.
- `[sources]`: `unknown-registry = "deny"`, `unknown-git = "deny"`,
  `allow-registry = ["https://github.com/rust-lang/crates.io-index"]`, `allow-git = []`.
- `cargo deny --locked check` passes on the workspace. Any advisory hit is fixed by upgrading (exact pin
  bump in `[workspace.dependencies]`) or, if no fix exists, by an ignore entry in the format above, listed
  in the task report for the lead's decision (e.g. `paste` unmaintained is a direct dependency).

### 2. CI (`.github/workflows/ci.yml`) — owner: back

- `lint-rust`: after the clippy steps, install cargo-deny at an exact version with the already-pinned
  `taiki-e/install-action` (`tool: cargo-deny@x.y.z`), then `cargo deny --locked check`. Keep the comment
  reserving the slot for #32's sqlx step after it.
- New job **`osv-scan`** (`ubuntu-24.04`, `timeout-minutes: 10`, no extra permissions, `persist-credentials: false`):
  osv-scanner v2 at an exact version, either via `taiki-e/install-action` (if it supports osv-scanner) or a
  release binary downloaded by URL with a pinned SHA-256 verified before execution. No reusable workflow that
  needs `security-events: write`. Command:
  `osv-scanner scan source --config osv-scanner.toml --lockfile bun.lock --lockfile Cargo.lock`
  (non-zero exit on any known vulnerability not ignored).
- Every new `uses:` SHA-pinned with `# vX.Y.Z`; `bun scripts/deps-exact.ts` still passes; `yamllint` passes.
- `docs/ci.md`: add `osv-scan` to the job list and to the required checks, the cargo-deny step to
  `lint-rust`, and local reproduction commands for both.

### 3. `osv-scanner.toml` (repo root) — owner: back

Empty allowlist with a commented template; osv-scanner's native `ignoreUntil` makes expired entries fail CI:
```toml
# [[IgnoredVulns]]
# id = "GHSA-xxxx-xxxx-xxxx"
# ignoreUntil = 2027-01-31          # mandatory, at most 90 days ahead
# reason = "<why it does not apply / what we wait for>, tracked in #NNN"
```

### 4. `renovate.json` (repo root) — owner: front

- `$schema`, `extends: ["config:recommended", ":dependencyDashboard"]`, `schedule: ["before 6am on monday"]`,
  `timezone: "Europe/Paris"`, `minimumReleaseAge: "7 days"`, `internalChecksFilter: "strict"`,
  `automerge: false`, `rangeStrategy: "pin"`, `lockFileMaintenance: { enabled: true, schedule: ["before 6am on monday"] }`.
- `packageRules` (groups; later rules win, so the specific groups come after the broad ones):
  - `rust`: `matchManagers: ["cargo"]` + the Rust toolchain (see custom managers).
  - `ui`: `matchManagers: ["bun", "npm"]`.
  - `github-actions`: `matchManagers: ["github-actions"]`, `pinDigests: true` (SHA + `# vX.Y.Z` comment kept).
  - `swift`: `matchManagers: ["swift"]` (`tools/swift-format-pin/Package.swift`, `exact:`).
  - `python-tools`: `matchManagers: ["pip-compile", "pip_requirements"]` limited to `requirements-dev.*`.
  - `specta`: `specta`, `specta-typescript`, `tauri-specta` together.
  - `tauri`: `tauri`, `tauri-build`, `@tauri-apps/*` (incl. `@tauri-apps/cli`) together across cargo and bun.
  - `automerge: false` repeated nowhere else; no rule may enable it.
- `customManagers` (regex) so pins outside native managers are updated too:
  - `rust-toolchain.toml` `channel = "x.y.z"` → group `rust`.
  - the `bun-version:` input in `.github/workflows/*.yml`, kept equal to `packageManager` in `package.json` → group `ui`.
  - `rustfmt-nightly.toolchain` stays **manual** (documented), unless a reliable datasource exists.
- Fixtures under `scripts/fixtures/**` are never updated (`ignorePaths`, explicit even if a preset covers it).
- Verify Renovate's `bun` manager reads and updates the text `bun.lock` at the Renovate version used;
  document the result and any limitation in `docs/dependencies.md`.
- Validation: `renovate-config-validator --strict` from `renovate` at an exact version (one-off via `bunx`,
  command recorded in `docs/dependencies.md`); not added as a devDependency. `renovate.json` must also pass
  `biome ci .` (JSON formatting).

### 5. `.github/CODEOWNERS` — owner: front

Owner handle `@GuillaumeOj` (only in this file, never in issue/PR text). `*` default, then explicitly:
`package.json`, `**/package.json`, `bunfig.toml`, `bun.lock`, `Cargo.toml`, `**/Cargo.toml`, `Cargo.lock`,
`rust-toolchain.toml`, `rustfmt-nightly.toolchain`, `deny.toml`, `osv-scanner.toml`, `renovate.json`,
`.github/`, `crates/harvey-app/capabilities/`, `crates/harvey-app/tauri.conf.json`, `scripts/release/`,
`**/*.entitlements`, `requirements-dev.txt`, `requirements-dev.in`, `tools/`. Each path that exists today
is checked against the tree (a typo would silently match nothing).

### 6. `docs/dependencies.md` — owner: front

Exact-pin policy (§12.1) and how to add a dependency per ecosystem (Rust `[workspace.dependencies]` `=x.y.z`
+ `workspace = true`; bun `bun add --exact` + `--frozen-lockfile`; Swift `exact:` + `Package.resolved`;
Actions full SHA + `# vX.Y.Z`; Python `requirements-dev.in` + pip-compile with hashes); the
`trustedDependencies` rule (empty; an entry only if the package cannot work without its lifecycle script,
with a justification in the PR; CODEOWNERS review mandatory); how Renovate PRs are reviewed (schedule,
groups, 7-day age, no automerge, changelog + licence check, CI green, `deps-exact`); how to handle an
advisory (cargo-deny / osv-scanner: upgrade first, otherwise a time-boxed ignore with reason + expiry, max
90 days, expired entries fail review / CI); **no licence gate for bun packages in v1** — reviewers check the
licence of every new JS package by hand; BlockNote `xl-*` packages (GPL/commercial) are forbidden (#29).
Links to `deny.toml`, `osv-scanner.toml`, `renovate.json`, `docs/ci.md`. Passes `markdownlint-cli2`.

## Out of scope

`deps-exact` script (#20), CI job structure (#21), branch-protection settings (owner, from `docs/ci.md`),
a licence gate for JS packages, an automated expiry check for cargo-deny ignores (review rule only).

## Acceptance (from #22)

- `renovate.json` validates and matches the rules; `biome ci .` passes.
- `cargo deny --locked check` passes and runs in `lint-rust`; a scratch git dependency and a scratch GPL crate
  each make it fail (local experiment, reported, not committed).
- `osv-scan` scans `bun.lock` + `Cargo.lock` and passes; a known-vulnerable lockfile (local experiment, not
  committed) makes it fail.
- CODEOWNERS covers every listed path; `docs/dependencies.md` documents the policy and the
  `trustedDependencies` rule.
- All CI jobs stay green, including `deps-exact`, `lint-docs` and `lint-ui`.

## Tasks (planned)

1. **back** — `deny.toml` (+ any exact-pin bumps it forces), cargo-deny step in `lint-rust`, `osv-scan` job,
   `osv-scanner.toml`, `docs/ci.md`. Owns `.github/workflows/`, `deny.toml`, `osv-scanner.toml`, `Cargo.*`, `docs/ci.md`.
2. **front** — `renovate.json` (validated), `.github/CODEOWNERS`, `docs/dependencies.md`. Owns those three files.

The two tasks run in parallel (no shared file; names and formats fixed in `api-contract.md`).
No design work: `ui` and `ux` are not used.
