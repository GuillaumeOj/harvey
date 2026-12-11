//! Naming rules of the migration directory, shared by `build.rs` (through `#[path]`) and the tests.
//!
//! A migration is `NNNN_description.sql`: 4 digits, `_`, a description of `[a-z0-9_]+`. The list starts at `0001`
//! and has no gap and no duplicate. `CHECKSUMS` and hidden files (`.gitkeep`, the `.DS_Store` Finder drops, editor
//! swap files) may sit next to them; any other file is an error.
//! Pure functions only: no I/O, no crate imports.

/// Files of the migration directory that are not migrations.
pub const OTHER_FILES: [&str; 2] = ["CHECKSUMS", ".gitkeep"];

/// One migration file, as named on disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MigrationFile {
    pub version: u32,
    /// The description part (`notes_fts5` in `0005_notes_fts5.sql`).
    pub name: String,
    /// The whole file name.
    pub file: String,
}

/// Parses one file name. `Ok(None)` for the allowed non-migration files and for hidden files: a `.DS_Store` that
/// Finder creates (git-ignored, so only on disk) must not fail the build.
pub fn parse(file: &str) -> Result<Option<MigrationFile>, String> {
    if OTHER_FILES.contains(&file) || file.starts_with('.') {
        return Ok(None);
    }
    let bad = || {
        format!(
            "migration file `{file}`: expected `NNNN_description.sql` (4 digits, description of [a-z0-9_]+)"
        )
    };
    let stem = file.strip_suffix(".sql").ok_or_else(bad)?;
    let (digits, name) = stem.split_at_checked(4).ok_or_else(bad)?;
    let name = name.strip_prefix('_').ok_or_else(bad)?;
    if !digits.bytes().all(|b| b.is_ascii_digit())
        || name.is_empty()
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    {
        return Err(bad());
    }
    let version = digits.parse().map_err(|_| bad())?;
    Ok(Some(MigrationFile {
        version,
        name: name.to_owned(),
        file: file.to_owned(),
    }))
}

/// Parses every file name of the directory and returns the migrations in version order, or the first problem.
pub fn plan<'a>(files: impl IntoIterator<Item = &'a str>) -> Result<Vec<MigrationFile>, String> {
    let mut list = Vec::new();
    for file in files {
        if let Some(m) = parse(file)? {
            list.push(m);
        }
    }
    list.sort_by(|a, b| a.version.cmp(&b.version).then(a.file.cmp(&b.file)));
    for pair in list.windows(2) {
        if pair[0].version == pair[1].version {
            return Err(format!(
                "duplicate migration version {:04}: `{}` and `{}`",
                pair[0].version, pair[0].file, pair[1].file
            ));
        }
    }
    for (expected, m) in (1u32..).zip(&list) {
        if m.version != expected {
            return Err(if expected == 1 {
                format!("migrations must start at 0001; the first is `{}`", m.file)
            } else {
                format!(
                    "gap in migrations: expected version {expected:04}, found `{}`",
                    m.file
                )
            });
        }
    }
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn versions(files: &[&str]) -> Result<Vec<u32>, String> {
        plan(files.iter().copied()).map(|l| l.into_iter().map(|m| m.version).collect())
    }

    #[test]
    fn good_names() {
        let m = parse("0005_notes_fts5.sql").unwrap().unwrap();
        assert_eq!(
            m,
            MigrationFile {
                version: 5,
                name: "notes_fts5".into(),
                file: "0005_notes_fts5.sql".into()
            }
        );
        assert_eq!(parse("CHECKSUMS"), Ok(None));
        assert_eq!(parse(".gitkeep"), Ok(None));
        assert_eq!(parse(".DS_Store"), Ok(None));
        assert_eq!(parse(".0001_init.sql.swp"), Ok(None));
        assert_eq!(parse("9999_a.sql").unwrap().unwrap().version, 9999);
    }

    #[test]
    fn bad_names() {
        for bad in [
            "0001_Init.sql",
            "0001-init.sql",
            "001_init.sql",
            "00001_init.sql",
            "0001_.sql",
            "0001.sql",
            "0001_init.SQL",
            "0001_init.sql.bak",
            "0001_init",
            "abcd_init.sql",
            "+001_init.sql",
            "0001_ini t.sql",
            "0001_inité.sql",
            "20261201000005_notes_fts5.sql",
            "README.md",
            "",
            "é001_x.sql",
        ] {
            let err = parse(bad).unwrap_err();
            assert!(err.contains("NNNN_description.sql"), "{bad}: {err}");
        }
    }

    #[test]
    fn sequences() {
        assert_eq!(versions(&[]), Ok(vec![]));
        assert_eq!(versions(&["CHECKSUMS", ".gitkeep"]), Ok(vec![]));
        assert_eq!(
            versions(&["0002_b.sql", "CHECKSUMS", "0001_a.sql", "0003_c.sql"]),
            Ok(vec![1, 2, 3])
        );
        let dup = versions(&["0001_a.sql", "0002_b.sql", "0002_c.sql"]).unwrap_err();
        assert!(dup.contains("duplicate migration version 0002"), "{dup}");
        let gap = versions(&["0001_a.sql", "0003_c.sql"]).unwrap_err();
        assert!(gap.contains("expected version 0002"), "{gap}");
        let start = versions(&["0002_b.sql", "0003_c.sql"]).unwrap_err();
        assert!(start.contains("start at 0001"), "{start}");
        let zero = versions(&["0000_a.sql", "0001_b.sql"]).unwrap_err();
        assert!(zero.contains("start at 0001"), "{zero}");
        let bad = versions(&["0001_a.sql", "notes.txt"]).unwrap_err();
        assert!(bad.contains("notes.txt"), "{bad}");
    }
}
