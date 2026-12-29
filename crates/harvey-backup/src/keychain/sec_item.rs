//! The `SecItem…` calls, and nothing else: no rule to test without a real keychain.
#![allow(unsafe_code)] // reason: Security.framework has a C interface only.

use std::ptr::{self, NonNull};

use objc2_core_foundation::{
    CFArray, CFBoolean, CFData, CFDictionary, CFIndex, CFMutableData, CFRetained, CFString, CFType,
};
use objc2_security::{
    SecItemAdd, SecItemCopyMatching, SecItemDelete, SecItemUpdate, errSecAllocate, errSecDecode,
    errSecSuccess, kSecAttrAccount, kSecAttrLabel, kSecAttrService, kSecAttrSynchronizable,
    kSecClass, kSecClassGenericPassword, kSecMatchLimit, kSecMatchLimitAll, kSecMatchLimitOne,
    kSecReturnAttributes, kSecReturnData, kSecValueData,
};
use zeroize::{Zeroize, Zeroizing};

use super::Items;

/// Shown by the system prompt and by Keychain Access.
const LABEL: &str = "Harvey – clé de sauvegarde";

type Attribute<'a> = (&'a CFString, &'a CFType);

#[derive(Debug)]
pub(super) struct SecItems {
    service: String,
}

impl SecItems {
    pub(super) fn new(service: String) -> Self {
        Self { service }
    }

    /// The items of this service, narrowed or completed by `extra`. Without `kSecUseDataProtectionKeychain`, this is
    /// the file-based login keychain (ADR-007).
    fn attributes(&self, extra: &[Attribute<'_>]) -> CFRetained<CFDictionary<CFString, CFType>> {
        let service = CFString::from_str(&self.service);
        // SAFETY: immutable `CFString` constants of Security.framework, valid for the life of the process.
        let base: [Attribute<'_>; 3] = unsafe {
            [
                (kSecClass, kSecClassGenericPassword),
                (kSecAttrService, &service),
                (kSecAttrSynchronizable, CFBoolean::new(false)),
            ]
        };
        let (keys, values): (Vec<&CFString>, Vec<&CFType>) =
            base.iter().chain(extra).copied().unzip();
        CFDictionary::from_slices(&keys, &values)
    }
}

impl Items for SecItems {
    fn add(&self, account: &str, secret: &[u8]) -> Result<(), i32> {
        let account = CFString::from_str(account);
        let label = CFString::from_str(LABEL);
        let secret = SecretData::new(secret)?;
        // SAFETY: constants, as in `attributes`.
        let item = self.attributes(&unsafe {
            [
                (kSecAttrAccount, &account),
                (kSecAttrLabel, &label),
                (kSecValueData, &secret.0),
            ]
        });
        // SAFETY: the keys are `CFString`s with values of the documented types; a null `result` is allowed.
        check(unsafe { SecItemAdd(item.as_opaque(), ptr::null_mut()) })
    }

    fn update(&self, account: &str, secret: &[u8]) -> Result<(), i32> {
        let account = CFString::from_str(account);
        let secret = SecretData::new(secret)?;
        // SAFETY: constant, as in `attributes`.
        let item = self.attributes(&unsafe { [(kSecAttrAccount, &account)] });
        // SAFETY: constant, as in `attributes`.
        let changes: CFRetained<CFDictionary<CFString, CFType>> =
            CFDictionary::from_slices(&[unsafe { kSecValueData }], &[secret.0.as_ref()]);
        // SAFETY: both have `CFString` keys with values of the documented types.
        check(unsafe { SecItemUpdate(item.as_opaque(), changes.as_opaque()) })
    }

    fn read(&self, account: &str) -> Result<Zeroizing<Vec<u8>>, i32> {
        let account = CFString::from_str(account);
        // SAFETY: constants, as in `attributes`.
        let found = copy_matching(&self.attributes(&unsafe {
            [
                (kSecAttrAccount, &account),
                (kSecMatchLimit, kSecMatchLimitOne),
                (kSecReturnData, CFBoolean::new(true)),
            ]
        }))?;
        // The system's own buffer is read-only: only our copy can be zeroised.
        let data = found.downcast_ref::<CFData>().ok_or(errSecDecode)?;
        Ok(Zeroizing::new(data.to_vec()))
    }

    fn accounts(&self) -> Result<Vec<String>, i32> {
        // SAFETY: constants, as in `attributes`.
        let found = copy_matching(&self.attributes(&unsafe {
            [
                (kSecMatchLimit, kSecMatchLimitAll),
                (kSecReturnAttributes, CFBoolean::new(true)),
            ]
        }))?;
        let items = found.downcast_ref::<CFArray>().ok_or(errSecDecode)?;
        // SAFETY: an array from SecItemCopyMatching holds CF objects.
        let items: &CFArray<CFType> = unsafe { items.cast_unchecked() };
        items
            .iter()
            .map(|item| {
                let item = item.downcast_ref::<CFDictionary>().ok_or(errSecDecode)?;
                // SAFETY: an attribute dictionary has `CFString` keys and CF values.
                let item: &CFDictionary<CFString, CFType> = unsafe { item.cast_unchecked() };
                // SAFETY: constant, as in `attributes`.
                let account = item.get(unsafe { kSecAttrAccount });
                // An item without an account is not a backup key: the caller skips the empty name.
                Ok(account
                    .and_then(|a| a.downcast_ref::<CFString>().map(ToString::to_string))
                    .unwrap_or_default())
            })
            .collect()
    }

    fn remove(&self, account: &str) -> Result<(), i32> {
        let account = CFString::from_str(account);
        // SAFETY: constant, as in `attributes`.
        let item = self.attributes(&unsafe { [(kSecAttrAccount, &account)] });
        // SAFETY: the keys are `CFString`s with values of the documented types.
        check(unsafe { SecItemDelete(item.as_opaque()) })
    }
}

/// Key bytes in a `CFData` that we own, zeroised on drop.
struct SecretData(CFRetained<CFMutableData>);

impl SecretData {
    fn new(secret: &[u8]) -> Result<Self, i32> {
        let len = CFIndex::try_from(secret.len()).map_err(|_| errSecAllocate)?;
        // A fixed capacity: the buffer never moves, so it leaves no copy behind.
        let data = CFMutableData::new(None, len).ok_or(errSecAllocate)?;
        // SAFETY: `secret` is valid for `len` bytes, which is the capacity of `data`.
        unsafe { CFMutableData::append_bytes(Some(&data), secret.as_ptr(), len) };
        Ok(Self(data))
    }
}

impl Drop for SecretData {
    fn drop(&mut self) {
        let len = self.0.len();
        if let Some(bytes) = NonNull::new(CFMutableData::mutable_byte_ptr(Some(&self.0))) {
            // SAFETY: the buffer of `self.0`, `len` initialised bytes; the `SecItem…` call that read it has returned.
            unsafe { NonNull::slice_from_raw_parts(bytes, len).as_mut() }.zeroize();
        }
    }
}

fn copy_matching(query: &CFDictionary<CFString, CFType>) -> Result<CFRetained<CFType>, i32> {
    let mut found: *const CFType = ptr::null();
    // SAFETY: the keys are `CFString`s with values of the documented types; `found` is a valid out-pointer.
    check(unsafe { SecItemCopyMatching(query.as_opaque(), &raw mut found) })?;
    let found = NonNull::new(found.cast_mut()).ok_or(errSecDecode)?;
    // SAFETY: "Copy" rule: the reference is ours to release.
    Ok(unsafe { CFRetained::from_raw(found) })
}

fn check(status: i32) -> Result<(), i32> {
    if status == errSecSuccess {
        Ok(())
    } else {
        Err(status)
    }
}

/// What can be checked without calling the keychain.
#[cfg(test)]
mod tests {
    use objc2_security::kSecUseDataProtectionKeychain;

    use super::*;

    #[test]
    fn items_are_generic_passwords_of_the_service_and_never_synchronised() {
        let attributes = SecItems::new("a.service".to_owned()).attributes(&[]);
        // SAFETY: constants, as in `attributes`.
        unsafe {
            let class = attributes.get(kSecClass).unwrap();
            assert_eq!(&*class, kSecClassGenericPassword.as_ref());
            let service = attributes.get(kSecAttrService).unwrap();
            assert_eq!(&*service, CFString::from_str("a.service").as_ref());
            let synchronised = attributes.get(kSecAttrSynchronizable).unwrap();
            assert_eq!(&*synchronised, CFBoolean::new(false).as_ref());
            assert!(!attributes.contains_key(kSecUseDataProtectionKeychain));
        }
    }

    #[test]
    fn secret_data_is_zeroised_on_drop() {
        let secret = SecretData::new(b"secret").unwrap();
        let buffer = secret.0.clone();
        assert_eq!(buffer.to_vec(), b"secret");
        drop(secret);
        assert_eq!(buffer.to_vec(), [0; 6]);
    }
}
