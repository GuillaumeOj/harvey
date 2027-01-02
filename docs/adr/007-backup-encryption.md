# ADR-007: Backup encryption with `age`

- Status: Accepted
- Date: 2026-12-01
- Spec refs: FR-131, FR-132, FR-135, FR-136, FR-142, §6.2 (backup
  encryption row), §6.8 (ADR-001), NFR-02, §15 Q9
- Related issues: #30, #62, #63, #65, #66, #116, ADR-001 (#24)

> **Status: Accepted.** The owner approved the two advisory ignores on
> 2026-12-11 and they are applied (`deny.toml`, `osv-scanner.toml`), with
> expiry 2027-02-28, tracked in #62. The Keychain items marked **TO VERIFY**
> and the `rage` check stay deferred to #62's acceptance (see
> [Open questions](#open-questions)).

This ADR closes **SPEC §15 Q9** (backup encryption library).

## Context

FR-131 requires encrypted backups, with the key in the macOS Keychain and a
recovery key that lets the user restore on another Mac. FR-132 fixes the
pipeline (`VACUUM INTO` → integrity check → encrypt → hidden temp name →
`fsync` → rename) and asks for a `manifest.json` *inside* the encrypted
archive. FR-136 needs the restore to show the date and record counts and to
refuse newer schemas. NFR-02 forbids client data or key material in logs,
panics and error payloads. ADR-001 makes Harvey.app the only process that
touches the Keychain backup key: `harvey-mcp` and the widget must stay out.

§6.2 left two candidates open:

- **A. `age`**: the age v1 file format, X25519 recipient, payload in STREAM
  ChaCha20-Poly1305 with 64 KiB chunks.
- **B. AES-256-GCM STREAM**: RustCrypto `aes-gcm` with
  `aead::stream::StreamBE32`, behind a Harvey-specific header, with the data
  key wrapped by a recovery key.

The spike (#30, task #184) built both behind one CLI, with round-trip,
tamper, truncation and wrong-key tests that run on Linux in `cargo test`, and
measured them on Apple Silicon. Everything below the decision (layout,
manifest, Keychain item, recovery key, test vectors) is what #62, #63, #65
and #66 build on.

FR-132 also asked for "the SHA-256 of the encrypted file" in a manifest that
lives inside that encrypted file, which is impossible. This ADR reconciles it
(see [Checksums](#checksums)), and the same PR changes the FR-132 wording.

## Decision

**Harvey encrypts backups with the `age` crate, pinned at `=0.11.5` (with
`age-core`), using one X25519 identity generated at setup.** A backup file is
a plain age v1 file. The backup key is that identity, kept in the login
keychain. The recovery key is the same identity, written out as
`AGE-SECRET-KEY-1…`. Harvey writes no cryptographic code of its own.

Why not 0.12.1, the latest: 0.12 adds P-256 "tag" and post-quantum recipients
Harvey does not use, 16 more crates, and `crypto-bigint` 0.5.5 with
RUSTSEC-2026-0387 (timing variability in constant-time code). 0.11.5 writes
the same age v1 format.

### Comparison

Measured on an Apple **M3** (`Mac15,3`, macOS 27.0.1, rustc 1.100.0). No M1
was available; an optional M1 re-run is in the
[evidence README](evidence/007-backup/README.md#re-run-on-an-m1-optional-user).
MB/s are medians of 3 runs, whole process (hashing, archive, encryption,
`fsync`, rename).

| Criterion | A: `age` 0.11.5 | B: `aes-gcm` 0.10.3 STREAM |
| --- | --- | --- |
| Security and misuse resistance (nonces) | Nonces are internal to age: a fresh random file key per file, STREAM nonces derived from a chunk counter and a last-chunk flag. No caller-supplied nonce, so no nonce reuse is possible from Harvey's code. The header MAC covers every stanza, the custom one included. | Harvey generates the 7-byte nonce prefix, the 12-byte wrap nonce and the data key, and chooses the AAD. Correct in the spike, but each of these is Harvey's code to get right and keep right; a reused prefix under the same data key breaks GCM. |
| Audit status and maintenance | The age v1 format has a public spec, two reference implementations (Go `age`, Rust `rage`/`age` crate) and a shared test-vector suite; the `age` crate is maintained by str4d with regular releases, on RustCrypto primitives (`chacha20poly1305`, `x25519-dalek`). The spike did not check audit reports for the crate. | RustCrypto `aes-gcm`, maintained, with an independent audit of the primitive. Whatever its audit covers, it cannot cover Harvey's own header, key wrapping and STREAM composition. |
| Licence (`cargo deny`) | licences, bans, sources: **ok**. No allowlist change. New expressions all satisfied by allowed choices. **Advisories: 1 `cargo deny` error** (RUSTSEC-2026-0620) **and 1 more in osv-scanner only** (RUSTSEC-2026-0173, which `unmaintained = "workspace"` hides from `cargo deny`); both analysed as not applicable, ignored, owner-approved (see Consequences). | licences ok, all `MIT OR Apache-2.0` except `subtle` (`BSD-3-Clause`). No advisory. |
| Pure-Rust Linux build | Yes: no C toolchain, no system package. | Yes. (`ring` / `aws-lc-rs` would need a C compiler and offer no streaming AEAD; rejected on paper.) |
| Streaming | Yes: `Encryptor::wrap_output` / `Decryptor::decrypt` on `Write`/`Read`. Max RSS ~6 MiB at 200 MB and at 2 GB. | Yes, same flat ~6 MiB. |
| Measured performance, default build | 244–299 MB/s (encrypt 272 / decrypt 299 at 200 MB; 268 / 244 at 2 GB) | 105–164 MB/s (software AES and GHASH) |
| Measured performance, ARMv8 `--cfg` build | 296–454 MB/s (NEON ChaCha20, software Poly1305) | 454–802 MB/s (AES + PMULL) |
| Format stability and versioning | age v1 is a published, frozen spec with many implementations. Harvey's container version rides in the `harvey-v1` stanza and in the manifest. | Harvey's own 85-byte header and magic, to specify, version and keep readable forever. |
| Last-resort interoperability | **Any age tool decrypts it**: `age -d -i recovery.txt file.harvey-backup \| tar x` (verified with the age CLI 1.3.2). | None. Only Harvey, or a script reimplementing Harvey's format, can read it. |
| Implementation effort | Low: no crypto code; a custom `Recipient` (~20 lines) for the stanza; key id; recovery-key re-entry rules. | Higher: header, key wrap, segmenting, Crockford Base32 recovery key with its own checksum, all with their own test vectors. |
| Build weight | +62 crates (59 macOS-only), ~27 of them age's localisation stack (`i18n-embed`, `fluent*`, not optional). Clean scratch build 11.9 s. | +13 crates, clean scratch build 4.5 s. |

**Performance does not decide.** Even the slowest case (A, default build)
is at least 240 MB/s, B's slowest is 105 MB/s, and both are far above what
the destination absorbs: iCloud Drive upload is network-bound (typically
single-digit to tens of MB/s, an assumption, not measured), and Harvey's
databases are expected to be far below a gigabyte. B's edge with the ARMv8
flags is real but irrelevant here; A's interoperability, absence of
Harvey-written crypto and frozen format are not.

**`chacha20_force_neon`: production does not set it in v1.** It would speed
A up by 10–60 % (more on small files), which no user would notice at these
sizes, and every `--cfg` flag is one more build difference between local,
CI and release builds. If backup time ever matters, set it only for the Mac
target, in `.cargo/config.toml`:

```toml
[target.aarch64-apple-darwin]
rustflags = ["--cfg", "chacha20_force_neon"]
```

Not in `[build] rustflags` (that applies to every target and invalidates
every cached build), and not only in the release pipeline (#116), which
would make release builds differ from tested ones. NEON is mandatory on
aarch64, so the flag is safe on every Apple Silicon Mac.

### File and archive layout

#### Outer file

- **Name**: `Harvey-YYYYMMDD-HHMMSS.harvey-backup`, the Mac's local time when
  the snapshot was taken (readable in Finder). Ordering and retention (#64)
  use `created_at` from the backup log, never the name. If the name exists,
  #63 adds `-2`, `-3`, … before the extension, and never overwrites.
- **Temp name** while writing: hidden, in the destination folder,
  `.Harvey-<uuid>.partial`; renamed after `fsync` (FR-132). The next backup
  deletes the leftovers, and only files with exactly such a name.
- **Content**: a **plain age v1 file**, no outer Harvey header:

  ```text
  age-encryption.org/v1
  -> X25519 <ephemeral share, base64>
  <wrapped file key, base64>
  -> harvey-v1 <key-id> <format-version>

  -> <random>-grease <random args>
  <random body>
  --- <header MAC, base64>
  <binary payload: 16-byte nonce, then STREAM ChaCha20-Poly1305, 64 KiB plaintext chunks>
  ```

  The X25519 stanza is written first; the `-grease` stanza is age's own
  (random, in every file). Order does not matter to readers: the age CLI
  decrypted files with the `harvey-v1` stanza before and after the X25519
  stanza.

#### The `harvey-v1` stanza (key id and container version)

- Tag `harvey-v1`, two arguments, **empty body** (the empty line after it):
  - `<key-id>`: the first 8 bytes of `SHA-256(recipient)`, where `recipient`
    is the `age1…` string of the backup key, as 16 lower-case hex
    characters. It names the key without revealing it, and is also the
    Keychain account.
  - `<format-version>`: the container format version in decimal, `1` for
    this ADR. It equals the manifest's `format_version`.
- Written by a custom `age::Recipient` that wraps nothing and only returns
  the stanza. Conforming age implementations must skip stanzas they do not
  know (age itself writes a grease stanza in every file to keep them
  honest), and the age CLI 1.3.2 did, in both orders.
- **The header MAC covers it.** Changing a byte of the key id fails
  decryption (spike test `flipped_header_byte_fails`).
- **Read side**: before decrypting, restore may read the stanza (cleartext
  header lines, or a custom `age::Identity` whose `unwrap_stanzas` sees every
  stanza) to pick the identity whose key id matches. Until the MAC is
  checked this is a hint, not a fact: it only chooses which key to try
  first, and a stanza `<format-version>` above what the build supports is
  refused before decryption.
- **Fallback, kept**: if the stanza is missing (a file re-encrypted with a
  plain age tool) or names an unknown key id, restore **tries every stored
  identity**, then asks for the recovery key. The manifest's
  `format_version` is the authoritative version check.

#### Inner archive (the plaintext inside the age stream)

A **POSIX ustar** archive with **exactly two entries, in this order**:

| # | Name | Content |
| --- | --- | --- |
| 1 | `manifest.json` | the manifest below, UTF-8, pretty-printed, followed by `\n`, at most 64 KiB |
| 2 | `harvey.sqlite` | the `VACUUM INTO` snapshot, byte for byte |

Byte level, for each entry (as written by the `tar` crate's
`Header::new_ustar`):

- one 512-byte header block: `name` = the entry name (no directory, no
  `./`), `mode` = `0600`, `uid` = `gid` = `0`, `uname` = `gname` = empty,
  `mtime` = `0` (1970-01-01T00:00:00Z), `typeflag` = `0` (regular file),
  `magic` = `ustar\0`, `version` = `00`, `size` = the content length in
  octal, header checksum set;
- the content, zero-padded to the next multiple of 512 bytes;
- after the second entry, the end-of-archive marker: two 512-byte zero
  blocks. No further padding to a 10 240-byte record.

The archive is therefore reproducible apart from its content. The ustar
octal `size` field caps an entry at 8 GiB − 1: #62 refuses a larger
snapshot with a clear error rather than relying on the GNU base-256
extension.

Restore rules (validated by the spike): read `manifest.json` first; refuse
any other first entry, a non-regular entry, a missing database entry, the
wrong order or a third entry; stream the database to a temp file while
hashing it; then **read the decrypting stream to its end** before
persisting, because the final chunk (and therefore truncation) is only
authenticated when the decryptor reaches it.

The tar route worked: `tar` 0.4 is `MIT OR Apache-2.0`, pure Rust, and the
standard `tar` tool lists and extracts the archive. The fallback
length-prefixed format was not needed.

### Manifest

`manifest.json`, JSON Schema (draft 2020-12):

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Harvey backup manifest",
  "type": "object",
  "required": [
    "format_version",
    "app_version",
    "schema_version",
    "created_at",
    "db_sha256",
    "record_counts"
  ],
  "properties": {
    "format_version": {
      "description": "Container format version. 1 for ADR-007. Equals the harvey-v1 stanza version.",
      "type": "integer",
      "minimum": 1
    },
    "app_version": {
      "description": "Harvey version that wrote the backup (semver).",
      "type": "string",
      "pattern": "^\\d+\\.\\d+\\.\\d+(-[0-9A-Za-z.-]+)?(\\+[0-9A-Za-z.-]+)?$"
    },
    "schema_version": {
      "description": "Database schema version of the snapshot (the migration number).",
      "type": "integer",
      "minimum": 0
    },
    "created_at": {
      "description": "Snapshot time, RFC 3339, UTC, second precision.",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$"
    },
    "db_sha256": {
      "description": "SHA-256 of the plaintext harvey.sqlite entry, lower-case hex.",
      "type": "string",
      "pattern": "^[0-9a-f]{64}$"
    },
    "last_change_log_id": {
      "description": "Optional. Highest change_log id in the snapshot, the rows of recent_matter left out (#74); absent when there is none.",
      "type": "integer",
      "minimum": 0
    },
    "record_counts": {
      "description": "Row count per table, keyed by table name.",
      "type": "object",
      "additionalProperties": { "type": "integer", "minimum": 0 }
    }
  },
  "additionalProperties": true
}
```

Rules:

- **`db_sha256` is the hash of the plaintext snapshot**, the bytes of the
  `harvey.sqlite` entry before encryption. It is not the hash of the
  `.harvey-backup` file.
- `last_change_log_id` is optional: it was added by #62 without a
  `format_version` bump (see the next rule).
- **Unknown fields are ignored on read** (`additionalProperties: true`, and
  the Rust struct does not deny unknown fields). A later minor change may
  add fields without a version bump.
- **A `format_version` higher than the build supports is refused** before
  the database entry is read, with an "update Harvey" error.
- A change that an older reader would misread (a new entry, a different
  layout, a field whose meaning changes) bumps `format_version`.
- `schema_version` follows FR-136: newer refused, older migrated after
  restore.
- Example (fake values):

  ```json
  {
    "format_version": 1,
    "app_version": "1.0.0",
    "schema_version": 12,
    "created_at": "2026-12-01T09:30:45Z",
    "db_sha256": "0000000000000000000000000000000000000000000000000000000000000000",
    "record_counts": { "contact": 0, "invoice": 0, "matter": 0 },
    "last_change_log_id": 1
  }
  ```

### Checksums

- **`db_sha256` is the SHA-256 of the plaintext database snapshot.** Encrypt
  hashes the snapshot in one pass before archiving it; restore recomputes it
  while streaming and compares (FR-136).
- **The outer file's SHA-256** (of the final `.harvey-backup` bytes) is
  recorded in the **backup log**, which lives outside the database (§7), and
  #63 uses it to verify the read-back after the rename.
- Ciphertext integrity does not depend on either: the age header MAC and
  the STREAM tags authenticate every byte, and truncation is detected.
- `docs/SPEC.md` FR-132 now reads "SHA-256 of the database snapshot (the
  encrypted file's SHA-256 is kept in the backup log)".

### Keychain item

| Attribute | Value |
| --- | --- |
| Keychain | the **file-based login keychain** (no `kSecUseDataProtectionKeychain`) |
| Class | `kSecClassGenericPassword` |
| Service (`kSecAttrService`) | `com.harvey.backup-key`; dev builds `com.harvey.dev.backup-key`. Fixed for good once released: under another name Harvey would not find the stored keys |
| Account (`kSecAttrAccount`) | the key id (16 hex characters, as in the stanza) |
| Label (`kSecAttrLabel`) | `Harvey – clé de sauvegarde` |
| Data (`kSecValueData`) | the identity string `AGE-SECRET-KEY-1…`, UTF-8 (74 bytes) |
| Synchronisable | `kSecAttrSynchronizable = false` |
| Access control | the default ACL that `SecItemAdd` creates: only the creating application (Harvey.app's designated requirement) reads without a prompt |

The device-local reference to the active key id is a device-local setting
(FR-142), not in the database, so a restore never points Harvey at a key it
does not have.

**Device-only, not synchronisable.**

- For: the key never leaves the Mac through Apple's sync. FR-131 already
  says another Mac needs the recovery key, so iCloud Keychain sync would
  only weaken the separation between the backups (in iCloud Drive) and
  their key (it would then also be in the same Apple account).
- Against: with iCloud Keychain sync, a second Mac signed into the same
  account could restore without the recovery key. Losing the Mac and the
  recovery key loses the backups. Harvey accepts this: the recovery-key
  screen (#66) is the mitigation.

**Why the login keychain and not the data-protection keychain.** The
data-protection keychain (the only one with
`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) refused the spike with
`-34018` (`errSecMissingEntitlement`). On macOS it requires a keychain
access group, a restricted entitlement that only a provisioning profile can
grant. Harvey.app is Developer ID-signed and notarised without a profile
(ADR-001), so that keychain is not available to it. The login keychain with
an ACL that trusts only Harvey.app, not synchronisable, is the decision. It
is weaker in one way: another binary asking for the item gets a user prompt
("… wants to use your confidential information …"), not a hard refusal.

**How `harvey-mcp` and the widget are kept out.**

- The `KeyStore` trait and its Security-framework implementation live in
  `harvey-backup`, which **only Harvey.app links** (through the feature
  `backup` of `harvey-core`). `harvey-mcp` and `harvey-ffi` (the widget) link
  `harvey-core` without it. #62 adds a test that fails if
  `cargo tree -p harvey-mcp` or `cargo tree -p harvey-ffi` contains
  `objc2-security` (or the implementation crate).
- The widget is sandboxed with no keychain access group: it cannot read
  login-keychain items of other apps.
- `harvey-mcp` is not sandboxed, but the item's ACL does not trust it: a
  read would prompt, naming `harvey-mcp`, and should be denied.

**Dev builds.** An ad-hoc signed dev build has a new code identity (cdhash)
on every rebuild, so each rebuild is "another binary" to the ACL and
prompts. Dev builds use the separate `.dev` service, so they never touch the
production item, and tests use the fake `KeyStore`.

**TO VERIFY** (the agent sandbox denies `~/Library/Keychains`, so the
file-based keychain returned `-60008`, which says nothing about Harvey).
Runbook: [`docs/keychain-check.md`](../keychain-check.md) (checks 1 to 3):

1. `KeychainKeyStore` stores, reads back and deletes the item in the login
   keychain (`SecItemAdd` / `SecItemCopyMatching` / `SecItemDelete` → 0).
2. With the item kept, `security find-generic-password -w` (another binary)
   triggers a prompt, and fails after "Deny".
3. A rebuilt ad-hoc binary is also prompted.
4. On a Developer ID-signed Harvey.app (#117): an update re-signed with the
   same identity keeps access without a prompt.

These checks are part of **#62's acceptance** (4 when #117 can sign).

### Recovery key

- **Format: the age X25519 identity itself**, `AGE-SECRET-KEY-1` followed by
  58 Bech32 characters (52 for the 32-byte key, 6 for the checksum), 74
  characters in all. The Bech32 checksum detects any error in up to 4
  characters.
- **Printed and displayed** in upper case, the prefix on its own line, then
  the 58 characters in groups of 4 (14 groups and a final group of 2),
  5 groups per line, in a monospace font:

  ```text
  AGE-SECRET-KEY-1
  EXAM PLEE XAMP LEEX AMPL
  EEXA MPLE EXAM PLEE XAMP
  LEEX AMPL EEXA MPLE EX
  ```

  (A placeholder: this is not a key.)
- **Re-entry rules**:
  - leading and trailing whitespace is ignored;
  - the `AGE-SECRET-KEY-1` prefix is matched case-insensitively, and its
    dashes may be typographic ones (editors substitute them);
  - a leading byte order mark is ignored;
  - after the prefix, spaces, tabs, dashes and line breaks are ignored;
  - the result is upper-cased and parsed by age
    (`x25519::Identity::from_str`);
  - a pasted identity file is accepted too: `#` lines and blank lines are
    skipped.
- **Errors**: a wrong prefix, a wrong length, a character outside the Bech32
  alphabet or a checksum failure gives **"clé de récupération invalide"**,
  before any decryption is attempted. A well-formed key that does not open
  the file gives **"clé incorrecte ou sauvegarde endommagée"**: age reports
  a tampered X25519 stanza exactly like a wrong key (`NoMatchingKeys`), so
  the message must not claim the key is wrong.
- **Export**: a standard age identity file, usable as is with `age -d -i`:

  ```text
  # created: 2026-12-01T09:30:45Z
  # public key: age1…
  AGE-SECRET-KEY-1…
  ```

  Default name `Harvey-cle-de-recuperation.txt`, written with mode 0600
  through the native save panel (`backup_recovery_key_export`, §10).
- **Restore on another Mac**, with only the backup file and the recovery
  key: Harvey's restore wizard accepts the typed or exported key, and stores
  it in that Mac's Keychain only if the user then makes it that Mac's backup
  key. Without Harvey:
  `age -d -i Harvey-cle-de-recuperation.txt Harvey-….harvey-backup | tar x`
  gives `manifest.json` and `harvey.sqlite`, checkable with
  `shasum -a 256 harvey.sqlite` against `db_sha256`.
- **Which key an import makes active** (#65, changed by #64): the imported
  key becomes this Mac's backup key, marked as saved, when there is no active
  key, when the active one is missing or unreadable, or when the user **never
  confirmed that the active one is saved**. Harvey makes a key by itself for
  its first local copy, 30 s after the first launch: without this last case, a
  user who restores on a new Mac would have a second key to save. The replaced
  key stays in the Keychain and still opens its own files. A usable key
  confirmed as saved is never replaced by an import. Accepted limit: folder
  backups already made with a replaced, never-saved key can only be opened on
  this Mac; the next backup uses the imported key.
- **The copy before a migration** (#64) is the one exception to "a missing key
  is never replaced": the user cannot type the recovery key before Harvey
  starts. That copy uses another stored key, or a new one that is stored but
  not made active, so only this Mac opens it. A refused or locked Keychain
  still stops the start: the key may be there.
- **UX constraints for #66**:
  - shown on screen **once**, at setup; afterwards Settings › Sauvegarde
    offers only the export to a file (`backup_recovery_key_export`), never a
    second on-screen display (whether the export asks for the Mac password
    is #66's call). Rust enforces it: once
    `backup_recovery_key_confirm_saved` recorded the confirmation,
    `backup_recovery_key_export("display")` is refused;
  - backups stay off until the user **confirms explicitly** that the key is
    saved (printed or exported); the persistent warning stays until then;
  - **never logged**, never in an error payload, a crash report or the
    database; the Rust wrapper
    has a redacting `Debug` (the spike's `AgeKey` shows only the public
    recipient) and the string is zeroised after use.

**Why not a passphrase.** The age spec forbids a scrypt (passphrase) stanza
next to any other stanza in a file, and the `age` crate refuses it
(`MixedRecipientAndPassphrase`, checked by the spike). A passphrase cannot be
a second recovery path in the same file.

### Rotation

Out of v1 scope: there is one key per installation, and no UI to change it.
The format already allows it:

- every file names its key (the `harvey-v1` key id), and the Keychain holds
  one item per key id (account = key id), so several keys can coexist;
- restore picks the key by id, and falls back to trying every stored
  identity;
- age can encrypt to several recipients, so a later version can encrypt to
  the old and the new key during a transition, or simply write new backups
  with the new key while keeping the old one for older files.

A rotation feature would add: generate a new identity, show the new recovery
key, keep the old identity until no retained backup uses it.

### Test-vector plan (#62)

Committed with #62 under `crates/harvey-backup/tests/fixtures/backup-v1/`
(age encryption is randomised, so the vectors are decrypt-side):

| File | What |
| --- | --- |
| `fixture.sqlite` | a small SQLite DB with synthetic rows (no personal data), large enough for 3 or more 64 KiB chunks (~200 KiB) |
| `test-identity.txt` | a fixed **TEST-ONLY** identity, with a `# TEST ONLY: never use for real data` comment, never a key used anywhere else |
| `fixture.harvey-backup` | the fixture DB encrypted to that identity by Harvey's writer, with the `harvey-v1` stanza |
| `expected-manifest.json` | the manifest it must yield |
| `README.md` | how the files were made, and the regeneration command |

Tests:

- Harvey decrypts `fixture.harvey-backup` with `test-identity.txt`: the
  manifest equals `expected-manifest.json`, the restored bytes equal
  `fixture.sqlite`, `db_sha256` matches.
- Variants built at test time from the committed file: a flipped byte in the
  header, the `harvey-v1` stanza, the X25519 stanza, a middle chunk and the
  last chunk; truncation of the last chunk and at a 64 KiB chunk boundary;
  a wrong identity. Each fails with its typed error (the X25519-stanza flip
  and the wrong identity give "wrong key or damaged"), and no file is left
  in the temp dir or the destination.
- A manifest with `format_version: 2` and an extra unknown field: the first
  refused, the second accepted (unit tests on the parser).
- **CLI cross-check** (manual, or an optional CI job, not required): the
  `age` CLI and **`rage`** decrypt `fixture.harvey-backup` with
  `test-identity.txt`, and `tar t` lists `manifest.json` then
  `harvey.sqlite`. This is also where `rage`'s handling of the `harvey-v1`
  stanza is confirmed.
- If a secret scanner is added to CI, the fixture directory is allowlisted
  for `AGE-SECRET-KEY-1`.

## Consequences (positive / negative / follow-ups)

Positive:

- No Harvey-written cryptography: nonces, key wrapping and chunking are
  age's, under a published, frozen format with several implementations.
- A backup stays readable without Harvey, with `age` (or `rage`) and `tar`,
  using only the file and the recovery key.
- Streaming with flat memory (~6 MiB) whatever the database size.

Negative:

- +62 crates, mostly age's mandatory localisation stack, and a longer clean
  build (11.9 s against 4.5 s for B, scratch crates).
- **Two advisories** come with age and are ignored (owner-approved 2026-12-11, expiry 2027-02-28, tracked in #62):
  RUSTSEC-2026-0620 (`curve25519-dalek` 4.1.3, AVX-512 nightly-only backend,
  not reachable from a stable build on Apple Silicon, and x25519 is
  unaffected) and RUSTSEC-2026-0173 (`proc-macro-error2` unmaintained,
  build-time only). The entries and their analysis are in
  [`proposed-advisory-ignores.md`](evidence/007-backup/proposed-advisory-ignores.md).
- The login keychain prompts rather than refuses another binary (above).
- A tampered X25519 stanza and a wrong key cannot be told apart.

Follow-ups:

- **#62** (snapshot, encrypt, manifest, `KeyStore`, recovery key):
  - pipeline: `VACUUM INTO` a temp file in the local container →
    `PRAGMA integrity_check` → hash the snapshot (`db_sha256`) → ustar
    (`manifest.json`, `harvey.sqlite`) → age (X25519 + `harvey-v1` stanza)
    → hidden temp file in the destination → `fsync` → rename; the temp file
    is deleted on any error; the database is hashed again while it is
    archived, and a digest that differs from `db_sha256` fails the backup
    (as in the spike), so a backup that cannot be restored is never written.
    That costs one more SHA-256 pass over the snapshot (not measured: the
    benchmark evidence predates it);
  - `age = "=0.11.5"` and `age-core` move from dev-dependencies to
    `harvey-backup`'s dependencies once the advisory ignores are approved;
    the spike example is deleted;
  - a `KeyStore` trait in `harvey-core` (`load(key_id)`, `store(identity)`,
    `list()`, `delete(key_id)`), the macOS implementation linked by
    Harvey.app only, a fake for tests and `fake-platform`, and the
    `cargo tree` test keeping it out of `harvey-mcp` and `harvey-ffi`;
  - the recovery-key parser and formatter with the rules above;
  - the test vectors above, and the Keychain TO VERIFY runbook in its
    acceptance;
  - FR-135 local safety copies use the same format and key.
- **#65** (restore engine): pick the key by stanza key id, fall back to
  every stored identity, then the recovery key; refuse a higher
  `format_version` (stanza or manifest) or `schema_version`; verify
  `db_sha256`; drain the stream before persisting; decrypt only into a temp
  file under the local container, deleted on any error, so **no partial
  plaintext** ever reaches the live database or the destination; map errors
  to "clé de récupération invalide", "clé incorrecte ou sauvegarde
  endommagée" (both required), and, as proposed wording that #66 may
  change, "sauvegarde endommagée ou incomplète" and "sauvegarde créée par
  une version plus récente de Harvey".
- **#66** (Settings › Sauvegarde and onboarding): the recovery-key screen
  (shown once, grouped display, print, export as an age identity file,
  explicit "j'ai sauvegardé ma clé" confirmation), the re-entry field with
  the rules above, the restore error messages above, and "chiffré" in the
  backup status (FR-139).
- **#63** (writer): the backup log records, per file, the name, `created_at`,
  key id, size and **SHA-256 of the encrypted file**, and the writer
  verifies the read-back against it.
- **#64** (retention): it deletes only a file that this Mac's backup log
  knows as written and read back, with its logged size. A file that the log
  does not know (another Mac's, or older than a lost log) is never deleted.
  Dates come from the log's `created_at`. It runs only after a good backup,
  and not while the live database is damaged. The log keeps the entry of a
  deleted file, with `pruned_at`. A backup made while the live database was
  damaged never takes a sound one's place, and a restore keeps the retention
  settings of the live database.
- **#116** (release pipeline): no `--cfg` flag needed; see Alternatives for
  the provisioning-profile option.

## Alternatives considered

- **B. AES-256-GCM STREAM (`aes-gcm` 0.10.3)**: works, lighter, no
  advisory, fastest with the ARMv8 flags (see [Comparison](#comparison)).
  Rejected: every part of the format (header, key wrap, nonce prefix,
  recovery-key encoding) is Harvey's own, to specify, audit and keep
  readable forever, with no outside tool to decrypt a backup if Harvey is
  gone.
- **`ring` / `aws-lc-rs`** (on paper): both pass the licence allowlist, but
  need a C compiler, add a C supply chain, and have no streaming AEAD API, so
  Harvey would still hand-roll STREAM as in B. Nothing gained over B.
- **`age` 0.12.1**: see [Decision](#decision) (RUSTSEC-2026-0387, which
  cannot be argued away like the 0.11.5 findings).
- **Passphrase (scrypt) recipient** as the recovery path: see
  [Recovery key](#recovery-key); a passphrase-only file would also need the
  passphrase for every automatic backup.
- **Key id only in the backup log** (no custom stanza): kept as the fallback
  path (try every stored identity), but a self-describing file is simpler
  and survives the backup log being lost; the age CLI ignores the stanza.
- **Data-protection keychain with
  `AfterFirstUnlockThisDeviceOnly`**: needs a keychain access group, which
  needs a provisioning profile. Possible later: #116 could embed a
  **Developer ID provisioning profile** granting
  `keychain-access-groups` = `$(TeamID).com.fusily.harvey`. Pros: hard
  refusal instead of a prompt for other binaries, device-only accessibility
  class, the iOS-style keychain Apple recommends. Cons: a profile to create,
  renew and embed in the signing pipeline, a change to ADR-001's
  entitlement model, and the profile must also be right in dev builds or
  the Keychain fails with `-34018`. Not worth it for v1; revisit with #116
  if the prompt behaviour is judged too weak.
- **iCloud Keychain sync** (`kSecAttrSynchronizable = true`): would let a
  second Mac restore without the recovery key, but puts the key in the same
  Apple account as the backups and needs the data-protection keychain
  anyway. Rejected (see Keychain item).
- **A minimal length-prefixed container** instead of ustar: not needed; tar
  worked and keeps the `| tar x` last-resort path.

## Evidence (spike results, measurements, links to prototype code)

- Prototype (deleted by #62, last present in commit `fbd41d5`):
  `crates/harvey-backup/examples/encryption_spike.rs` and
  `crates/harvey-backup/examples/encryption_spike/` (options A and B behind
  one CLI; `opt_a.rs` has the `harvey-v1` stanza recipient, `container.rs`
  the ustar archive and manifest, `recovery.rs` B's recovery key,
  `keychain.rs` the probe). Its tests (round trip, tamper in header, middle
  and last chunk, truncation, wrong key, newer `format_version`, wrong entry
  order, redacting `Debug`, temp-file cleanup) run on Linux and macOS in
  `cargo test --workspace`.
- [`evidence/007-backup/README.md`](evidence/007-backup/README.md): method,
  results table, build impact, licences, `ring`/`aws-lc-rs`, notes.
- [`evidence/007-backup/bench-default.txt`](evidence/007-backup/bench-default.txt)
  and [`bench-armv8.txt`](evidence/007-backup/bench-armv8.txt): raw
  benchmark runs, 200 MB and 2 GB, 3 runs each, wall, user+sys, max RSS.
- [`evidence/007-backup/interop.txt`](evidence/007-backup/interop.txt): the
  age CLI 1.3.2 decrypts option A files with the `harvey-v1` stanza in both
  orders, `tar` lists and extracts them, the wrong key is refused, scrypt
  cannot be mixed.
- [`evidence/007-backup/keychain.md`](evidence/007-backup/keychain.md):
  `-34018` on the data-protection keychain, the sandbox-blocked login
  keychain, and the spike's first runbook, superseded by
  [`docs/keychain-check.md`](../keychain-check.md).
- [`evidence/007-backup/cargo-deny.txt`](evidence/007-backup/cargo-deny.txt)
  and
  [`proposed-advisory-ignores.md`](evidence/007-backup/proposed-advisory-ignores.md):
  the `cargo deny` result and the advisory analysis.

## Open questions

- **Advisory ignores** for RUSTSEC-2026-0620 and RUSTSEC-2026-0173:
  approved and applied (expiry 2027-02-28); #62 revisits them when age
  moves to `curve25519-dalek` >= 5.1.
- **Keychain behaviour** (login keychain store and read, prompt for another
  binary, prompt after an ad-hoc rebuild, no prompt after a same-identity
  update): TO VERIFY with [`docs/keychain-check.md`](../keychain-check.md),
  in #62's acceptance (the update check once #117 signs).
- **`rage`**: not installable in the agent sandbox, so its handling of the
  `harvey-v1` stanza is untested. The age spec requires skipping unknown
  stanzas; confirmed by #62's CLI cross-check on the test vector.
- **M1 throughput**: measured on an M3 only. Optional re-run by the user;
  not decision-relevant given the margins.
- **Data-protection keychain via a Developer ID provisioning profile**:
  see [Alternatives](#alternatives-considered); revisit with #116.
