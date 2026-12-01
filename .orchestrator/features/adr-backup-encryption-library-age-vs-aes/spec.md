# Spec — ADR-007: backup encryption library (age vs AES-256-GCM) (#30)

- Issue: GuillaumeOj/harvey#30 (parent epic #4, milestone M0)
- Spec refs: FR-131, FR-132, FR-135, FR-136, FR-142, §6.2 (backup encryption row), §6.8 / ADR-001 (only Harvey.app uses the Keychain backup key), NFR-02, §15 Q9, §14 M0
- Feeds: #62 (production snapshot / encrypt / manifest / `KeyStore` / recovery key), #65 (restore engine), #66 (settings UI, recovery-key screens), #63/#64 (writer, retention: file name and outer checksum only)
- Base: `origin/main` (has #17 workspace + `harvey-backup` skeleton, #22 `deny.toml`, #24 ADR template). The integration branch must be rebased on `origin/main` before the first task starts. The orchestrator does this when integration begins.
- Team: **back only**. No UI, UX or frontend work: `ux`, `ui` and `front` get no task.

## 1. Goal

Prototype both candidate constructions, measure them on Apple Silicon, then
write **ADR-007** (`docs/adr/007-backup-encryption.md`). The ADR settles the
library, the byte-level archive layout, the manifest schema, the Keychain item,
the recovery-key format and the test-vector plan, and closes §15 Q9.
Prototype code is throwaway, but it must build, pass clippy and pass its tests
in CI. It never ships in a release build.

## 2. Deliverables

| # | Deliverable | Path |
|---|---|---|
| D1 | Spike example with `test = true`, so `cargo test` runs its round-trip, tamper, truncation and wrong-key tests on Linux. Options A and B sit behind one CLI. | `crates/harvey-backup/examples/encryption_spike.rs` + `examples/encryption_spike/*.rs` |
| D2 | Workspace wiring. Spike crates are exact-pinned in `[workspace.dependencies]` and used **only as `[dev-dependencies]`** of `harvey-backup`, so the library itself stays free of them. Update `Cargo.lock`. Exclude the spike from the coverage gate explicitly, with a `SPIKE(#30)` comment. | `Cargo.toml`, `crates/harvey-backup/Cargo.toml`, CI/coverage config if needed |
| D3 | Evidence: raw benchmark output, the `cargo deny` result, dependency counts and build times, and the interop transcript (`age`/`rage` CLI). Redact anything personal; record only the hardware model and OS version. | `docs/adr/evidence/007-backup/` |
| D4 | ADR-007 with the #24 template headings, a row in the README index (moved out of "Reserved numbers") and the SPEC wording change in §3.3 below | `docs/adr/007-backup-encryption.md`, `docs/adr/README.md`, `docs/SPEC.md` |

## 3. Prototype

### 3.1 The two options

- **A. `age`.** Use the `age` crate (latest stable, exact pin) with an X25519
  recipient. The payload is STREAM ChaCha20-Poly1305 in 64 KiB chunks. Streaming
  uses `Encryptor::wrap_output` and `Decryptor::decrypt`, both on `Read`/`Write`.
  Also try the passphrase (scrypt) recipient, and record that the age spec
  forbids mixing a scrypt stanza with other recipients in one file.
- **B. AES-256-GCM STREAM.** Use RustCrypto `aes-gcm` (pure Rust, with ARMv8
  AES/PMULL). Compare against `aws-lc-rs` or `ring` only on paper: build
  requirements (cmake/C toolchain) and licence. The construction has 64 KiB
  segments. The nonce is a 7-byte random prefix, a 4-byte big-endian counter
  and a 1-byte last-segment flag, as in `aead::stream::StreamBE32`. It has a
  versioned header (magic, `format_version`, `key_id`, nonce prefix), the
  header is bound as AAD, and the recovery key wraps the data key.

### 3.2 Archive container (inside the encryption stream, both options)

Proposal for the prototype to validate:

- **ustar** with exactly two entries in a fixed order: `manifest.json` first,
  then `harvey.sqlite`.
- Entry mtimes, uid/gid and mode are normalised, so the archive is
  reproducible apart from its content.
- Manifest first means restore can read the schema version and the record
  counts before it streams the database, which is what FR-136 needs.
- With option A, the last-resort path is `age -d -i recovery.txt file | tar x`,
  using only standard tools.

The prototype hashes the plaintext snapshot in one pass, writes the manifest,
then streams the database. It never buffers the whole file. Test the `tar`
crate's licence and Linux build. If the tar route proves awkward, fall back to a
minimal length-prefixed format and record why in the ADR.

### 3.3 Checksum decision (reconciling FR-132)

The SHA-256 "of the encrypted file" cannot live inside the encrypted file. The
proposal:

- The manifest's `db_sha256` is the SHA-256 of the **plaintext database
  snapshot**. Restore checks it after decrypting (FR-136).
- The outer file's SHA-256 goes in the **backup log**, which is kept outside
  the database (§5) and used by the writer to verify the read-back (#63).
  Ciphertext integrity is already guaranteed by the AEAD.
- The ADR states this explicitly, and the same PR changes FR-132 to "SHA-256
  of the database snapshot". ADR rule: an ADR that changes the spec updates the
  spec in the same PR.

### 3.4 Prototype CLI and measurements

The commands are `gen <size> <path>`, `encrypt --opt a|b`,
`decrypt --opt a|b`, `bench` and `interop`.

The benchmarks run on the dev Mac (Apple Silicon). The ADR records the exact
hardware model. An M1 is not available to the agent, so if this Mac is not an
M1, the ADR says so and leaves an optional M1 re-run to the user.

| Metric | How |
|---|---|
| Throughput (MB/s) for encrypt and decrypt at 200 MB and 2 GB | Wall time of the release-build example on random-content files in `$TMPDIR` (never committed); 3 runs each, report the median |
| Peak memory | `/usr/bin/time -l` max RSS. It must be flat between 200 MB and 2 GB, which shows streaming. |
| CPU time | user + sys from the same run |
| Build impact | Dependency count added (`cargo tree -e normal`), clean `cargo build -p harvey-backup --release` time on macOS for each option, and Linux build time from the PR's CI run (agent notes the job timing) |
| Licences | `cargo deny --locked check` passes with the spike deps. List each new licence. |

### 3.5 Required tests (both options, run on Linux in `cargo test`)

- A round trip on a small fixture produces identical bytes and an identical
  `db_sha256`.
- Tamper: a flipped byte in the header, in a middle chunk or in the last chunk
  makes decryption fail.
- Truncation of the last chunk, or of a whole chunk at a boundary, makes
  decryption fail.
- A wrong key or wrong recovery key gives a clean typed error. No partial
  plaintext reaches the destination: the decryptor writes to a temp file that
  is deleted on any error.
- Debug/Display output of every error type and key wrapper contains no key
  bytes and no plaintext (NFR-02).
- Plaintext temp files are created only under a given local dir and removed on
  success and on failure.

## 4. Decisions the ADR must make

Expected outcome, unless the spike finds a blocker: **option A (`age`)**. It is
audited, gets nonce handling right by design, is a stable versioned format,
and stays readable with the standard `age`/`rage` CLI if Harvey is gone. Its
throughput is far beyond disk and iCloud speeds on either cipher. The ADR must
still give the measured comparison table, with these criteria:

- security and misuse resistance;
- audit status and maintenance;
- licence;
- pure-Rust Linux build;
- streaming;
- performance;
- format stability and versioning;
- last-resort interoperability;
- implementation effort.

| Topic | Proposal to validate |
|---|---|
| File | `Harvey-YYYYMMDD-HHMMSS.harvey-backup` is a **plain age v1 file**. There is no outer Harvey header, so any age tool can decrypt it. |
| Key id / format version | The spike tests an extra custom stanza (e.g. `-> harvey-v1 <key-id>`) written by a custom `Recipient`. It must check that the `age` and `rage` CLIs ignore the stanza and still decrypt. If they ignore it, the stanza carries the key id and the container version. If not, the key id lives in the backup log and restore tries every stored identity, and `format_version` lives in the manifest. Either way, rotation stays possible, though it is out of v1 scope. |
| Backup key | A random X25519 identity, generated at setup. |
| Keychain item | A generic password (`kSecClassGenericPassword`) with service `com.fusily.harvey.backup-key` (dev: `com.fusily.harvey.dev.backup-key`) and account = key id (the `age1…` recipient or a short fingerprint). It is **device-only, not synchronisable**: FR-131 already says another Mac needs the recovery key. The spike checks which keychain is usable from a Developer ID app without a provisioning profile, consistent with ADR-001: the data-protection keychain with `AfterFirstUnlockThisDeviceOnly` needs `keychain-access-groups`, so the fallback is the file-based login keychain with an ACL that trusts only Harvey.app. It also records how `harvey-mcp` and the widget are kept out. `harvey-mcp` and the widget never link the `KeyStore` (crate-dependency rule plus a test in #62). The widget is sandboxed and has no access group. |
| Recovery key | It **is** the age identity: `AGE-SECRET-KEY-1…`, 74 Bech32 characters with a built-in checksum. It is shown once at setup and exported as a standard age identity file (`.txt` with `# created` and `# public key` comments), usable as-is with `age -d -i`. For printing, the display groups characters in fours. On entry, input is case-insensitive and spaces, dashes and line breaks after the `AGE-SECRET-KEY-1` prefix are ignored. A Bech32 checksum failure gives "clé de récupération invalide" before any decryption is attempted. With option B, it would be a Crockford Base32 key of 256 bits plus a checksum that wraps the data key. The ADR compares both and keeps one. |
| Manifest JSON schema | `format_version` (int), `app_version` (semver string), `schema_version` (int), `created_at` (RFC 3339 UTC), `db_sha256` (hex), `record_counts` (`{table: int}`), with a JSON Schema in the ADR. Unknown fields are ignored on read. A higher `format_version` is refused. |
| Test vectors (committed with #62) | A small fixture DB, a fixed **test-only** identity, and a committed `.harvey-backup` fixture plus its expected manifest. Tests: Harvey decrypts it, the `rage` CLI decrypts it (manual or CI-optional), and tampered and truncated variants fail. Encryption is randomised, so the vectors are decrypt-side. |
| Consequences | What #62 implements (snapshot → hash → tar → age → temp → fsync → rename; `KeyStore` trait + fake), what #65 checks (`format_version`, `schema_version`, `db_sha256`), what #66 shows (recovery-key screen, export, re-entry rules), and what #63 records (outer SHA-256 in the backup log). |

**Keychain experiment.** If the sandbox blocks Security-framework calls, the
ADR decides from Apple's documentation and gives a short **manual runbook** for
the user: store and read the item from a signed dev build, then check that
another binary is refused or prompted. Results not observed are marked
`TO VERIFY` in the ADR, and the checks move to #62's acceptance.

## 5. Rules

- Authenticated encryption only. Memory stays constant for any file size.
- No key material, recovery key or plaintext in logs, panics, error payloads
  or committed evidence. The 200 MB and 2 GB files are never committed.
- Every dependency is exact-pinned in `[workspace.dependencies]`. No git
  dependencies. `cargo deny` stays green. No new licence is added to the
  allowlist without asking the user.
- `cargo build/test --workspace --locked`, both clippy runs (`--all-features`
  and `--features fake-platform`), `scripts/fmt.sh --check`, the coverage gate
  and markdownlint all stay green on Linux and macOS.
- No personal data in commits.

## 6. Acceptance criteria (from #30)

- [ ] Both options prototyped with streaming encrypt and decrypt; tamper and truncation detected; wrong key fails cleanly.
- [ ] Throughput, peak memory and CPU time measured for 200 MB and 2 GB on Apple Silicon and reported in ADR-007 with raw evidence.
- [ ] Archive layout (byte level), manifest schema, Keychain item and recovery-key format decided; the FR-132 checksum wording reconciled in `docs/SPEC.md`.
- [ ] Licence (`cargo deny`) and Linux-build criteria checked.
- [ ] ADR-007 contains the decision, the comparison table, the test-vector plan and consequences for #62/#65/#66, and closes §15 Q9. It is in the README index.
- [ ] CI `lint-rust` / `test-rust` (both legs) green.

## 7. Tasks planned

1. **back** (opus): prototype D1 + D2, tests, benchmarks, interop check, evidence D3.
2. **back** (opus, depends on 1): ADR-007 + README index + SPEC FR-132 wording (D4).

## 8. Out of scope

Production snapshot, encrypt, manifest and `KeyStore` (#62); destination
writer, scheduler and retention (#63, #64); restore engine (#65); settings UI
and recovery-key screens (#66); encrypting the live DB.
