//! Content rules of a migration list, checked before any hook runs.

use crate::error::DbError;
use crate::migration::Migration;

/// Statement heads a migration may not use: the runner owns the transaction, `user_version`, `foreign_keys` and the
/// file. (`BEGIN` and `END` alone are transaction statements too; the `BEGIN … END` body of a `CREATE TRIGGER` is not
/// a statement head and stays allowed.)
const FORBIDDEN_HEADS: [&str; 9] = [
    "BEGIN",
    "COMMIT",
    "END",
    "ROLLBACK",
    "SAVEPOINT",
    "RELEASE",
    "VACUUM",
    "ATTACH",
    "DETACH",
];
const FORBIDDEN_PRAGMAS: [&str; 2] = ["USER_VERSION", "FOREIGN_KEYS"];

/// Checks that `migrations` is numbered `1..=n` in order and that no statement takes over what the runner owns.
/// A violation is `DbError::Other("db.migration_invalid")`.
pub fn validate(migrations: &[Migration<'_>]) -> Result<(), DbError> {
    let numbered = (1u32..)
        .zip(migrations)
        .all(|(expected, m)| m.version == expected);
    if numbered && migrations.iter().all(|m| sql_allowed(m.sql)) {
        Ok(())
    } else {
        Err(DbError::Other("db.migration_invalid"))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Tok {
    /// A keyword or identifier (quoted or not), upper-cased.
    Word(String),
    /// A string literal, upper-cased: SQLite accepts one as a pragma name (`PRAGMA 'user_version' = 3`).
    Str(String),
    Dot,
    Semi,
    Other,
}

fn sql_allowed(sql: &str) -> bool {
    let tokens = lex(sql);
    let mut in_trigger = false;
    for stmt in tokens.split(|t| *t == Tok::Semi).filter(|s| !s.is_empty()) {
        if in_trigger {
            // A trigger body ends with a bare `END`; its own statements are DML, which SQLite checks.
            in_trigger = !matches!(stmt, [Tok::Word(w)] if w == "END");
            continue;
        }
        if is_create_trigger(stmt) {
            in_trigger = true;
            continue;
        }
        if is_forbidden(stmt) {
            return false;
        }
    }
    true
}

fn word(t: Option<&Tok>) -> Option<&str> {
    match t {
        Some(Tok::Word(w)) => Some(w),
        _ => None,
    }
}

/// A pragma name: an identifier, quoted or not, or a string literal.
fn name(t: Option<&Tok>) -> Option<&str> {
    match t {
        Some(Tok::Word(w) | Tok::Str(w)) => Some(w),
        _ => None,
    }
}

fn is_create_trigger(stmt: &[Tok]) -> bool {
    let mut words = stmt.iter().map(|t| word(Some(t)));
    if words.next() != Some(Some("CREATE")) {
        return false;
    }
    match words.next() {
        Some(Some("TEMP" | "TEMPORARY")) => words.next() == Some(Some("TRIGGER")),
        Some(Some("TRIGGER")) => true,
        _ => false,
    }
}

fn is_forbidden(stmt: &[Tok]) -> bool {
    let Some(head) = word(stmt.first()) else {
        return false;
    };
    if FORBIDDEN_HEADS.contains(&head) {
        return true;
    }
    if head != "PRAGMA" {
        return false;
    }
    // `PRAGMA name` or `PRAGMA schema.name`.
    let pragma = if stmt.get(2) == Some(&Tok::Dot) {
        name(stmt.get(3))
    } else {
        name(stmt.get(1))
    };
    pragma.is_some_and(|n| FORBIDDEN_PRAGMAS.contains(&n))
}

/// A small SQLite lexer: enough to find statement boundaries and heads. Comments vanish, string literals are `Str`,
/// numbers are `Other`, quoted identifiers (`"x"`, `` `x` ``, `[x]`) are words.
fn lex(sql: &str) -> Vec<Tok> {
    let b = sql.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        match c {
            b'-' if b.get(i + 1) == Some(&b'-') => {
                i = find(b, i + 2, b"\n").map_or(b.len(), |e| e + 1);
            }
            b'/' if b.get(i + 1) == Some(&b'*') => {
                i = find(b, i + 2, b"*/").map_or(b.len(), |e| e + 2);
            }
            b'\'' => {
                let close = closing_quote(b, i, b'\'');
                let inner = &sql[i + 1..close.unwrap_or(b.len())];
                out.push(Tok::Str(inner.to_ascii_uppercase()));
                i = close.map_or(b.len(), |e| e + 1);
            }
            b'"' | b'`' => {
                let close = closing_quote(b, i, c);
                let inner = &sql[i + 1..close.unwrap_or(b.len())];
                out.push(Tok::Word(inner.to_ascii_uppercase()));
                i = close.map_or(b.len(), |e| e + 1);
            }
            b'[' => {
                let end = find(b, i + 1, b"]").unwrap_or(b.len());
                out.push(Tok::Word(sql[i + 1..end].to_ascii_uppercase()));
                i = (end + 1).min(b.len());
            }
            b';' => {
                out.push(Tok::Semi);
                i += 1;
            }
            b'.' => {
                out.push(Tok::Dot);
                i += 1;
            }
            _ if c.is_ascii_alphabetic() || c == b'_' || c >= 0x80 => {
                let start = i;
                while i < b.len()
                    && (b[i].is_ascii_alphanumeric() || matches!(b[i], b'_' | b'$') || b[i] >= 0x80)
                {
                    i += 1;
                }
                out.push(Tok::Word(sql[start..i].to_ascii_uppercase()));
            }
            _ if c.is_ascii_whitespace() => i += 1,
            _ => {
                out.push(Tok::Other);
                i += 1;
            }
        }
    }
    out
}

/// Index of the first `needle` at or after `from`.
fn find(b: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    b.get(from..)?
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|p| p + from)
}

/// Index of the quote closing the one at `start` (a doubled quote is an escaped one); `None` when unclosed.
fn closing_quote(b: &[u8], start: usize, quote: u8) -> Option<usize> {
    let mut i = start + 1;
    while i < b.len() {
        if b[i] == quote {
            if b.get(i + 1) == Some(&quote) {
                i += 2;
                continue;
            }
            return Some(i);
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::migration::MIGRATIONS;

    fn one(sql: &str) -> Result<(), DbError> {
        validate(&[Migration {
            version: 1,
            name: "t",
            sql,
        }])
    }

    #[test]
    fn the_embedded_set_is_valid() {
        assert_eq!(validate(MIGRATIONS), Ok(()));
    }

    #[test]
    fn ordinary_ddl_and_dml_pass() {
        for sql in [
            "",
            "-- only a comment",
            "CREATE TABLE t (a INTEGER PRIMARY KEY, b TEXT NOT NULL DEFAULT 'BEGIN; COMMIT;');",
            "CREATE TABLE \"begin\" (x); INSERT INTO [commit] VALUES ('a''; END;');",
            "CREATE TABLE t (x); /* COMMIT; */ CREATE INDEX i ON t (x);",
            "PRAGMA defer_foreign_keys = ON; PRAGMA main.application_id = 1",
            "UPDATE t SET x = CASE WHEN x > 0 THEN 1 ELSE 0 END;",
            "CREATE TRIGGER tr AFTER INSERT ON t BEGIN\n  UPDATE t SET x = 1;\n  DELETE FROM u;\nEND;\nCREATE TABLE v (y);",
            "create temp trigger tr after delete on t begin select 1; end",
            "CREATE TEMPORARY TRIGGER tr AFTER DELETE ON t BEGIN SELECT CASE WHEN 1 THEN 2 END; END;",
            "CREATE VIRTUAL TABLE f USING fts5(body); SELECT 1.5e3",
            "SELECT `x``y` FROM t; SELECT \"a\"\"b\"; SELECT 'unterminated",
            "SELECT [unterminated",
            "SELECT \"unterminated",
            "/* unterminated comment COMMIT;",
            "SELECT 1 -- trailing COMMIT",
            "SELECT é FROM t; SELECT $x, :y, ?1",
        ] {
            assert_eq!(one(sql), Ok(()), "{sql}");
        }
    }

    #[test]
    fn transaction_and_runner_statements_fail() {
        for sql in [
            "BEGIN;",
            "begin transaction;",
            "BEGIN DEFERRED",
            "BEGIN IMMEDIATE;",
            "CREATE TABLE t (x);\nBEGIN EXCLUSIVE;",
            "COMMIT",
            "END TRANSACTION;",
            "END;",
            "ROLLBACK;",
            "SAVEPOINT s;",
            "RELEASE s;",
            "PRAGMA user_version = 3;",
            "PRAGMA main.user_version = 3;",
            "pragma \"user_version\" = 3;",
            "PRAGMA 'user_version' = 3;",
            "PRAGMA main.'foreign_keys' = OFF",
            "PRAGMA foreign_keys = ON;",
            "PRAGMA main . foreign_keys = OFF",
            "VACUUM;",
            "ATTACH DATABASE 'x' AS y;",
            "DETACH y;",
            "-- comment\n/* c */ COMMIT;",
            "CREATE TRIGGER tr AFTER INSERT ON t BEGIN SELECT 1; END; COMMIT;",
        ] {
            assert_eq!(
                one(sql),
                Err(DbError::Other("db.migration_invalid")),
                "{sql}"
            );
        }
    }

    #[test]
    fn numbering_must_be_contiguous_from_one() {
        let m = |version| Migration {
            version,
            name: "t",
            sql: "SELECT 1",
        };
        assert_eq!(validate(&[]), Ok(()));
        assert_eq!(validate(&[m(1), m(2)]), Ok(()));
        for bad in [vec![m(2)], vec![m(1), m(3)], vec![m(2), m(1)], vec![m(0)]] {
            assert_eq!(validate(&bad), Err(DbError::Other("db.migration_invalid")));
        }
    }

    #[test]
    fn lexer_shapes() {
        assert_eq!(
            lex("PRAGMA main.x;'s'"),
            vec![
                Tok::Word("PRAGMA".into()),
                Tok::Word("MAIN".into()),
                Tok::Dot,
                Tok::Word("X".into()),
                Tok::Semi,
                Tok::Str("S".into())
            ]
        );
        assert_eq!(find(b"abc", 5, b"c"), None);
        assert_eq!(closing_quote(b"'a''b'c", 0, b'\''), Some(5));
        assert_eq!(closing_quote(b"'a", 0, b'\''), None);
        assert_eq!(lex("\"é"), vec![Tok::Word("é".into())]);
    }
}
