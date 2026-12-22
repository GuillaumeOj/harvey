//! The full export (FR-129): every user table to one JSON file, or to one CSV file per table and a manifest.
//!
//! The output format is documented in `docs/export-format.md`. This module never touches the filesystem: it writes
//! through an [`ExportTarget`]. Rows are read in one read transaction (a consistent snapshot) and written as they come,
//! with bounded memory: reading runs on the async side, the target on one blocking thread, a small channel in between.
//!
//! Logs hold counts, durations and error kinds only.

mod csv;
mod json;
mod manifest;
mod sink;
mod tables;
mod target;
mod value;

use std::time::Instant;

use futures_util::TryStreamExt;
use harvey_db::DbError;
use serde::{Deserialize, Serialize};
use sqlx::{AssertSqlSafe, SqliteConnection};

use self::manifest::Manifest;
use self::sink::Sink;
pub use self::target::{ExportFile, ExportTarget};
use crate::{CoreError, Ctx, Source, UtcInstant};

/// Rows between two progress reports.
const PROGRESS_EVERY: u64 = 100;

/// The two output formats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    /// One JSON file.
    Json,
    /// One CSV file per table, and `manifest.json`.
    Csv,
}

/// How far an export is, in rows over all the tables.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExportProgress {
    /// Rows handed over so far.
    pub done: u64,
    /// Rows to export.
    pub total: u64,
}

/// What a complete export holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExportSummary {
    /// Exported tables, empty ones included.
    pub tables: u32,
    /// Exported rows.
    pub rows: u64,
}

/// Why an export stopped on the reading side.
#[derive(Debug)]
enum ExportError {
    Core(CoreError),
    /// A value or a name the format cannot hold; the text is the kind that goes to the logs.
    Refused(&'static str),
    /// The target failed; the writer task has the cause.
    TargetStopped,
}

impl From<DbError> for ExportError {
    fn from(e: DbError) -> Self {
        Self::Core(e.into())
    }
}

impl From<sqlx::Error> for ExportError {
    fn from(e: sqlx::Error) -> Self {
        DbError::from(e).into()
    }
}

impl From<ExportError> for CoreError {
    fn from(e: ExportError) -> Self {
        match e {
            ExportError::Core(e) => e,
            ExportError::Refused(kind) => {
                tracing::error!(kind, "export refused");
                Self::Internal
            }
            ExportError::TargetStopped => Self::Internal,
        }
    }
}

/// Exports the whole database. For the main app only.
#[derive(Debug, Clone)]
pub struct ExportService {
    ctx: Ctx,
}

impl ExportService {
    /// A service on `ctx`.
    #[must_use]
    pub fn new(ctx: Ctx) -> Self {
        Self { ctx }
    }

    /// Writes every user table to `target`, then commits it. `app_version` goes to the export's metadata.
    ///
    /// `progress` gets `done: 0` once the rows are counted, then a report every 100 rows and one at the end. It runs
    /// on an async worker: it must not block.
    ///
    /// On an error, the target is aborted before this returns, and nothing is retried once the reading has started.
    ///
    /// **Dropping the future** stops the export and aborts the target shortly after, on its blocking thread, with one
    /// exception: once every row is written, the commit may be under way. It then completes, so a caller that drops
    /// the future cannot tell which of the two happened.
    ///
    /// # Errors
    ///
    /// - [`CoreError::PermissionDenied`] (`export`) for any actor but the app;
    /// - [`CoreError::Validation`] on `destination`: `export.no_space` or `export.not_writable`;
    /// - [`CoreError::Storage`]: the database stayed busy, or another I/O error of the target;
    /// - [`CoreError::Internal`]: a value the format cannot hold (invalid JSON in a `*_json` column, an infinite
    ///   number, text that is not UTF-8), or a panic of the target;
    /// - any other mapped database error.
    pub async fn export_all<T, P>(
        &self,
        format: ExportFormat,
        app_version: &str,
        target: T,
        progress: P,
    ) -> Result<ExportSummary, CoreError>
    where
        T: ExportTarget,
        P: FnMut(ExportProgress) + Send,
    {
        if self.ctx.actor().source != Source::App {
            return Err(CoreError::PermissionDenied { resource: "export" });
        }
        let started = Instant::now();
        let result = self.run(format, app_version, target, progress).await;
        let duration_ms = started.elapsed().as_millis();
        match &result {
            Ok(ExportSummary { tables, rows }) => {
                tracing::info!(?format, tables, rows, duration_ms, "export done");
            }
            Err(error) => tracing::warn!(?format, %error, duration_ms, "export failed"),
        }
        result
    }

    async fn run<T, P>(
        &self,
        format: ExportFormat,
        app_version: &str,
        target: T,
        mut progress: P,
    ) -> Result<ExportSummary, CoreError>
    where
        T: ExportTarget,
        P: FnMut(ExportProgress) + Send,
    {
        let exported_at = self.ctx.clock().now();
        let (mut sink, writer) = sink::start(target);
        let read = {
            let (sink, progress) = (&mut sink, &mut progress);
            harvey_db::read_stream(self.ctx.db(), |conn| {
                Box::pin(stream(
                    conn,
                    format,
                    exported_at,
                    app_version,
                    sink,
                    progress,
                ))
            })
            .await
        };
        // The transaction is over. The target is committed only if all of it went well; else the sender is dropped,
        // which aborts the target.
        let read = match read {
            Ok(summary) => sink.finish().await.map(|()| summary),
            Err(e) => {
                drop(sink);
                Err(e)
            }
        };
        // The target's own error is the cause of `TargetStopped`, so it goes first.
        writer.join().await?;
        Ok(read?)
    }
}

/// Reads the whole snapshot into `sink`.
async fn stream<P: FnMut(ExportProgress) + Send>(
    conn: &mut SqliteConnection,
    format: ExportFormat,
    exported_at: UtcInstant,
    app_version: &str,
    sink: &mut Sink,
    progress: &mut P,
) -> Result<ExportSummary, ExportError> {
    let schema_version = harvey_db::connect::user_version(conn).await?;
    let tables = tables::discover(conn).await?;
    let manifest = Manifest::new(format, exported_at, app_version, schema_version, &tables);
    let mut meter = Meter::start(tables.iter().map(|t| t.rows).sum(), progress);

    if format == ExportFormat::Json {
        sink.create(ExportFile::Json).await?;
        json::open(sink.buffer(), &manifest);
    }
    for (index, table) in tables.iter().enumerate() {
        match format {
            ExportFormat::Json => json::open_table(sink.buffer(), index == 0, &table.name),
            ExportFormat::Csv => {
                sink.create(ExportFile::Table(table.name.clone())).await?;
                csv::header(sink.buffer(), table);
            }
        }
        let mut first = true;
        // Not persistent: one-off statements stay out of the reader's statement cache.
        let mut rows = sqlx::query(AssertSqlSafe(table.select()))
            .persistent(false)
            .fetch(&mut *conn);
        while let Some(row) = rows.try_next().await? {
            match format {
                ExportFormat::Json => json::row(sink.buffer(), first, table, &row)?,
                ExportFormat::Csv => csv::row(sink.buffer(), table, &row)?,
            }
            // A row holds SQLite values, which cannot be shared across an await.
            drop(row);
            first = false;
            sink.flush_if_full().await?;
            meter.tick();
        }
        if format == ExportFormat::Json {
            json::close_table(sink.buffer(), first);
        }
    }
    match format {
        ExportFormat::Json => json::close(sink.buffer()),
        ExportFormat::Csv => {
            sink.create(ExportFile::Manifest).await?;
            manifest.write(sink.buffer());
        }
    }
    let rows = meter.finish();
    Ok(ExportSummary {
        tables: u32::try_from(tables.len()).map_err(|_| ExportError::Refused("too_many_tables"))?,
        rows,
    })
}

/// Counts the rows and reports them.
struct Meter<'a, P> {
    done: u64,
    total: u64,
    progress: &'a mut P,
}

impl<'a, P: FnMut(ExportProgress)> Meter<'a, P> {
    fn start(total: u64, progress: &'a mut P) -> Self {
        let mut meter = Self {
            done: 0,
            total,
            progress,
        };
        meter.report();
        meter
    }

    fn tick(&mut self) {
        self.done += 1;
        if self.done.is_multiple_of(PROGRESS_EVERY) {
            self.report();
        }
    }

    fn finish(mut self) -> u64 {
        // Else `start` or `tick` reported it.
        if !self.done.is_multiple_of(PROGRESS_EVERY) {
            self.report();
        }
        self.done
    }

    fn report(&mut self) {
        (self.progress)(ExportProgress {
            done: self.done,
            total: self.total,
        });
    }
}
