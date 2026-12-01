# ADR-007 evidence: proposed advisory ignores (NOT applied)

Status: **proposal, pending the owner's decision**. These entries are not in `deny.toml` or `osv-scanner.toml`.
Ignoring an advisory is a security decision that needs the owner's review (CODEOWNERS). Until it is applied,
`cargo deny --locked check` (advisories) and the `osv-scan` job fail on this branch, and only for the reasons
below.

## Why they appear

The spike adds `age =0.11.5` as a **dev-dependency** of `harvey-backup` only (the library has no new dependency).
Production (#62) would carry the same crate as a normal dependency.

| Advisory | Crate | Kind | Path | Flagged by |
| --- | --- | --- | --- | --- |
| RUSTSEC-2026-0620 | `curve25519-dalek` 4.1.3 | vulnerability: AVX-512 backend scalar-multiplication bug | `age` → `x25519-dalek` 2.0.1 → `curve25519-dalek` | cargo-deny, osv-scanner |
| RUSTSEC-2026-0173 | `proc-macro-error2` 2.0.1 | unmaintained (no vulnerability) | `age` → `i18n-embed-fl` 0.9.4 (build-time proc-macro) → `proc-macro-error2` | osv-scanner only (`unmaintained = "workspace"` scopes cargo-deny to direct dependencies) |

Why RUSTSEC-2026-0620 does not apply to Harvey:

- In `curve25519-dalek` 4.0.0–4.1.3 the AVX-512 backend is selected only when the crate is **compiled with a
  nightly compiler** and the CPU has `avx512ifma` + `avx512vl` (advisory table). We build with stable 1.100.0
  (`rust-toolchain.toml`), and Apple Silicon has no AVX-512.
- The advisory states: "x-only multiplication used in `x25519-dalek` is unaffected". age only does X25519.
- No age release avoids it: every `age` 0.11.x and 0.12.x needs `curve25519-dalek ^4` (through `x25519-dalek ^2`).
  The fix (>= 5.1.0) needs `x25519-dalek` 3, which age has not adopted yet.

Why `age` 0.11.5 and not 0.12.1 (the latest): 0.12 adds P-256 "tag" and post-quantum (ML-KEM / HPKE) recipients we
do not use, +16 crates, and pulls `crypto-bigint` 0.5.5 with **RUSTSEC-2026-0387** (timing variability in
constant-time operations: a real vulnerability class for crypto code, not ignorable with the same argument). 0.11.5
has the same file format (age v1, X25519, STREAM) and the same `Recipient` labels API. Its one extra finding is the
build-time `proc-macro-error2` notice above.

## `deny.toml`, `[advisories].ignore`

```toml
  { id = "RUSTSEC-2026-0620", reason = "curve25519-dalek 4.1.3 AVX-512 backend scalar-multiplication bug, pulled by age (x25519-dalek 2; every age release needs curve25519-dalek ^4): in 4.0–4.1.3 that backend needs a nightly compiler (we build on stable) and an AVX-512 CPU (Apple Silicon has none), and the advisory states x25519's x-only multiplication is unaffected; waits for age to move to x25519-dalek 3 / curve25519-dalek >=5.1 — expires 2027-02-28, tracked in #62" },
```

## `osv-scanner.toml`, in the `# --- Cargo.lock ---` section

```toml
[[IgnoredVulns]]
id = "RUSTSEC-2026-0620"
ignoreUntil = 2027-02-28
reason = "curve25519-dalek 4.1.3 AVX-512 backend bug, pulled by age (backup encryption, ADR-007): nightly-only backend in 4.x (we build on stable), no AVX-512 on Apple Silicon, x25519 x-only multiplication unaffected; waits for age to move to curve25519-dalek >=5.1, same as deny.toml, tracked in #62"

[[IgnoredVulns]]
id = "RUSTSEC-2026-0173"
ignoreUntil = 2027-02-28
reason = "`proc-macro-error2` unmaintained (no vulnerability), build-time proc-macro of i18n-embed-fl 0.9 pulled by age 0.11 (backup encryption, ADR-007); cargo-deny does not flag it (unmaintained = workspace); waits for age to drop it, tracked in #62"
```

## How the findings were checked

- cargo-deny: `cargo deny --locked check` (see `cargo-deny.txt`).
- OSV: every `Cargo.lock` registry package POSTed to `https://api.osv.dev/v1/querybatch` and compared with the
  `id =` lines of `osv-scanner.toml`. The osv-scanner CLI cannot run in the agent sandbox (TLS). Hits not already
  ignored: exactly the two above.
