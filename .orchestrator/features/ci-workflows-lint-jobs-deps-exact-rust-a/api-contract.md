# API contract — CI workflows (#21)

The interface between task 1 (front: coverage gate) and task 2 (back: workflow). Change it only through the lead.

## Coverage gate

### Files

- `coverage-thresholds.json` (repo root), exactly:

  ```json
  {
    "harvey-core": 90, "harvey-db": 90, "harvey-backup": 90, "harvey-calendar": 90,
    "harvey-mcp": 90, "harvey-ffi": 90,
    "harvey-app": 70, "harvey-swift-bridge": 70
  }
  ```

  (Biome may reformat it one key per line; the content is what matters.)
- `scripts/coverage-gate.ts`, `scripts/coverage-gate.test.ts`, `scripts/fixtures/coverage-gate/*.json`.

### CLI

```text
bun scripts/coverage-gate.ts <report.json> [--thresholds <file>] [--crates a,b,…] [--skip a,b,…]
```

- `<report.json>`: output of `cargo llvm-cov report --json --output-path <report.json>`.
- `--thresholds`: default `coverage-thresholds.json` resolved from the repo root (not the cwd).
- `--crates`: gate only these crates (each must be in the thresholds file and present in the report).
- `--skip`: gate every threshold crate except these. `--crates` and `--skip` are mutually exclusive.
- Without either flag: every crate of the thresholds file is gated and must be present in the report.
- A gated crate absent from the report is printed with status `MISSING` and counts as a failure (exit 1).
- Crates present in the report but not gated are printed with status `not gated` (absent from thresholds) or `skipped`
  (excluded by the flags).
- Output: a plain-text table on stdout, sorted by crate name, percentages with 2 decimals, then one summary line.
  On failure, the failing crates are repeated on stderr: `coverage-gate: <crate> <pct>% < <threshold>%`.
- Exit codes: `0` all gated crates pass; `1` a gated crate is below threshold or missing from the report; `2` usage or
  input error.

### File → crate mapping

- A file belongs to crate `<name>` when its path contains `/crates/<name>/src/` (absolute paths in the report).
- Ignored: anything else (`crates/<name>/tests/`, `build.rs`, `target/`, registry sources), and any file whose path
  **relative to `crates/<name>/src/`** matches the generated-code list kept as a constant in the script: `generated/`
  directory, `uniffi`, `_scaffolding`. The list is never matched against the absolute prefix: a checkout under a
  directory such as `spike-widgetkit-uniffi-…` must not drop every file.
- Gated crates are compared on the unrounded ratio (`covered * 100 >= threshold * count`); the 2-decimal percentage is
  display only (a `89.996` crate fails and prints `90.00 FAIL`; the table is rounded, the verdict is not).

## Workflow

### Header (identical to #23's)

```yaml
name: CI

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}
```

### Action pins

Reuse #23's pins exactly:

| Action | Pin |
|---|---|
| `actions/checkout` | `3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1` |
| `oven-sh/setup-bun` | `0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0` (`bun-version: 1.4.2`, equal to `packageManager`) |
| `Swatinem/rust-cache` | `d1527c8f67ef9af357290475d4af4b0fab8f12e0 # v2.9.3` |
| `actions/upload-artifact` | `cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2` |

New pins (latest release tag, SHA resolved with `git ls-remote`): `taiki-e/install-action`, `astral-sh/setup-uv`,
`actions/cache`. Tool versions pinned exactly in `with:` (`cargo-llvm-cov@x.y.z`, uv `version: x.y.z`).

### `test-rust`

```yaml
test-rust:
  name: test-rust (${{ matrix.os }})
  strategy:
    fail-fast: false
    matrix:
      os: [ubuntu-24.04, macos-15]
```

ubuntu-24.04 leg:

```sh
cargo llvm-cov --workspace --features fake-platform --locked --lcov --output-path lcov.info
cargo llvm-cov report --json --output-path coverage.json
bun scripts/coverage-gate.ts coverage.json --skip harvey-backup,harvey-calendar,harvey-swift-bridge,harvey-app
git diff --exit-code ui/src/bindings.ts
```

macos-15 leg:

```sh
cargo llvm-cov -p harvey-backup -p harvey-calendar -p harvey-swift-bridge -p harvey-app --locked --lcov --output-path lcov.info
cargo llvm-cov report --json --output-path coverage.json
bun scripts/coverage-gate.ts coverage.json --crates harvey-backup,harvey-calendar,harvey-swift-bridge,harvey-app
git diff --exit-code ui/src/bindings.ts
```

- The macOS-only crate list is written **once**, as a job-level `env` (e.g.
  `MACOS_ONLY_CRATES: harvey-backup,harvey-calendar,harvey-swift-bridge,harvey-app`), and both legs derive their gate flag (and the
  macOS `-p` flags) from it, so the two lists can never drift apart. The literal commands above show the expanded form.
- The bindings diff runs on both legs on purpose: `ui/src/bindings.ts` must be the same with and without
  `fake-platform`. If the legs ever produce different bindings, that is a bug to fix in `harvey-app`, not a reason to
  drop the check on one leg.
- `cargo llvm-cov report` reuses the profile data of the previous run (no rebuild); if the pinned version needs
  `--locked` or package flags on `report` too, pass the same ones.
- Upload `lcov.info` and `coverage.json` as artifact `coverage-${{ matrix.os }}` (`if-no-files-found: error`)
  **between** the `report` step and the gate, so the files are kept when the gate fails.
- The gate runs before the bindings diff, so its table prints even when the diff fails afterwards.
