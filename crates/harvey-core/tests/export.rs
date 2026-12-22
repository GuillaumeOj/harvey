//! The full export (#67) on a real database, into memory.

use std::collections::BTreeMap;
use std::io::{self, ErrorKind, Write};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use harvey_core::backup::export::{
    ExportFile, ExportFormat, ExportProgress, ExportService, ExportSummary, ExportTarget,
};
use harvey_core::migrate::testing::migrated_to;
use harvey_core::reference::ReferenceService;
use harvey_core::{Actor, CoreError, Ctx, Db, FakeClock, UtcInstant};
use harvey_db::{DataDir, MIGRATIONS, Migration};
use serde_json::{Value, json};
use sqlx::{AssertSqlSafe, Executor};

const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_780_000_000_000);
const VERSION: &str = "0.1.0";

// ---------------------------------------------------------------- database

struct Fixture {
    _tmp: tempfile::TempDir,
    ctx: Ctx,
    service: ExportService,
}

impl Fixture {
    /// The first `released` migrations, then `sql` as one more.
    async fn new(released: usize, sql: &str) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let mut migrations: Vec<Migration<'_>> = MIGRATIONS[..released].to_vec();
        let version = migrations.last().unwrap().version + 1;
        migrations.push(Migration {
            version,
            name: "test",
            sql,
        });
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let db: Db = migrated_to(dir, version, &migrations).await.unwrap();
        let ctx = Ctx::new(Arc::new(db), Arc::new(FakeClock::new(T0)), Actor::app());
        let service = ExportService::new(ctx.clone());
        Self {
            _tmp: tmp,
            ctx,
            service,
        }
    }

    /// `0001_base.sql` (frozen) and `sql`, so that a later migration never clashes with the test's tables.
    async fn base(sql: &str) -> Self {
        Self::new(1, sql).await
    }

    /// The current schema, with the reference lists seeded, and `sql`.
    async fn current(sql: &str) -> Self {
        let f = Self::new(MIGRATIONS.len(), sql).await;
        let reference = ReferenceService::new(f.ctx.clone());
        reference.seed_defaults_if_empty().await.unwrap();
        f
    }

    async fn exec(&self, sql: &'static str) {
        harvey_db::write::<_, CoreError, _>(self.ctx.db(), |c| {
            Box::pin(async move {
                c.execute(sql).await?;
                Ok(())
            })
        })
        .await
        .unwrap();
    }

    async fn strings(&self, sql: String) -> Vec<String> {
        let sql = &sql;
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let query = sqlx::query_scalar(AssertSqlSafe(sql.clone()));
                    Ok(query.fetch_all(c).await?)
                })
            })
            .await
            .unwrap()
    }

    async fn export(&self, format: ExportFormat) -> (Result<ExportSummary, CoreError>, Memory) {
        let memory = Memory::default();
        let result = self
            .service
            .export_all(format, VERSION, memory.clone(), |_| ())
            .await;
        (result, memory)
    }

    async fn json(&self) -> (String, Value) {
        let (result, memory) = self.export(ExportFormat::Json).await;
        let summary = result.unwrap();
        let files = memory.committed();
        assert_eq!(files.keys().collect::<Vec<_>>(), ["export.json"]);
        let value: Value = serde_json::from_str(&files["export.json"]).unwrap();
        assert_eq!(
            value["tables"].as_object().unwrap().len(),
            summary.tables as usize
        );
        (files["export.json"].clone(), value)
    }

    async fn csv(&self) -> BTreeMap<String, String> {
        let (result, memory) = self.export(ExportFormat::Csv).await;
        let files = memory.committed();
        assert_eq!(files.len(), result.unwrap().tables as usize + 1);
        files
    }

    /// Both formats refuse the content (or JSON only), abort the target, and commit nothing.
    async fn assert_refused(&self, formats: &[ExportFormat]) {
        for format in formats {
            let (result, memory) = self.export(*format).await;
            assert_eq!(result, Err(CoreError::Internal), "{format:?}");
            memory.assert_aborted();
        }
    }
}

const BOTH: &[ExportFormat] = &[ExportFormat::Json, ExportFormat::Csv];

// ---------------------------------------------------------------- target

#[derive(Default)]
struct State {
    files: Vec<(String, Vec<u8>)>,
    commits: u32,
    aborts: u32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Call {
    Create,
    Write,
    Commit,
}

/// An in-memory target. A clone is the same target, to look at it afterwards.
#[derive(Clone, Default)]
struct Memory {
    state: Arc<Mutex<State>>,
    /// Fails this call.
    fail: Option<(Call, ErrorKind)>,
    /// Panics in this call.
    panic: Option<Call>,
}

impl Memory {
    fn failing(call: Call, kind: ErrorKind) -> Self {
        Self {
            fail: Some((call, kind)),
            ..Self::default()
        }
    }

    fn check(&self, call: Call) -> io::Result<()> {
        assert_ne!(self.panic, Some(call), "asked to panic");
        match self.fail {
            Some((failing, kind)) if failing == call => Err(kind.into()),
            _ => Ok(()),
        }
    }

    fn committed(&self) -> BTreeMap<String, String> {
        let state = self.state.lock().unwrap();
        assert_eq!((state.commits, state.aborts), (1, 0));
        let files = state.files.iter().cloned();
        files
            .map(|(name, bytes)| (name, String::from_utf8(bytes).unwrap()))
            .collect()
    }

    fn counts(&self) -> (u32, u32) {
        let state = self.state.lock().unwrap();
        (state.commits, state.aborts)
    }

    fn assert_aborted(&self) {
        assert_eq!(self.counts(), (0, 1), "(commits, aborts)");
    }
}

impl ExportTarget for Memory {
    fn create(&mut self, file: &ExportFile) -> io::Result<()> {
        self.check(Call::Create)?;
        let name = file.file_name().unwrap_or("export.json".to_owned());
        self.state.lock().unwrap().files.push((name, Vec::new()));
        Ok(())
    }

    fn write(&mut self, chunk: &[u8]) -> io::Result<()> {
        self.check(Call::Write)?;
        let mut state = self.state.lock().unwrap();
        state.files.last_mut().unwrap().1.extend_from_slice(chunk);
        Ok(())
    }

    fn commit(&mut self) -> io::Result<()> {
        self.check(Call::Commit)?;
        self.state.lock().unwrap().commits += 1;
        Ok(())
    }

    fn abort(&mut self) {
        self.state.lock().unwrap().aborts += 1;
    }
}

/// Stops in one call until the test lets it go on.
struct Gated {
    memory: Memory,
    at: Call,
    reached: Option<tokio::sync::oneshot::Sender<()>>,
    go: Receiver<()>,
}

impl Gated {
    fn new(at: Call) -> (Self, Memory, tokio::sync::oneshot::Receiver<()>, Sender<()>) {
        let memory = Memory::default();
        let (reached, is_reached) = tokio::sync::oneshot::channel();
        let (release, go) = channel();
        let gated = Self {
            memory: memory.clone(),
            at,
            reached: Some(reached),
            go,
        };
        (gated, memory, is_reached, release)
    }

    fn gate(&mut self, call: Call) {
        if call == self.at
            && let Some(reached) = self.reached.take()
        {
            reached.send(()).unwrap();
            self.go.recv_timeout(Duration::from_secs(30)).unwrap();
        }
    }
}

impl ExportTarget for Gated {
    fn create(&mut self, file: &ExportFile) -> io::Result<()> {
        self.gate(Call::Create);
        self.memory.create(file)
    }

    fn write(&mut self, chunk: &[u8]) -> io::Result<()> {
        self.gate(Call::Write);
        self.memory.write(chunk)
    }

    fn commit(&mut self) -> io::Result<()> {
        self.gate(Call::Commit);
        self.memory.commit()
    }

    fn abort(&mut self) {
        self.memory.abort();
    }
}

// ---------------------------------------------------------------- CSV reader

/// A small RFC 4180 parser: `None` is an empty unquoted field (`NULL`).
fn parse_csv(text: &str) -> Vec<Vec<Option<String>>> {
    let mut chars = text
        .strip_prefix('\u{feff}')
        .expect("a BOM")
        .chars()
        .peekable();
    let (mut rows, mut row) = (Vec::new(), Vec::new());
    while chars.peek().is_some() {
        let mut field = String::new();
        let quoted = chars.next_if_eq(&'"').is_some();
        if quoted {
            loop {
                match chars.next().expect("a closing quote") {
                    '"' if chars.next_if_eq(&'"').is_some() => field.push('"'),
                    '"' => break,
                    c => field.push(c),
                }
            }
        } else {
            while let Some(c) = chars.next_if(|c| !matches!(c, ',' | '\r')) {
                assert!(!matches!(c, '"' | '\n'), "must be quoted");
                field.push(c);
            }
        }
        row.push((quoted || !field.is_empty()).then_some(field));
        match chars.next() {
            Some(',') => {
                // A trailing comma is followed by one more, empty, field.
                if chars.peek() == Some(&'\r') {
                    row.push(None);
                    chars.next();
                    assert_eq!(chars.next(), Some('\n'));
                    rows.push(std::mem::take(&mut row));
                }
            }
            Some('\r') => {
                assert_eq!(chars.next(), Some('\n'));
                rows.push(std::mem::take(&mut row));
            }
            other => panic!("unexpected {other:?}"),
        }
    }
    rows
}

/// The rows of a CSV file as JSON-like objects: every value is text or null.
fn csv_rows(text: &str) -> Vec<BTreeMap<String, Option<String>>> {
    let mut rows = parse_csv(text).into_iter();
    let header: Vec<String> = rows
        .next()
        .unwrap()
        .into_iter()
        .map(Option::unwrap)
        .collect();
    rows.map(|row| {
        assert_eq!(row.len(), header.len());
        header.iter().cloned().zip(row).collect()
    })
    .collect()
}

// ---------------------------------------------------------------- content

#[tokio::test]
async fn both_formats_parse_back_to_the_database() {
    let f = Fixture::current("CREATE TABLE zz_new (id TEXT NOT NULL PRIMARY KEY) STRICT;").await;
    f.exec("INSERT INTO zz_new (id) VALUES ('b'), ('a')").await;
    let (_, export) = f.json().await;
    let csv = f.csv().await;
    let manifest: Value = serde_json::from_str(&csv["manifest.json"]).unwrap();
    assert_eq!(manifest["row_counts"], export["row_counts"]);
    assert!(manifest.get("tables").is_none());

    let tables = export["tables"].as_object().unwrap();
    for wanted in [
        "user",
        "settings",
        "change_log",
        "ref_value",
        "firm_profile",
    ] {
        assert!(tables.contains_key(wanted), "{wanted}");
    }
    for (table, rows) in tables {
        let rows = rows.as_array().unwrap();
        let count = f
            .strings(format!("SELECT CAST(count(*) AS TEXT) FROM {table}"))
            .await;
        assert_eq!(rows.len().to_string(), count[0], "{table}");
        assert_eq!(export["row_counts"][table], json!(rows.len()), "{table}");

        // The same rows, in the same order, with the same values.
        let csv_rows = csv_rows(&csv[&format!("{table}.csv")]);
        assert_eq!(csv_rows.len(), rows.len(), "{table}");
        for (from_csv, from_json) in csv_rows.iter().zip(rows) {
            let from_json = from_json.as_object().unwrap();
            assert_eq!(from_csv.len(), from_json.len());
            for (column, value) in from_json {
                let text = from_csv[column].as_deref();
                match value {
                    Value::Null => assert_eq!(text, None),
                    _ if column.ends_with("_json") => {
                        let parsed: Value = serde_json::from_str(text.unwrap()).unwrap();
                        assert_eq!(&parsed, value, "{table}.{column}");
                    }
                    Value::String(s) => assert_eq!(text, Some(s.as_str())),
                    other => assert_eq!(text, Some(other.to_string().as_str())),
                }
            }
        }
    }
    // Against SQL itself.
    let labels = f
        .strings("SELECT label FROM ref_value ORDER BY id".to_owned())
        .await;
    assert!(labels.len() > 50);
    let exported = tables["ref_value"].as_array().unwrap().iter();
    let exported: Vec<&str> = exported.map(|r| r["label"].as_str().unwrap()).collect();
    assert_eq!(exported, labels);
    // The table of the test migration came by itself, ordered by its key.
    assert_eq!(tables["zz_new"], json!([{ "id": "a" }, { "id": "b" }]));
}

#[tokio::test]
async fn system_and_search_tables_are_left_out() {
    let f = Fixture::base(
        "CREATE VIRTUAL TABLE search_fts USING fts5(body);
         CREATE TABLE plain (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT) STRICT;",
    )
    .await;
    f.exec("INSERT INTO search_fts (body) VALUES ('x'); INSERT INTO plain (body) VALUES ('x')")
        .await;
    let (_, export) = f.json().await;
    let tables: Vec<&String> = export["tables"].as_object().unwrap().keys().collect();
    assert_eq!(tables, ["change_log", "plain", "settings", "user"]);
    let csv = f.csv().await;
    assert_eq!(
        csv.keys().collect::<Vec<_>>(),
        [
            "change_log.csv",
            "manifest.json",
            "plain.csv",
            "settings.csv",
            "user.csv"
        ]
    );
}

#[tokio::test]
async fn csv_quoting_keeps_every_text() {
    let f = Fixture::base("CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b TEXT) STRICT;").await;
    f.exec(
        "INSERT INTO t (a, b) VALUES
         (NULL, ''),
         ('', NULL),
         ('l1' || char(10) || 'l2', 'l1' || char(13, 10) || 'l2'),
         ('dit \"oui\"', '\"'),
         ('a;b', 'a,b'),
         (' avant', 'après '),
         ('Élodie Nuñez', '=1+1'),
         ('-2', '@x'),
         (NULL, NULL)",
    )
    .await;
    let csv = f.csv().await;
    let text = &csv["t.csv"];
    assert_eq!(
        text,
        "\u{feff}id,a,b\r\n\
         1,,\"\"\r\n\
         2,\"\",\r\n\
         3,\"l1\nl2\",\"l1\r\nl2\"\r\n\
         4,\"dit \"\"oui\"\"\",\"\"\"\"\r\n\
         5,\"a;b\",\"a,b\"\r\n\
         6,\" avant\",\"après \"\r\n\
         7,Élodie Nuñez,=1+1\r\n\
         8,-2,@x\r\n\
         9,,\r\n"
    );
    let (_, export) = f.json().await;
    for (from_csv, from_json) in csv_rows(text)
        .iter()
        .zip(export["tables"]["t"].as_array().unwrap())
    {
        for column in ["a", "b"] {
            assert_eq!(from_csv[column].as_deref(), from_json[column].as_str());
        }
    }
    // An empty table still has its header.
    assert_eq!(parse_csv(&csv["settings.csv"]).len(), 1);
}

#[tokio::test]
async fn numbers_and_json_are_exact() {
    let f = Fixture::base(
        "CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER, x REAL, body_json TEXT) STRICT;",
    )
    .await;
    f.exec(
        r#"INSERT INTO t (n, x, body_json) VALUES
         (-9223372036854775808, 0.1, '{ "b":1.0,  "a":[1e3, "\u00e9"] }'),
         (9223372036854775807, 2.0, '"\ud800"'),
         (0, NULL, NULL)"#,
    )
    .await;
    let (text, _) = f.export(ExportFormat::Json).await.1.committed()["export.json"]
        .split_once("\"t\": [")
        .map(|(_, t)| (t.to_owned(), ()))
        .unwrap();
    // A lone surrogate escape is valid JSON for SQLite: it goes through untouched too.
    assert!(
        text.starts_with(
            r#"
      {"id":1,"n":-9223372036854775808,"x":0.1,"body_json":{ "b":1.0,  "a":[1e3, "\u00e9"] }},
      {"id":2,"n":9223372036854775807,"x":2.0,"body_json":"\ud800"},
      {"id":3,"n":0,"x":null,"body_json":null}
    ]"#
        ),
        "{text}"
    );
    let rows = csv_rows(&f.csv().await["t.csv"]);
    assert_eq!(rows[0]["n"].as_deref(), Some("-9223372036854775808"));
    assert_eq!(rows[1]["x"].as_deref(), Some("2.0"));
    assert_eq!(
        rows[0]["body_json"].as_deref(),
        Some(r#"{ "b":1.0,  "a":[1e3, "\u00e9"] }"#)
    );
}

#[tokio::test]
async fn blobs_are_base64_and_bookmarks_are_omitted() {
    let f = Fixture::base(
        "CREATE TABLE file_link (id INTEGER PRIMARY KEY, bookmark BLOB, thumb BLOB) STRICT;
         CREATE TABLE other (id INTEGER PRIMARY KEY, bookmark BLOB) STRICT;",
    )
    .await;
    f.exec(
        "INSERT INTO file_link (bookmark, thumb) VALUES (x'736563726574', x'fffe00'), (NULL, x'');
         INSERT INTO other (bookmark) VALUES (NULL)",
    )
    .await;
    let (text, export) = f.json().await;
    assert_eq!(
        export["tables"]["file_link"],
        json!([{ "id": 1, "thumb": "//4A" }, { "id": 2, "thumb": "" }])
    );
    assert_eq!(
        export["tables"]["other"],
        json!([{ "id": 1, "bookmark": null }])
    );
    let csv = f.csv().await;
    assert_eq!(
        csv["file_link.csv"],
        "\u{feff}id,thumb\r\n1,//4A\r\n2,\"\"\r\n"
    );
    let manifest: Value = serde_json::from_str(&csv["manifest.json"]).unwrap();
    for conventions in [&export["conventions"], &manifest["conventions"]] {
        assert_eq!(
            conventions["omitted_columns"],
            json!(["file_link.bookmark"])
        );
        assert_eq!(
            conventions["base64_columns"],
            json!(["file_link.thumb", "other.bookmark"])
        );
    }
    assert!(!text.contains("c2VjcmV0"));
}

#[tokio::test]
async fn rows_follow_the_primary_key_or_the_rowid() {
    let f = Fixture::base(
        "CREATE TABLE pair (a INTEGER, b INTEGER, PRIMARY KEY (b, a)) STRICT, WITHOUT ROWID;
         CREATE TABLE bare (a INTEGER) STRICT;",
    )
    .await;
    f.exec(
        "INSERT INTO pair (a, b) VALUES (1, 2), (2, 1), (1, 1);
         INSERT INTO bare (a) VALUES (3), (1), (2)",
    )
    .await;
    let (_, export) = f.json().await;
    assert_eq!(
        export["tables"]["pair"],
        json!([{ "a": 1, "b": 1 }, { "a": 2, "b": 1 }, { "a": 1, "b": 2 }])
    );
    assert_eq!(
        export["tables"]["bare"],
        json!([{ "a": 3 }, { "a": 1 }, { "a": 2 }])
    );
}

#[tokio::test]
async fn what_the_format_cannot_hold_is_refused() {
    // Without a CHECK, invalid JSON can be stored: the JSON export refuses it, CSV keeps the text.
    let f = Fixture::base("CREATE TABLE t (body_json TEXT) STRICT;").await;
    f.exec("INSERT INTO t VALUES ('{} {}')").await;
    f.assert_refused(&[ExportFormat::Json]).await;
    assert_eq!(f.csv().await["t.csv"], "\u{feff}body_json\r\n{} {}\r\n");

    for (schema, row) in [
        (
            "CREATE TABLE t (x REAL) STRICT;",
            "INSERT INTO t VALUES (9e999)",
        ),
        (
            "CREATE TABLE t (x TEXT) STRICT;",
            "INSERT INTO t VALUES (CAST(x'ff' AS TEXT))",
        ),
        (
            "CREATE TABLE t (x ANY) STRICT;",
            "INSERT INTO t VALUES (x'00')",
        ),
        ("CREATE TABLE \"a/b\" (x TEXT) STRICT;", "SELECT 1"),
    ] {
        let f = Fixture::base(schema).await;
        f.exec(row).await;
        f.assert_refused(BOTH).await;
    }
}

#[tokio::test]
async fn two_exports_differ_by_their_date_only() {
    let f = Fixture::current("CREATE TABLE zz (id INTEGER PRIMARY KEY) STRICT;").await;
    let (first, _) = f.json().await;
    let later = UtcInstant::from_millisecond_unchecked(1_790_000_000_000);
    let ctx = Ctx::new(
        f.ctx.db().clone(),
        Arc::new(FakeClock::new(later)),
        Actor::app(),
    );
    let memory = Memory::default();
    ExportService::new(ctx)
        .export_all(ExportFormat::Json, VERSION, memory.clone(), |_| ())
        .await
        .unwrap();
    let second = memory.committed()["export.json"].clone();
    assert_ne!(first, second);
    assert_eq!(
        first.replacen(&T0.to_string(), &later.to_string(), 1),
        second
    );
}

// ---------------------------------------------------------------- streaming

/// `big` fills every buffer between the reading and the target; `late` comes after it.
const BIG: &str = "
CREATE TABLE big (id INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT;
CREATE TABLE late (id INTEGER PRIMARY KEY) STRICT;
WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4000)
INSERT INTO big (body) SELECT printf('%0500d', i) FROM n;
INSERT INTO late (id) VALUES (1);
";

#[tokio::test]
async fn a_writer_is_not_blocked_and_not_seen() {
    let f = Fixture::base(BIG).await;
    let (target, memory, reached, release) = Gated::new(Call::Write);
    let export = f
        .service
        .export_all(ExportFormat::Json, VERSION, target, |_| ());
    let writer = async {
        reached.await.unwrap();
        // The export is stopped halfway: `late` is not read yet.
        f.exec("INSERT INTO late (id) VALUES (2); DELETE FROM big WHERE id > 10")
            .await;
        assert_eq!(memory.counts(), (0, 0));
        release.send(()).unwrap();
    };
    let (result, ()) = tokio::join!(export, writer);
    assert!(result.is_ok());
    let export: Value = serde_json::from_str(&memory.committed()["export.json"]).unwrap();
    let big = export["tables"]["big"].as_array().unwrap();
    assert_eq!(big.len(), 4000);
    assert_eq!(big[3999]["body"], format!("{:0500}", 4000));
    assert_eq!(export["tables"]["late"], json!([{ "id": 1 }]));
}

#[tokio::test]
async fn progress_goes_from_zero_to_the_total() {
    let f = Fixture::base(BIG).await;
    // `big`, `late` and the seeded user.
    let total = 4002;
    for format in BOTH {
        let mut seen: Vec<ExportProgress> = Vec::new();
        let summary = f
            .service
            .export_all(*format, VERSION, Memory::default(), |p| seen.push(p))
            .await
            .unwrap();
        assert_eq!(
            summary,
            ExportSummary {
                tables: 5,
                rows: total
            }
        );
        assert!(seen.iter().all(|p| p.total == total));
        assert!(seen.windows(2).all(|w| w[0].done < w[1].done));
        assert_eq!((seen[0].done, seen.last().unwrap().done), (0, total));
        assert_eq!(seen.len(), 42);
    }
}

// ---------------------------------------------------------------- failures

#[tokio::test]
async fn a_target_failure_aborts_without_a_second_run() {
    let f = Fixture::base(BIG).await;
    let no_space = CoreError::Validation {
        field: "destination",
        key: "export.no_space",
    };
    for call in [Call::Create, Call::Write, Call::Commit] {
        for format in BOTH {
            let memory = Memory::failing(call, ErrorKind::StorageFull);
            let mut starts = 0;
            let result = f
                .service
                .export_all(*format, VERSION, memory.clone(), |p| {
                    starts += u32::from(p.done == 0);
                })
                .await;
            assert_eq!(result, Err(no_space), "{call:?} {format:?}");
            memory.assert_aborted();
            assert_eq!(starts, 1);
        }
    }
    // `Storage` means "busy, run again" to `read` and `write`; not here.
    let memory = Memory::failing(Call::Write, ErrorKind::Other);
    let mut starts = 0;
    let result = f
        .service
        .export_all(ExportFormat::Json, VERSION, memory.clone(), |p| {
            starts += u32::from(p.done == 0);
        })
        .await;
    assert_eq!((result, starts), (Err(CoreError::Storage), 1));
    memory.assert_aborted();
}

#[tokio::test]
async fn a_panic_of_the_target_aborts_it() {
    let f = Fixture::base(BIG).await;
    let memory = Memory {
        panic: Some(Call::Write),
        ..Memory::default()
    };
    let result = f
        .service
        .export_all(ExportFormat::Json, VERSION, memory.clone(), |_| ())
        .await;
    assert_eq!(result, Err(CoreError::Internal));
    memory.assert_aborted();
}

#[tokio::test]
async fn a_database_error_aborts() {
    let f = Fixture::base(BIG).await;
    f.ctx.db().close().await;
    let (result, memory) = f.export(ExportFormat::Json).await;
    assert_eq!(result, Err(CoreError::Internal));
    // Before any `create`.
    memory.assert_aborted();
}

/// Drops the export once its target is stopped in `at`, lets the target go on, and returns `(commits, aborts)`.
async fn drop_at(at: Call) -> (u32, u32) {
    let f = Fixture::base(BIG).await;
    let (target, memory, reached, release) = Gated::new(at);
    {
        let export = f
            .service
            .export_all(ExportFormat::Json, VERSION, target, |_| ());
        tokio::select! {
            r = export => panic!("the export ended: {r:?}"),
            r = reached => r.unwrap(),
        }
    }
    release.send(()).unwrap();
    for _ in 0..3000 {
        if memory.counts() != (0, 0) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    memory.counts()
}

#[tokio::test]
async fn a_dropped_export_aborts_unless_the_commit_has_started() {
    assert_eq!(drop_at(Call::Write).await, (0, 1));
    assert_eq!(drop_at(Call::Commit).await, (1, 0));
}

#[tokio::test]
async fn only_the_app_may_export() {
    let f = Fixture::base("CREATE TABLE t (x TEXT) STRICT;").await;
    for actor in [Actor::mcp(), Actor::widget()] {
        let memory = Memory::default();
        let result = ExportService::new(f.ctx.with_actor(actor))
            .export_all(ExportFormat::Json, VERSION, memory.clone(), |_| {
                panic!("started")
            })
            .await;
        assert_eq!(
            result,
            Err(CoreError::PermissionDenied { resource: "export" })
        );
        assert_eq!(memory.counts(), (0, 0));
    }
}

// ---------------------------------------------------------------- logs

#[derive(Clone, Default)]
struct Logs(Arc<Mutex<Vec<u8>>>);

impl Write for Logs {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn logs_hold_counts_and_kinds_only() {
    let logs = Logs::default();
    let writer = logs.clone();
    // This thread only: the runtime is single-threaded, and the target logs nothing.
    let _guard = tracing::subscriber::set_default(
        tracing_subscriber::fmt()
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .finish(),
    );
    let f = Fixture::base("CREATE TABLE t (name TEXT, body_json TEXT) STRICT;").await;
    f.exec("INSERT INTO t VALUES ('Jeanne Dupont', '\"Jeanne\"')")
        .await;
    f.json().await;
    f.csv().await;
    f.exec("INSERT INTO t VALUES ('Jeanne Dupont', 'Jeanne')")
        .await;
    f.assert_refused(&[ExportFormat::Json]).await;
    let memory = Memory::failing(Call::Write, ErrorKind::PermissionDenied);
    let result = f
        .service
        .export_all(ExportFormat::Csv, VERSION, memory, |_| ())
        .await;
    assert!(result.is_err());

    let logs = String::from_utf8(logs.0.lock().unwrap().clone()).unwrap();
    assert_eq!(logs.matches("export done").count(), 2, "{logs}");
    assert_eq!(logs.matches("export failed").count(), 2, "{logs}");
    assert!(
        logs.contains("invalid_json") && logs.contains("export.not_writable"),
        "{logs}"
    );
    for forbidden in ["Jeanne", "body_json", ".csv", "Harvey/"] {
        assert!(!logs.contains(forbidden), "{forbidden} in {logs}");
    }
}

// ---------------------------------------------------------------- schema and documentation

/// Whether a `CHECK` of this `CREATE TABLE` calls `JSON_VALID` on `column`.
fn checks_json(create_table: &str, column: &str) -> bool {
    let squeezed: String = create_table
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '"')
        .collect();
    let call = format!("json_valid({column})");
    squeezed.split("check(").skip(1).any(|check| {
        // Up to the parenthesis that closes the CHECK.
        let mut depth = 1;
        let end = check.find(|c| {
            depth += match c {
                '(' => 1,
                ')' => -1,
                _ => 0,
            };
            depth == 0
        });
        check[..end.unwrap_or(check.len())].contains(&call)
    })
}

#[test]
fn checks_json_reads_the_check_only() {
    let good =
        "CREATE TABLE t (a_json TEXT, CONSTRAINT c CHECK (a_json IS NULL OR JSON_VALID( a_json )))";
    assert!(checks_json(good, "a_json"));
    assert!(!checks_json(good, "b_json"));
    let elsewhere = "CREATE TABLE t (a_json TEXT CHECK (LENGTH(a_json) > 0), b INTEGER AS (JSON_VALID(a_json)))";
    assert!(!checks_json(elsewhere, "a_json"));
}

/// The JSON export embeds `*_json` columns as they are, and lists the base64 columns by their declared type.
#[tokio::test]
async fn every_json_column_is_checked_and_no_column_is_any() {
    let f = Fixture::new(MIGRATIONS.len(), "SELECT 1;").await;
    let columns = f
        .strings(
            "SELECT t.name || '|' || c.name || '|' || c.type || '|' || s.sql
             FROM pragma_table_list AS t
             JOIN pragma_table_xinfo(t.name) AS c
             JOIN sqlite_schema AS s ON s.name = t.name
             WHERE t.schema = 'main' AND t.type = 'table'"
                .to_owned(),
        )
        .await;
    let mut json_columns = 0;
    for column in &columns {
        let parts: Vec<&str> = column.splitn(4, '|').collect();
        let [table, name, declared, sql] = parts[..] else {
            panic!("{column}");
        };
        assert_ne!(declared, "ANY", "{table}.{name}: use a precise type");
        if name.ends_with("_json") {
            json_columns += 1;
            assert!(
                checks_json(sql, name),
                "{table}.{name} needs a CHECK (JSON_VALID({name})): the JSON export embeds it as it is"
            );
        }
    }
    assert!(json_columns >= 3, "settings and change_log have three");
}

/// The examples of `docs/export-format.md` are the real output.
#[tokio::test]
async fn the_documentation_matches_the_output() {
    let f = Fixture::base(
        "CREATE TABLE file_link (
             id TEXT NOT NULL PRIMARY KEY,
             label TEXT NULL,
             size INTEGER NOT NULL,
             body_json TEXT NULL CHECK (body_json IS NULL OR JSON_VALID(body_json)),
             bookmark BLOB NULL,
             thumbnail BLOB NULL
         ) STRICT;
         INSERT INTO file_link VALUES
             ('a1', 'Pièce 1, \"copie\"', 2048, '{\"type\": \"doc\"}', x'00', x'fffe00'),
             ('a2', '', 0, NULL, NULL, NULL),
             ('a3', NULL, 0, NULL, NULL, NULL);",
    )
    .await;
    let (json, _) = f.json().await;
    let csv = f.csv().await;
    let table = csv["file_link.csv"]
        .strip_prefix('\u{feff}')
        .unwrap()
        .replace("\r\n", "\n");
    let page = concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/export-format.md");
    let page = std::fs::read_to_string(page).unwrap();
    for (language, example) in [
        ("json", &json),
        ("json", &csv["manifest.json"]),
        ("csv", &table),
    ] {
        let block = format!("```{language}\n{example}```\n");
        assert!(
            page.contains(&block),
            "docs/export-format.md needs:\n{block}"
        );
    }
}
