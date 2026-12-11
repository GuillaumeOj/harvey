//! `keychain-probe` (macOS only): stores, reads back and deletes a generic
//! password item, service `com.fusily.harvey.dev.backup-key`, not
//! synchronisable, in two keychains:
//!
//! 1. the file-based login keychain (no `kSecUseDataProtectionKeychain`);
//! 2. the data-protection keychain (`kSecUseDataProtectionKeychain = true`,
//!    `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`).
//!
//! Prints `OSStatus` codes and Apple's messages only. The stored value is 32
//! random bytes compared in memory; it is never printed. With `keep`, the
//! login-keychain item is left in place so another binary (`security
//! find-generic-password`) can be tried against its ACL; delete it with
//! `security delete-generic-password -s com.fusily.harvey.dev.backup-key -a
//! encryption-spike-probe`.

use objc2_core_foundation::{CFBoolean, CFData, CFDictionary, CFRetained, CFString, CFType};
use objc2_security::{
    SecCopyErrorMessageString, SecItemAdd, SecItemCopyMatching, SecItemDelete, errSecSuccess,
    kSecAttrAccessible, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, kSecAttrAccount,
    kSecAttrService, kSecAttrSynchronizable, kSecClass, kSecClassGenericPassword, kSecMatchLimit,
    kSecMatchLimitOne, kSecReturnData, kSecUseDataProtectionKeychain, kSecValueData,
};
use zeroize::Zeroizing;

const SERVICE: &str = "com.fusily.harvey.dev.backup-key";
const ACCOUNT: &str = "encryption-spike-probe";

#[derive(Debug, Clone, Copy)]
enum Keychain {
    FileBasedLogin,
    DataProtection,
}

pub fn probe(keep: bool) {
    println!("# Keychain probe: service {SERVICE}, account {ACCOUNT}, not synchronisable");
    for keychain in [Keychain::FileBasedLogin, Keychain::DataProtection] {
        println!("\n## {keychain:?}");
        probe_one(
            keychain,
            keep && matches!(keychain, Keychain::FileBasedLogin),
        );
    }
}

fn probe_one(keychain: Keychain, keep: bool) {
    let mut secret = Zeroizing::new([0_u8; 32]);
    if getrandom::fill(secret.as_mut()).is_err() {
        println!("no system randomness");
        return;
    }
    let service = CFString::from_str(SERVICE);
    let account = CFString::from_str(ACCOUNT);
    let data = CFData::from_bytes(secret.as_ref());
    let yes: &CFType = CFBoolean::new(true).as_ref();
    let no: &CFType = CFBoolean::new(false).as_ref();

    // SAFETY: the `kSec…` items are immutable `CFString` constants exported by
    // Security.framework, valid for the life of the process.
    let k = unsafe {
        Keys {
            class: kSecClass,
            generic: kSecClassGenericPassword,
            service: kSecAttrService,
            account: kSecAttrAccount,
            sync: kSecAttrSynchronizable,
            value: kSecValueData,
            return_data: kSecReturnData,
            limit: kSecMatchLimit,
            limit_one: kSecMatchLimitOne,
            data_protection: kSecUseDataProtectionKeychain,
            accessible: kSecAttrAccessible,
            after_first_unlock: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        }
    };

    let mut base: Vec<(&CFString, &CFType)> = vec![
        (k.class, k.generic.as_ref()),
        (k.service, service.as_ref()),
        (k.account, account.as_ref()),
        (k.sync, no),
    ];
    if matches!(keychain, Keychain::DataProtection) {
        base.push((k.data_protection, yes));
    }
    let dict = |extra: &[(&CFString, &CFType)]| -> CFRetained<CFDictionary<CFString, CFType>> {
        let (keys, values): (Vec<&CFString>, Vec<&CFType>) =
            base.iter().chain(extra).copied().unzip();
        CFDictionary::from_slices(&keys, &values)
    };

    // Start clean (a previous run may have left the item).
    delete(&dict(&[]), "SecItemDelete (cleanup before)");

    let add = if matches!(keychain, Keychain::DataProtection) {
        dict(&[
            (k.value, data.as_ref()),
            (k.accessible, k.after_first_unlock.as_ref()),
        ])
    } else {
        dict(&[(k.value, data.as_ref())])
    };
    // SAFETY: valid attribute dictionary; a null `result` is allowed.
    let status = unsafe { SecItemAdd(add.as_opaque(), std::ptr::null_mut()) };
    report("SecItemAdd", status);
    if status != errSecSuccess {
        return;
    }

    let read = dict(&[(k.return_data, yes), (k.limit, k.limit_one.as_ref())]);
    let mut result: *const CFType = std::ptr::null();
    // SAFETY: valid query; `result` is a valid out-pointer for a +1 CFTypeRef.
    let status = unsafe { SecItemCopyMatching(read.as_opaque(), &raw mut result) };
    report("SecItemCopyMatching", status);
    if status == errSecSuccess {
        match std::ptr::NonNull::new(result.cast_mut()) {
            Some(ptr) => {
                // SAFETY: SecItemCopyMatching returns a +1 reference (Copy rule)
                // that we now own.
                let object: CFRetained<CFType> = unsafe { CFRetained::from_raw(ptr) };
                let same = object
                    .downcast_ref::<CFData>()
                    .map(|d| Zeroizing::new(d.to_vec()))
                    .is_some_and(|bytes| bytes.as_slice() == &secret[..]);
                println!(
                    "  read back: {}",
                    if same {
                        "same 32 bytes"
                    } else {
                        "DIFFERENT or not data"
                    }
                );
            }
            None => println!("  read back: null result"),
        }
    }

    if keep {
        println!(
            "  item kept (--keep): try `security find-generic-password -s {SERVICE} -a {ACCOUNT} -w`"
        );
        return;
    }
    delete(&dict(&[]), "SecItemDelete");
}

/// The Security framework constants the probe uses.
struct Keys {
    class: &'static CFString,
    generic: &'static CFString,
    service: &'static CFString,
    account: &'static CFString,
    sync: &'static CFString,
    value: &'static CFString,
    return_data: &'static CFString,
    limit: &'static CFString,
    limit_one: &'static CFString,
    data_protection: &'static CFString,
    accessible: &'static CFString,
    after_first_unlock: &'static CFString,
}

fn delete(query: &CFDictionary<CFString, CFType>, what: &str) {
    // SAFETY: `query` is a valid CFDictionary of CFString keys to CF values.
    let status = unsafe { SecItemDelete(query.as_opaque()) };
    report(what, status);
}

fn report(what: &str, status: i32) {
    // SAFETY: any OSStatus is accepted; `reserved` must be null.
    let message = unsafe { SecCopyErrorMessageString(status, std::ptr::null_mut()) };
    println!(
        "  {what}: OSStatus {status} ({})",
        message.map_or_else(|| "no message".to_owned(), |m| m.to_string())
    );
}
