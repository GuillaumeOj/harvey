# Backup encryption spike (#30)

Throwaway prototype for ADR-007: encrypt a database snapshot with **option A**
(`age`, X25519 + STREAM ChaCha20-Poly1305) or **option B** (RustCrypto
`aes-gcm`, STREAM AES-256-GCM), both around the same ustar container. It lives
in `examples/`, so it is outside the library and never shipped. The production
code is #62, which deletes this spike.

- Entry point: `../encryption_spike.rs`. Modules are in this folder.
- `[[example]] test = true`: `cargo test --workspace` runs its tests on Linux
  and macOS (round trip, tamper, truncation, wrong key, temp files, no secret
  in `Debug`/`Display`).
- Coverage: excluded explicitly by `COV_IGNORE` in `.github/workflows/ci.yml`
  (`SPIKE(#30)`).
- `unsafe` (the `wait4(2)` call in `bench`, the Security framework calls in
  `keychain`) stays in this example (`#[allow(unsafe_code)]` on those two
  module declarations in `../encryption_spike.rs` only), and
  every block has a `// SAFETY:` comment.
- Evidence: `docs/adr/evidence/007-backup/`.

## Commands

```sh
# `dev-ids`: a release build without HARVEY_TEAM_ID is refused by harvey-db (docs/dev-setup.md).
cargo build -p harvey-backup --example encryption_spike --release --locked --features dev-ids
S=target/release/examples/encryption_spike

$S gen 200M "$TMPDIR/db.bin"                       # random bytes (decimal sizes)
$S encrypt --opt a --key "$TMPDIR/a.txt" "$TMPDIR/db.bin" "$TMPDIR/db.harvey-backup"
$S decrypt --opt a --key "$TMPDIR/a.txt" "$TMPDIR/db.harvey-backup" "$TMPDIR/restored.sqlite"
$S bench --sizes 200M,2G --runs 3                  # child processes, wait4 rusage
$S bench --sizes 200M,2G --runs 3 --timer time-l   # same, under /usr/bin/time -l (outside the agent sandbox)
$S interop                                         # age/rage CLI + tar, custom stanza, scrypt rule
$S keychain-probe [--keep yes]                     # macOS only
```

`encrypt` creates the key file (mode 0600) when it does not exist: an age
identity file for option A, a Crockford Base32 recovery key for option B. Keys
are never printed. `decrypt` writes to a hidden temp file in `--tmp-dir`
(default: the output's directory) and renames it on success; on any error the
temp file is deleted. `--tmp-dir` must be on the same volume as the output: the
rename fails across file systems.

## Modules

| Module | What |
| --- | --- |
| `container.rs` | ustar with `manifest.json` then `harvey.sqlite`, normalised headers; manifest schema; `restore` (temp file, checksum, drain to the final chunk) |
| `opt_a.rs` | age: X25519 recipient, custom `harvey-v1` stanza recipient, scrypt comparison |
| `opt_b.rs` | AES-256-GCM STREAM (`StreamBE32`, 64 KiB segments), 85-byte header, wrapped data key |
| `recovery.rs` | option B recovery key: 256 bits + 24-bit checksum, 56 Crockford Base32 chars |
| `output.rs` | temp files (plaintext under the local temp dir, ciphertext next to its destination) |
| `error.rs` | `SpikeError`: no key bytes, plaintext or paths in any variant |
| `bench.rs`, `interop.rs`, `keychain.rs`, `cli.rs` | the commands above |

## Crates

All exact-pinned in the workspace `Cargo.toml`, dev-dependencies of
`harvey-backup` only.

| Crate | Version | Features | Why |
| --- | --- | --- | --- |
| `age` | =0.11.5 | none | option A. Not 0.12: see `docs/adr/evidence/007-backup/proposed-advisory-ignores.md` |
| `age-core` | =0.11.0 | none | `Stanza` and `FileKey` for the custom recipient |
| `aes-gcm` | =0.10.3 | `aes`, `alloc`, `stream`, `zeroize` | option B; `stream` gives `aead::stream::StreamBE32` |
| `tar` | =0.4.46 | none (no `xattr`) | ustar container |
| `sha2` | =0.11.3 | none | `db_sha256`, key ids, recovery-key checksum (already in the lock) |
| `getrandom` | =0.4.3 | none | keys, nonces, `gen` (already in the lock) |
| `zeroize` | =1.9.2 | `alloc` | key and plaintext buffers |
| `objc2-security` | =0.3.2 | `std`, `SecItem`, `SecBase` | macOS keychain probe (already in the lock) |
| `objc2-core-foundation`, `libc`, `serde`, `serde_json`, `tempfile`, `thiserror` | workspace pins | | already workspace dependencies |

On aarch64, `aes` 0.8 / `polyval` 0.6 (under `aes-gcm` 0.10) and `chacha20`
0.9 (under `age`) use their software backends unless built with
`RUSTFLAGS="--cfg aes_armv8 --cfg polyval_armv8 --cfg chacha20_force_neon"`.
The benchmark evidence has both builds.
