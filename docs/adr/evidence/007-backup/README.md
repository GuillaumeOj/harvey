# ADR-007 evidence: backup encryption spike (#30)

Spike: `crates/harvey-backup/examples/encryption_spike*` (README there), deleted by #62; the commands below need commit
`fbd41d5`. Option A = `age` 0.11.5 (X25519 +
STREAM ChaCha20-Poly1305, 64 KiB chunks). Option B = RustCrypto `aes-gcm` 0.10.3 with `aead::stream::StreamBE32`
(64 KiB segments, 7-byte nonce prefix ‖ u32 BE counter ‖ last flag). Both wrap the same ustar container
(`manifest.json`, then `harvey.sqlite`).

| File | What |
| --- | --- |
| `bench-default.txt` | raw benchmark, default release build |
| `bench-armv8.txt` | raw benchmark, release build with the ARMv8 / NEON `--cfg` flags |
| `interop.txt` | `age` CLI decrypts an option A file (custom stanza in both orders), `tar t` / `tar x`, wrong key, scrypt rule |
| `keychain.md` | Keychain probe result and the manual runbook (TO VERIFY items) |
| `cargo-deny.txt` | `cargo deny --locked check` output (errors and summary) |
| `proposed-advisory-ignores.md` | the two advisories the spike brings in, and the ignore entries (owner-approved, applied) |

## Machine

Apple **M3** (MacBook Pro, `Mac15,3`, 4 performance + 4 efficiency cores, 8 GB), macOS 27.0.1, internal SSD,
rustc 1.100.0. **This is not an M1**: no M1 was available to the agent. An optional M1 re-run is left to the user
(commands at the end). Benchmarks ran from the agent's sandboxed shell, on an otherwise idle machine.

## Method

- `encryption_spike bench --sizes 200M,2G --runs 3`: random input files (OS randomness) in `$TMPDIR`, deleted
  afterwards, never committed. Each run spawns the release binary as a child for `encrypt`, then `decrypt`, so
  every figure is a whole process: file hashing (pass 1), archive, encryption, `fsync` and rename.
- Wall time: spawn → reaped. User, sys and max RSS: the child's `rusage` from `wait4(2)`. That is the data
  `/usr/bin/time -l` prints, read directly because `/usr/bin/time -l` exits with an error in the agent sandbox (it
  calls `sysctl kern.clockrate`, which the sandbox denies). `bench --timer time-l` uses `/usr/bin/time -l`
  instead (user re-run).
- Median of 3 runs per case. MB/s = 10⁶ bytes of database / median wall seconds.
- Two builds, because on aarch64 the RustCrypto crates in use only use the hardware paths when asked:
  - **default**: plain `cargo build --release`. `aes` 0.8 / `polyval` 0.6 (under `aes-gcm` 0.10) run the
    software (bitsliced) AES and GHASH, and `chacha20` 0.9 (under `age`) runs the portable ChaCha20.
  - **accelerated**: `RUSTFLAGS="--cfg aes_armv8 --cfg polyval_armv8 --cfg chacha20_force_neon"`: ARMv8 AES and
    PMULL for option B, NEON ChaCha20 for option A. `poly1305` 0.8 has no aarch64 backend, so option A keeps a
    software Poly1305 in both builds.

## Results (medians of 3)

| Size | Option | Op | Default: wall s | Default: MB/s | Default: user+sys s | Accel.: wall s | Accel.: MB/s | Accel.: user+sys s | Max RSS MiB (both builds) |
| ---: | :---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 200 MB | A | encrypt | 0.74 | 272 | 0.52 | 0.46 | 439 | 0.42 | 6.4 |
| 200 MB | A | decrypt | 0.67 | 299 | 0.51 | 0.44 | 454 | 0.41 | 6.6–6.7 |
| 200 MB | B | encrypt | 1.23 | 163 | 1.18 | 0.28 | 720 | 0.22 | 6.1–6.2 |
| 200 MB | B | decrypt | 1.22 | 164 | 1.19 | 0.25 | 802 | 0.21 | 6.3–6.4 |
| 2 GB | A | encrypt | 7.47 | 268 | 5.75 | 6.77 | 296 | 4.72 | 5.9 |
| 2 GB | A | decrypt | 8.20 | 244 | 5.61 | 6.65 | 301 | 4.57 | 6.7 |
| 2 GB | B | encrypt | 19.08 | 105 | 13.25 | 4.41 | 454 | 2.50 | 5.7 |
| 2 GB | B | decrypt | 15.57 | 128 | 12.69 | 3.82 | 524 | 2.33 | 6.3 |

Reading:

- **Streaming is confirmed for both options**: max RSS is about 6 MiB at 200 MB and at 2 GB (×10 input, same
  memory). That covers the binary, two 256 KiB I/O buffers, a 64 KiB segment and the tar copy buffer.
- **Default build**: A (age) is 1.7–2.6× faster than B, because B's AES-GCM runs in software.
- **Accelerated build**: B becomes the fastest and uses about half of A's CPU (hardware AES + PMULL against
  NEON ChaCha20 + software Poly1305). A gains 10–60 %.
- Wall time at 2 GB includes hashing the input (pass 1), the `fsync` of the 2 GB output and page-cache effects,
  and varies between sessions (B default, 2 GB encrypt: 15.6 s in a first session, 19.1 s in this one); CPU time
  is stable. The difference between the options matters less than CPU time suggests.
- These figures are from the final spike code (after the review: buffered restore writes, no per-segment wipe).
- **Against the backup's real bottlenecks**: the worst case (B default, 2 GB encrypt) is still 105 MB/s, about
  19 s for a 2 GB database. Harvey's databases are expected to be far smaller (FR-131 targets a lawyer's local
  database), and the destination is iCloud Drive, whose upload is network-bound (an assumption, not measured here:
  typically single-digit to tens of MB/s), while the local SSD is ≥ 1 GB/s. Every option and build is fast enough. **Performance does not decide
  between A and B.**
- What production needs for full speed: for B, the `--cfg` flags in `.cargo/config.toml` (`[build] rustflags`,
  which apply to the whole workspace), or `aes-gcm` 0.11 (`aes` 0.9 / `polyval` 0.7 detect ARMv8 by default; it
  also brings `aead` 0.6, whose `stream` module moved out to a separate crate). For A, only
  `chacha20_force_neon`, and since A is already fast enough without it, the ADR can leave it out.

## Build impact

Counted from the workspace `Cargo.lock` with `cargo tree -p <crate> -e normal,dev --target all`, compared with
the lock before the spike (crates already in Harvey's lock are not new):

| Part | Crates in its tree | New to Harvey (all targets) | New, macOS only | Clean `cargo build --release`, scratch crate (median of 3) |
| --- | ---: | ---: | ---: | ---: |
| Container (`tar`, `sha2`, `getrandom`, `zeroize`, `serde_json`, `tempfile`) | 20 | 4 (`tar`, `filetime`, `zeroize`, `zeroize_derive`) | 4 | 4.5 s |
| A: `age` 0.11.5 + `age-core` | 124 | 62 | 59 | 11.9 s (container + age) |
| B: `aes-gcm` 0.10.3 (`aes`, `alloc`, `stream`, `zeroize`) | 23 | 13 | 13 | 4.5 s (container + aes-gcm) |

- Option A's weight is mostly age's localisation stack (`i18n-embed`, `fluent*`, `rust-embed`, `unic-langid`,
  `intl_*`, `toml`, `proc-macro-error2`, …: about 27 of the 62, there for localised error messages), plus scrypt (`scrypt`, `salsa20`, `pbkdf2`) and the
  X25519 stack (`x25519-dalek`, `curve25519-dalek`, `fiat-crypto` on some targets). It cannot be turned off:
  `i18n-embed` is a non-optional dependency of age 0.11 and 0.12.
- `age` 0.12.1 (the latest) would add 16 more lock entries (`hpke`, `ml-kem`, `p256`, `elliptic-curve`,
  `crypto-bigint`, … for P-256 "tag" and post-quantum recipients) and RUSTSEC-2026-0387. Hence the pin on 0.11.5.
- Clean release build of the whole spike example with the workspace profile (`lto = "thin"`, `codegen-units = 1`,
  both options, separate target dir): **18.1 s** on the M3. Scratch crates use the default release profile.
- Linux CI build time: see the `test-rust (ubuntu-24.04)` and `lint-rust` job timings on the PR (spec §3.4: the
  agent notes them when CI has run). No new system package or C toolchain is needed on Linux: every crate above is
  pure Rust.

## Licences and `cargo deny`

- `cargo deny --locked check`: **licenses ok, bans ok, sources ok**. **advisories FAILED** with one error,
  RUSTSEC-2026-0620 (`curve25519-dalek` 4.1.3, via age), see `cargo-deny.txt`. The `osv-scan` job would also
  report RUSTSEC-2026-0173 (`proc-macro-error2` unmaintained, via age's `i18n-embed-fl`). Both are analysed in
  `proposed-advisory-ignores.md`. The ignores were approved by the owner on 2026-12-11 and applied.
- **No new licence and no allowlist change.** Licence expressions of the new crates: `MIT`, `MIT OR Apache-2.0`
  (all spellings), `BSD-3-Clause` (`subtle`, `curve25519-dalek`, `x25519-dalek`), and three expressions new to the
  lock that are satisfied by an already-allowed choice: `Apache-2.0 OR GPL-2.0-only` (`self_cell` 0.10.3),
  `BSD-2-Clause OR Apache-2.0 OR MIT` (`zerocopy`), `MIT OR Apache-2.0 OR BSD-1-Clause` (`fiat-crypto`).
  Option B's 13 crates are all `MIT OR Apache-2.0` / `Apache-2.0 OR MIT`, except `subtle` (`BSD-3-Clause`).

## `aws-lc-rs` and `ring` (on paper only, not built)

| Crate (version checked) | Licence (crates.io) | Build needs | Fit |
| --- | --- | --- | --- |
| `ring` 0.17.14 (last release 2025-03-11) | `Apache-2.0 AND ISC`: both allowed | a C compiler (`cc`): C and pre-generated assembly; no cmake, Go or perl from the published crate | Passes `deny.toml`. No streaming AEAD API: Harvey would hand-roll STREAM on `ring::aead` (same work as option B). Not pure Rust, so the Linux CI and the fake-platform build need `cc` (present on the runners). |
| `aws-lc-rs` 1.19.0 / `aws-lc-sys` 0.47.0 (2026-10-28) | `ISC AND (Apache-2.0 OR ISC)` / `aws-lc-sys`: `ISC AND (Apache-2.0 OR ISC) AND Apache-2.0 AND MIT AND BSD-3-Clause AND (Apache-2.0 OR ISC OR MIT) AND (Apache-2.0 OR ISC OR MIT-0)`: every term satisfiable by the allowlist | README: "CMake is never required, Bindgen is never required (pre-generated bindings are provided), Go is never required" for non-FIPS builds; a C compiler is required; FIPS builds need CMake + Go | Passes `deny.toml` on paper. Large C library (AWS-LC) compiled in every clean build: slower CI, a C supply chain to audit, no streaming AEAD API either. |

Neither brings anything Harvey needs over RustCrypto `aes-gcm` (pure Rust, hardware AES on ARMv8 with the flags
above), so option B was prototyped with `aes-gcm` only.

## Interop (`interop.txt`)

- **`age` CLI v1.3.2** (Homebrew, present on this Mac) decrypts option A files with `age -d -i recovery.txt`, and
  `tar tvf` / `tar xf` list and extract `manifest.json` then `harvey.sqlite` (mode 0600, uid/gid 0, mtime 1970).
  The extracted database hashes to the input and to the manifest's `db_sha256`. **PASS**.
- **Custom stanza**: `-> harvey-v1 <key-id> <format-version>` with an empty body, added by a custom
  `age::Recipient` next to the X25519 stanza. The age CLI **ignores it in both orders** (before or after the X25519
  stanza) and decrypts. age itself already writes a random `-grease` stanza in every file (visible in the
  transcript), so every conforming age implementation must skip unknown stanzas. The header MAC covers the stanza:
  flipping a byte of the key id fails decryption (test `flipped_header_byte_fails`, option A).
- Wrong identity: the age CLI refuses ("no identity matched any of the recipients").
- **`rage`: not installed and not installable from the sandbox. TO VERIFY**, with the files `interop` produces:

  ```sh
  cargo install rage --locked   # or: brew install rage
  S=target/release/examples/encryption_spike
  $S interop                     # runs every CLI it finds on PATH, rage included
  # manual equivalent:
  rage -d -i recovery.txt -o backup.tar Harvey-YYYYMMDD-HHMMSS.harvey-backup && tar tvf backup.tar && tar xf backup.tar
  ```

- **scrypt**: `age::Encryptor::with_recipients` refuses a scrypt (passphrase) stanza next to an X25519 stanza
  (`MixedRecipientAndPassphrase`), as the age spec requires. A passphrase cannot be an extra recovery path in the
  same file. Option A's recovery key is therefore the X25519 identity itself.

## Keychain

See `keychain.md`. Data-protection keychain: **refused (`-34018`, missing entitlement)** for an ad-hoc binary
without a provisioning profile. File-based login keychain: blocked by the agent sandbox. **TO VERIFY** with the
runbook.

## Notes for ADR-007

- Option B as prototyped: 85-byte header (magic `HRVYBK\0\x01`, `format_version` u16, `key_id` 8 bytes,
  nonce prefix 7, wrap nonce 12, wrapped data key 48), header as AAD for every segment, data key wrapped by the
  recovery key (AES-256-GCM, AAD = the first 37 header bytes). Recovery key: 256 bits + 24-bit checksum = 56
  Crockford Base32 characters, 14 groups of 4. It works, but every one of these choices is Harvey's own format, to
  specify, test-vector and keep readable forever, with no outside tool to decrypt it.
- Option A: no custom crypto code at all, standard file and CLI recovery. The key id and container version can
  live in the `harvey-v1` stanza (CLIs ignore it), and `format_version` is also in the manifest.
- Decrypt-side rules validated in both options: read the manifest first, refuse a newer `format_version`, refuse
  extra entries or the wrong order, hash while streaming and compare with `db_sha256`, **drain the decryptor to EOF
  before persisting** (otherwise the final chunk, and thus truncation, is never checked), write only to a temp file
  under the local temp dir, delete it on any error, then `fsync` and rename.
- Error mapping (age): `NoMatchingKeys` (X25519) and `DecryptionFailed` (scrypt) → wrong key. Header MAC or syntax
  errors and payload `InvalidData`/`UnexpectedEof` → corrupted or truncated.
  Caveat: a byte flipped inside the X25519 stanza itself (ephemeral share or wrapped file key) makes age skip
  that stanza, so it reports `NoMatchingKeys` and the spike says "wrong key" for a damaged file. age cannot tell
  the two apart, so the restore UX (#65/#66) should word that error as "wrong recovery key, or damaged backup".
- age's `x25519::Identity` has no `Debug`: wrap it (the spike's `AgeKey` prints only the recipient).

## Re-run on an M1 (optional, user)

```sh
cargo build -p harvey-backup --example encryption_spike --release --locked
target/release/examples/encryption_spike bench --sizes 200M,2G --runs 3 --timer time-l
RUSTFLAGS="--cfg aes_armv8 --cfg polyval_armv8 --cfg chacha20_force_neon" CARGO_TARGET_DIR=target/armv8 \
  cargo build -p harvey-backup --example encryption_spike --release --locked
target/armv8/release/examples/encryption_spike bench --sizes 200M,2G --runs 3 --timer time-l
```
