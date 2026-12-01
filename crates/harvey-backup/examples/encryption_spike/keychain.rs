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
    let (class, generic, attr_service, attr_account, sync, value, return_data, limit, limit_one) = unsafe {
        (
            kSecClass,
            kSecClassGenericPassword,
            kSecAttrService,
            kSecAttrAccount,
            kSecAttrSynchronizable,
            kSecValueData,
            kSecReturnData,
            kSecMatchLimit,
            kSecMatchLimitOne,
        )
    };
    // SAFETY: as above.
    let (data_protection, accessible, after_first_unlock) = unsafe {
        (
            kSecUseDataProtectionKeychain,
            kSecAttrAccessible,
            kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        )
    };

    let mut base_keys: Vec<&CFString> = vec![class, attr_service, attr_account, sync];
    let mut base_values: Vec<&CFType> =
        vec![generic.as_ref(), service.as_ref(), account.as_ref(), no];
    if matches!(keychain, Keychain::DataProtection) {
        base_keys.push(data_protection);
        base_values.push(yes);
    }
    let dict = |extra_keys: &[&CFString],
                extra_values: &[&CFType]|
     -> CFRetained<CFDictionary<CFString, CFType>> {
        let keys: Vec<&CFString> = base_keys
            .iter()
            .copied()
            .chain(extra_keys.iter().copied())
            .collect();
        let values: Vec<&CFType> = base_values
            .iter()
            .copied()
            .chain(extra_values.iter().copied())
            .collect();
        CFDictionary::from_slices(&keys, &values)
    };

    // Start clean (a previous run may have left the item).
    let query = dict(&[], &[]);
    // SAFETY: `query` is a valid CFDictionary of CFString keys to CF values.
    let status = unsafe { SecItemDelete(query.as_opaque()) };
    report("SecItemDelete (cleanup before)", status);

    let add = if matches!(keychain, Keychain::DataProtection) {
        dict(
            &[value, accessible],
            &[data.as_ref(), after_first_unlock.as_ref()],
        )
    } else {
        dict(&[value], &[data.as_ref()])
    };
    // SAFETY: valid attribute dictionary; a null `result` is allowed.
    let status = unsafe { SecItemAdd(add.as_opaque(), std::ptr::null_mut()) };
    report("SecItemAdd", status);
    if status != errSecSuccess {
        return;
    }

    let read = dict(&[return_data, limit], &[yes, limit_one.as_ref()]);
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
    let query = dict(&[], &[]);
    // SAFETY: as for the first delete.
    let status = unsafe { SecItemDelete(query.as_opaque()) };
    report("SecItemDelete", status);
}

fn report(what: &str, status: i32) {
    // SAFETY: any OSStatus is accepted; `reserved` must be null.
    let message = unsafe { SecCopyErrorMessageString(status, std::ptr::null_mut()) };
    println!(
        "  {what}: OSStatus {status} ({})",
        message.map_or_else(|| "no message".to_owned(), |m| m.to_string())
    );
}
