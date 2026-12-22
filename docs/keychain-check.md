# Keychain check (run by hand)

The backup key is a generic password item in the macOS login keychain
([ADR-007](adr/007-backup-encryption.md)). CI and the agent sandbox cannot use a real keychain, so checks 1 to 3 of the
ADR's "TO VERIFY" list are run once by a person, in their own terminal, from the repository root.

Everything here uses the throwaway service `com.harvey.test.keychain-check` and the public test key of
`crates/harvey-backup/tests/fixtures/backup-v1/` (key id `4b5dabe10a788403`). The real services, `com.harvey.backup-key`
and `com.harvey.dev.backup-key`, are never touched.

## 1. Store, load, list, delete, duplicate, missing

```sh
HARVEY_KEYCHAIN_CHECK_KEEP=1 cargo test -p harvey-backup --lib --locked -- --ignored --exact --nocapture keychain::tests::real::login_keychain_round_trip
```

Expected: no prompt, `kept: service com.harvey.test.keychain-check, account 4b5dabe10a788403`, and
`test result: ok. 1 passed`. `HARVEY_KEYCHAIN_CHECK_KEEP=1` leaves that one item for check 2. Without it, the test
deletes everything it stored, also when it fails.

## 2. Another program gets a prompt

```sh
security find-generic-password -s com.harvey.test.keychain-check -a 4b5dabe10a788403 -w
```

Expected: macOS says that `security` wants to use the confidential information stored in "Harvey – clé de sauvegarde".
Click **Deny**, never "Always Allow". The command then fails and prints no `AGE-SECRET-KEY-1…` line.

## 3. A rebuilt binary gets a prompt too

An ad-hoc signed binary has a new identity at every build, so for the keychain it is another program, as `security` is
in check 2. To see it directly, run the test from a different build while the item of check 1 is still there:

```sh
cargo test -p harvey-backup --lib --locked --features dev-ids -- --ignored --exact keychain::tests::real::login_keychain_round_trip
```

Expected: the same prompt, this time for `harvey_backup-…`. Click **Deny**: the test **must fail** with `AccessDenied`
(not `Missing`).

## Clean up

```sh
security delete-generic-password -s com.harvey.test.keychain-check
```

Repeat it until it answers "The specified item could not be found in the keychain". It may do so at once: the failed
test of check 3 also tries to clean up.

## What to report

For each check: whether the prompt appeared, and the last line of the output. An error `Other { code: … }` holds the
`OSStatus`, which `security error <code>` explains.

Check 4 of the ADR (an update signed with the same Developer ID keeps access without a prompt) needs a signed
Harvey.app: #117.
