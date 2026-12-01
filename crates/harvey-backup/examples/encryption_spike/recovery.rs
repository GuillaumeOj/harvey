//! Option B recovery key: 256 random bits, Crockford Base32 with a checksum.
//!
//! Encoding: `key (32 bytes) ‖ checksum (3 bytes)` = 280 bits = exactly 56
//! Crockford Base32 characters, shown in 14 groups of 4 joined by `-`. The
//! checksum is the first 3 bytes of `SHA-256("harvey-recovery-key-v1" ‖ key)`
//! (a typo detector, not a MAC: one wrong character fails with probability
//! 1 − 2⁻²⁴).
//!
//! Input rules: case-insensitive; spaces, dashes, tabs and line breaks are
//! ignored; Crockford aliases `O`→`0` and `I`/`L`→`1` are accepted; `U` and
//! anything else is rejected.

use std::fmt;

use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use crate::error::{Result, SpikeError};

pub const KEY_BYTES: usize = 32;
const CHECK_BYTES: usize = 3;
const ENCODED_CHARS: usize = (KEY_BYTES + CHECK_BYTES) * 8 / 5;
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CHECK_DOMAIN: &[u8] = b"harvey-recovery-key-v1";
const KEY_ID_DOMAIN: &[u8] = b"harvey-key-id-v1";

/// The option B key-encryption key. `Debug` shows only the key id.
pub struct RecoveryKey(Zeroizing<[u8; KEY_BYTES]>);

impl RecoveryKey {
    pub fn generate() -> Result<Self> {
        let mut key = Zeroizing::new([0_u8; KEY_BYTES]);
        getrandom::fill(key.as_mut()).map_err(|_| SpikeError::Encrypt("no system randomness"))?;
        Ok(Self(key))
    }

    #[cfg(test)]
    pub fn from_bytes(bytes: [u8; KEY_BYTES]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    /// The raw key, for AES only. Never format it.
    pub fn expose(&self) -> &[u8; KEY_BYTES] {
        &self.0
    }

    /// First 8 bytes of `SHA-256("harvey-key-id-v1" ‖ key)`: identifies the key
    /// in the option B header without revealing it.
    pub fn key_id(&self) -> [u8; 8] {
        let digest = Sha256::new()
            .chain_update(KEY_ID_DOMAIN)
            .chain_update(&self.0[..])
            .finalize();
        let mut id = [0_u8; 8];
        id.copy_from_slice(&digest[..8]);
        id
    }

    /// The printable form, `XXXX-XXXX-…` (14 groups of 4).
    pub fn encode(&self) -> Zeroizing<String> {
        let mut bytes = Zeroizing::new(Vec::with_capacity(KEY_BYTES + CHECK_BYTES));
        bytes.extend_from_slice(self.0.as_ref());
        bytes.extend_from_slice(&checksum(&self.0));
        let mut out = Zeroizing::new(String::with_capacity(ENCODED_CHARS + ENCODED_CHARS / 4));
        let (mut acc, mut bits, mut written) = (0_u16, 0_u32, 0_usize);
        for &byte in bytes.iter() {
            acc = ((acc << 8) | u16::from(byte)) & 0x1fff;
            bits += 8;
            while bits >= 5 {
                bits -= 5;
                if written > 0 && written % 4 == 0 {
                    out.push('-');
                }
                out.push(char::from(ALPHABET[usize::from((acc >> bits) & 0x1f)]));
                written += 1;
            }
        }
        acc.zeroize();
        out
    }

    /// Parses the printable form (see the module docs for the input rules).
    pub fn decode(input: &str) -> Result<Self> {
        let mut values = Zeroizing::new(Vec::with_capacity(ENCODED_CHARS));
        for c in input.chars() {
            if matches!(c, ' ' | '-' | '\t' | '\r' | '\n') {
                continue;
            }
            let value = match c.to_ascii_uppercase() {
                'O' => 0,
                'I' | 'L' => 1,
                upper => ALPHABET
                    .iter()
                    .position(|&a| char::from(a) == upper)
                    .ok_or(SpikeError::InvalidRecoveryKey("unexpected character"))?,
            };
            values.push(value);
        }
        if values.len() != ENCODED_CHARS {
            return Err(SpikeError::InvalidRecoveryKey("wrong length"));
        }
        let mut bytes = Zeroizing::new(Vec::with_capacity(KEY_BYTES + CHECK_BYTES));
        let (mut acc, mut bits) = (0_u16, 0_u32);
        for &value in values.iter() {
            acc = ((acc << 5) | u16::try_from(value).unwrap_or(0)) & 0x0fff;
            bits += 5;
            if bits >= 8 {
                bits -= 8;
                bytes.push(u8::try_from((acc >> bits) & 0xff).unwrap_or(0));
            }
        }
        acc.zeroize();
        let mut key = Zeroizing::new([0_u8; KEY_BYTES]);
        key.copy_from_slice(&bytes[..KEY_BYTES]);
        if checksum(&key) != bytes[KEY_BYTES..] {
            return Err(SpikeError::InvalidRecoveryKey("checksum mismatch"));
        }
        Ok(Self(key))
    }
}

impl fmt::Debug for RecoveryKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RecoveryKey")
            .field("key_id", &hex(&self.key_id()))
            .field("secret", &"<redacted>")
            .finish()
    }
}

fn checksum(key: &[u8; KEY_BYTES]) -> [u8; CHECK_BYTES] {
    let digest = Sha256::new()
        .chain_update(CHECK_DOMAIN)
        .chain_update(key)
        .finalize();
    let mut check = [0_u8; CHECK_BYTES];
    check.copy_from_slice(&digest[..CHECK_BYTES]);
    check
}

pub fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut s, b| {
            let _ = write!(s, "{b:02x}");
            s
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixed() -> RecoveryKey {
        let mut bytes = [0_u8; KEY_BYTES];
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = u8::try_from(i).unwrap().wrapping_mul(37).wrapping_add(11);
        }
        RecoveryKey::from_bytes(bytes)
    }

    #[test]
    fn encodes_56_chars_in_groups_of_four() {
        let text = fixed().encode();
        assert_eq!(text.len(), 56 + 13);
        assert!(text.split('-').all(|g| g.len() == 4));
        assert!(text.bytes().all(|b| b == b'-' || ALPHABET.contains(&b)));
    }

    #[test]
    fn round_trips() {
        let key = fixed();
        let back = RecoveryKey::decode(&key.encode()).unwrap();
        assert_eq!(back.expose(), key.expose());
    }

    #[test]
    fn input_is_lenient_on_case_separators_and_aliases() {
        let key = fixed();
        let text = key.encode();
        let sloppy: String = text
            .to_ascii_lowercase()
            .replace('-', " ")
            .replace('0', "o")
            .replace('1', "l");
        let sloppy = format!("  {sloppy}\n");
        assert_eq!(RecoveryKey::decode(&sloppy).unwrap().expose(), key.expose());
    }

    #[test]
    fn one_wrong_character_fails_the_checksum() {
        let text = fixed().encode();
        let mut chars: Vec<char> = text.chars().collect();
        chars[5] = if chars[5] == 'A' { 'B' } else { 'A' };
        let typo: String = chars.into_iter().collect();
        assert_eq!(
            RecoveryKey::decode(&typo).unwrap_err(),
            SpikeError::InvalidRecoveryKey("checksum mismatch")
        );
    }

    #[test]
    fn rejects_bad_length_and_characters() {
        let text = fixed().encode();
        assert_eq!(
            RecoveryKey::decode(&text[..text.len() - 1]).unwrap_err(),
            SpikeError::InvalidRecoveryKey("wrong length")
        );
        let with_u = format!("U{}", &text[1..]);
        assert_eq!(
            RecoveryKey::decode(&with_u).unwrap_err(),
            SpikeError::InvalidRecoveryKey("unexpected character")
        );
    }

    #[test]
    fn debug_shows_no_key_material() {
        let key = fixed();
        let debug = format!("{key:?}");
        assert!(debug.contains("<redacted>"));
        assert!(!debug.contains(&hex(key.expose())));
        assert!(!debug.contains(key.encode().as_str()));
    }
}
