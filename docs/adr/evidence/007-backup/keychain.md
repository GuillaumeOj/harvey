# ADR-007 evidence: Keychain probe

> **Superseded** by [`docs/keychain-check.md`](../../../keychain-check.md), which is the runbook to use. The probe below
> was deleted with the spike by #62; this file is kept as the record of what was observed.

Probe: `encryption_spike keychain-probe` (`crates/harvey-backup/examples/encryption_spike/keychain.rs`, macOS only).
It stores 32 random bytes as a generic password (`kSecClassGenericPassword`, service
`com.fusily.harvey.dev.backup-key`, account `encryption-spike-probe`, `kSecAttrSynchronizable = false`), reads it
back (`kSecReturnData`), compares in memory and deletes it, in two keychains:

1. **file-based login keychain**: no `kSecUseDataProtectionKeychain`;
2. **data-protection keychain**: `kSecUseDataProtectionKeychain = true`,
   `kSecAttrAccessible = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`.

The binary is the release example, **ad-hoc signed** by the linker (`codesign -dv`: `flags=0x20002(adhoc,linker-signed)`,
no entitlements, no provisioning profile), run from the agent's sandboxed shell.

## Observed (agent sandbox, 2026-12-01)

```text
# Keychain probe: service com.fusily.harvey.dev.backup-key, account encryption-spike-probe, not synchronisable

## FileBasedLogin
  SecItemDelete (cleanup before): OSStatus -25300 (The specified item could not be found in the keychain.)
  SecItemAdd: OSStatus -60008 (Unable to obtain authorization for this operation.)

## DataProtection
  SecItemDelete (cleanup before): OSStatus -34018 (A required entitlement is not present.)
  SecItemAdd: OSStatus -34018 (A required entitlement is not present.)
```

Reading:

- **Data-protection keychain: refused, `errSecMissingEntitlement` (-34018).** This result is not a sandbox artefact:
  on macOS the data-protection keychain needs the calling binary to carry a keychain access group
  (`keychain-access-groups`, or the default `$(TeamID).$(bundle-id)` application identifier), and that entitlement is
  restricted: it must be authorised by a provisioning profile. An ad-hoc binary without a profile is refused.
  Consistent with ADR-001: Harvey.app is Developer ID-signed and notarised. Unless it embeds a Developer ID
  provisioning profile that grants a keychain access group, it **cannot** use the data-protection keychain, and so
  cannot use `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (that attribute only exists there).
- **File-based login keychain: `-60008` (`errAuthorizationInternal`) in the agent sandbox.** The agent's sandbox
  denies `~/Library/Keychains`, so this result says nothing about Harvey. **TO VERIFY** with the runbook below.

## Runbook for the user (outside the agent sandbox), marked TO VERIFY in ADR-007

Run in your own terminal, from the repository root:

```sh
cargo build -p harvey-backup --example encryption_spike --release --locked
S=target/release/examples/encryption_spike

# 1. Store, read back and delete in both keychains.
$S keychain-probe
#    Expected: FileBasedLogin → SecItemAdd 0, SecItemCopyMatching 0, "read back: same 32 bytes", SecItemDelete 0.
#              DataProtection → -34018 (missing entitlement), as in the agent run.

# 2. Leave the login-keychain item in place, then try it from another binary.
$S keychain-probe --keep yes
security find-generic-password -s com.fusily.harvey.dev.backup-key -a encryption-spike-probe -w
#    Expected: macOS asks "security wants to use your confidential information stored in … in your keychain"
#    (the item's ACL trusts only the binary that created it). Click "Deny": the command must fail
#    (errSecAuthFailed / "User interaction is not allowed" when run without a GUI session). Do NOT click
#    "Always Allow". Note: an ad-hoc signature changes on every rebuild, so a rebuilt spike is "another binary" too.

# 3. Clean up.
security delete-generic-password -s com.fusily.harvey.dev.backup-key -a encryption-spike-probe
```

Record for each step: the `OSStatus` lines, and whether the prompt appeared in step 2.

## Consequences for #62 (to be decided in ADR-007)

- Keychain: the file-based login keychain, generic password, `kSecAttrSynchronizable = false` (device-only). Its ACL
  trusts the creating app (Harvey.app's designated requirement: Developer ID, team id, bundle id), so a re-signed
  update of the same app keeps access, and another binary gets a prompt. That is weaker than a hard refusal.
- `harvey-mcp` and the widget are kept out by construction: neither links the `KeyStore` (crate-dependency rule plus
  a test in #62). The widget is sandboxed without a keychain access group.
- The data-protection keychain becomes possible only if Harvey.app ships a Developer ID provisioning profile with a
  keychain access group (ADR-001 would have to change).
