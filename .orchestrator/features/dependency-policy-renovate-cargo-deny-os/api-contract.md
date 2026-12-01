# Contract between tasks — #22

Fixed names both tasks rely on (no runtime API in this feature).

| Item | Value | Produced by | Referenced by |
|---|---|---|---|
| cargo-deny config | `deny.toml` (repo root) | back | front: CODEOWNERS, docs/dependencies.md |
| cargo-deny command | `cargo deny --locked check` (step in job `lint-rust`) | back | front: docs |
| osv config | `osv-scanner.toml` (repo root) | back | front: CODEOWNERS, docs |
| osv job | `osv-scan` (required check, listed in `docs/ci.md`) | back | front: docs |
| osv command | `osv-scanner scan source --config osv-scanner.toml --lockfile bun.lock --lockfile Cargo.lock` | back | front: docs |
| Renovate config | `renovate.json` (repo root) | front | back: none |
| Renovate groups | `rust`, `ui`, `github-actions`, `swift`, `python-tools`, `specta`, `tauri` | front | back: none |
| CODEOWNERS | `.github/CODEOWNERS` | front | — |
| Policy doc | `docs/dependencies.md` | front | back: may link to it from `docs/ci.md` |

## Ignore entry formats

cargo-deny (`deny.toml`, `[advisories].ignore`):
```toml
{ id = "RUSTSEC-YYYY-NNNN", reason = "<why> — expires YYYY-MM-DD, tracked in #NNN" }
```

osv-scanner (`osv-scanner.toml`):
```toml
[[IgnoredVulns]]
id = "GHSA-xxxx-xxxx-xxxx"
ignoreUntil = 2027-01-31   # mandatory, ≤ 90 days ahead; expiry makes CI fail again
reason = "<why>, tracked in #NNN"
```
