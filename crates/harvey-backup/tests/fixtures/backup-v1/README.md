# Backup test vectors, format version 1

A backup written by Harvey's own writer (ADR-007), which every later version must still open. `tests/vectors.rs` opens
it, and builds every damaged variant from it (tampering, truncation, wrong key).

| File | What |
| --- | --- |
| `fixture.sqlite` | the plaintext snapshot: a Harvey database with synthetic rows (random text, one made-up name) |
| `test-identity.txt` | **TEST-ONLY key.** It is public: never use it for real data |
| `fixture.harvey-backup` | `fixture.sqlite` and its manifest, encrypted to that key |
| `expected-manifest.json` | the manifest inside |

`AGE-SECRET-KEY-1` in this directory is not a leaked secret: allowlist the directory if a secret scanner is added.

## Decrypt without Harvey

From this directory, with [`age`](https://github.com/FiloSottile/age), or `rage` with the same arguments:

```sh
mkdir -p /tmp/harvey-vector
age -d -i test-identity.txt fixture.harvey-backup | tar x -C /tmp/harvey-vector
cmp /tmp/harvey-vector/harvey.sqlite fixture.sqlite
diff /tmp/harvey-vector/manifest.json expected-manifest.json
```

`tar` extracts `manifest.json`, then `harvey.sqlite`. Both comparisons print nothing.

## Regenerate

Do not: a released file must stay readable, so a change that breaks these vectors is a bug or a new format version,
which gets its own directory (`backup-v2/`). They were made with:

```sh
cargo test -p harvey-backup --locked --test vectors -- --ignored regenerate
```
