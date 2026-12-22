//! The recovery key: the text forms of a [`BackupKey`], and reading one back (ADR-007, "Recovery key").

use harvey_db::time::UtcInstant;
use zeroize::Zeroizing;

use crate::archive::rfc3339_seconds;
use crate::error::BackupError;
use crate::key::{BackupKey, SecretText};

const PREFIX: &str = "AGE-SECRET-KEY-1";
/// Bech32 characters after the prefix: 52 for the key, 6 for the checksum.
const BODY_LEN: usize = 58;
const GROUP: usize = 4;
const GROUPS_PER_LINE: usize = 5;

impl BackupKey {
    /// To show or print in a monospace font: the prefix on its own line, then groups of 4 characters, 5 per line.
    #[must_use]
    pub fn recovery_key_display(&self) -> SecretText {
        let identity = self.to_identity();
        let body = &identity.expose()[PREFIX.len()..];
        // One separator per group at most: the buffer never grows, so no copy is left behind unzeroised.
        let mut out = Zeroizing::new(String::with_capacity(
            PREFIX.len() + BODY_LEN + BODY_LEN.div_ceil(GROUP),
        ));
        out.push_str(PREFIX);
        for (i, c) in body.chars().enumerate() {
            if i % (GROUP * GROUPS_PER_LINE) == 0 {
                out.push('\n');
            } else if i % GROUP == 0 {
                out.push(' ');
            }
            out.push(c);
        }
        SecretText::new(out)
    }

    /// The content of the exported file: a standard age identity file, usable with `age -d -i`.
    #[must_use]
    pub fn recovery_key_file(&self, created_at: UtcInstant) -> SecretText {
        let identity = self.to_identity();
        let comments = format!(
            "# created: {}\n# public key: {}\n",
            rfc3339_seconds(created_at),
            self.recipient()
        );
        // The exact size, for the same reason.
        let mut out = Zeroizing::new(String::with_capacity(
            comments.len() + identity.expose().len() + 1,
        ));
        out.push_str(&comments);
        out.push_str(identity.expose());
        out.push('\n');
        SecretText::new(out)
    }

    /// Reads a typed key, a pasted display text or a pasted identity file. Comment (`#`) and blank lines are skipped, the
    /// case does not matter, and spaces, dashes and line breaks after the prefix are ignored. The dashes of the prefix may be
    /// typographic ones.
    pub fn parse_recovery_key(text: &str) -> Result<Self, BackupError> {
        let mut chars = text
            .trim_start_matches('\u{feff}') // The byte order mark some editors save.
            .lines()
            .map(str::trim)
            .filter(|line| !line.starts_with('#'))
            .flat_map(str::chars);
        if !PREFIX.chars().all(|p| {
            chars
                .next()
                .is_some_and(|c| c.to_ascii_uppercase() == p || (p == '-' && is_dash(c)))
        }) {
            return Err(BackupError::RecoveryKeyInvalid);
        }
        // Never grows either: a longer text is refused as soon as it is too long.
        let mut identity = Zeroizing::new(String::with_capacity(PREFIX.len() + BODY_LEN));
        identity.push_str(PREFIX);
        for c in chars.filter(|&c| !is_separator(c)) {
            if !c.is_ascii_alphanumeric() || identity.len() == PREFIX.len() + BODY_LEN {
                return Err(BackupError::RecoveryKeyInvalid);
            }
            identity.push(c.to_ascii_uppercase());
        }
        Self::from_identity(&identity)
    }
}

/// White space (the non-breaking kind included) and dashes.
fn is_separator(c: char) -> bool {
    c.is_whitespace() || is_dash(c)
}

/// Typographic dashes included: editors substitute them.
fn is_dash(c: char) -> bool {
    matches!(c, '-' | '\u{2010}'..='\u{2015}')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str) -> Result<BackupKey, BackupError> {
        BackupKey::parse_recovery_key(text)
    }

    #[test]
    fn display_layout() {
        let key = BackupKey::generate();
        let text = key.recovery_key_display();
        let lines: Vec<&str> = text.expose().lines().collect();
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0], "AGE-SECRET-KEY-1");
        let groups = |line: &str| line.split(' ').map(str::len).collect::<Vec<_>>();
        assert_eq!(groups(lines[1]), [4; 5]);
        assert_eq!(groups(lines[2]), [4; 5]);
        assert_eq!(groups(lines[3]), [4, 4, 4, 4, 2]);
        assert_eq!(
            text.expose().replace(['\n', ' '], ""),
            key.to_identity().expose()
        );
    }

    #[test]
    fn file_is_an_age_identity_file() {
        let key = BackupKey::generate();
        let at = "2026-12-01T09:30:45.678Z".parse().unwrap();
        let expected = format!(
            "# created: 2026-12-01T09:30:45Z\n# public key: {}\n{}\n",
            key.recipient(),
            key.to_identity().expose()
        );
        assert_eq!(key.recovery_key_file(at).expose(), expected);
    }

    #[test]
    fn accepts_every_way_to_enter_it() {
        let key = BackupKey::generate();
        let bare = key.to_identity().expose().to_owned();
        let display = key.recovery_key_display().expose().to_owned();
        let file = key.recovery_key_file(UtcInstant::MIN).expose().to_owned();
        for text in [
            bare.clone(),
            display.clone(),
            file.clone(),
            file.replace('\n', "\r\n"),
            format!("\n\n  {bare}\t\n"),
            bare.to_lowercase(),
            display.to_lowercase(),
            display.replace(' ', "-"),
            display.replace(' ', "\u{a0}"),
            display.replace(' ', " \u{2013} "),
            display.replace('\n', " "),
            display.replace('\n', "\n\n"),
            display.replace('-', "\u{2011}"),
            bare.replace('-', "\u{2013}"),
            format!("\u{feff}{file}"),
        ] {
            assert_eq!(parse(&text).unwrap().id(), key.id());
        }
    }

    #[test]
    fn refuses_typos() {
        let key = BackupKey::generate();
        let bare = key.to_identity().expose().to_owned();
        let at = PREFIX.len() + 10;
        let other = if &bare[at..=at] == "Q" { "P" } else { "Q" };
        let mut typo = bare.clone();
        typo.replace_range(at..=at, other);
        let mut alphabet = bare.clone();
        alphabet.replace_range(at..=at, "B"); // Not in the Bech32 alphabet.
        for text in [
            String::new(),
            "# only a comment\n".to_owned(),
            PREFIX.to_owned(),
            bare[1..].to_owned(),
            bare[PREFIX.len()..].to_owned(),
            bare[..bare.len() - 1].to_owned(),
            format!("{bare}Q"),
            format!("{bare}\n{bare}"),
            bare.replace("SECRET", "PUBLIC"),
            typo,
            alphabet,
            format!("{}é{}", &bare[..at], &bare[at + 1..]),
            key.recipient(),
        ] {
            assert_eq!(parse(&text).unwrap_err(), BackupError::RecoveryKeyInvalid);
        }
    }
}
