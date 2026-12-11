//! `Ctx`: what every service holds — the database, the clock and the actor of the call.

use std::sync::Arc;

use sqlx::SqliteConnection;

use crate::repo::{Repository, WriteTx};
use crate::{Actor, Clock, CoreError, Db, TxFuture};

/// The context of one service call. Cloning it copies two `Arc`s and an [`Actor`].
///
/// Services take `&Ctx` and run their SQL through [`read`](Self::read) and [`write`](Self::write):
///
/// ```ignore
/// ctx.write(|tx| Box::pin(async move {
///     let now = tx.now();
///     sqlx::query("UPDATE …").bind(title).bind(now).execute(tx.conn()).await?;
///     tx.record(Change::update("matter", id, before, after)).await
/// }))
/// .await
/// ```
///
/// The closure returns `Box::pin(async move { … })` and may borrow the caller's data (`title: &str` above); the
/// futures are `Send`, so a call can run in a Tauri command, an rmcp handler or `tokio::spawn`.
#[derive(Debug, Clone)]
pub struct Ctx {
    db: Arc<Db>,
    clock: Arc<dyn Clock>,
    actor: Actor,
}

impl Ctx {
    /// A context acting as `actor`.
    #[must_use]
    pub fn new(db: Arc<Db>, clock: Arc<dyn Clock>, actor: Actor) -> Self {
        Self { db, clock, actor }
    }

    /// The database.
    #[must_use]
    pub fn db(&self) -> &Arc<Db> {
        &self.db
    }

    /// The clock every `updated_at` and `change_log.at` comes from.
    #[must_use]
    pub fn clock(&self) -> &Arc<dyn Clock> {
        &self.clock
    }

    /// Who the calls of this context are attributed to.
    #[must_use]
    pub const fn actor(&self) -> Actor {
        self.actor
    }

    /// The same database and clock, acting as `actor`.
    #[must_use]
    pub fn with_actor(&self, actor: Actor) -> Self {
        Self {
            actor,
            ..self.clone()
        }
    }

    /// Runs `f` in a read transaction (a consistent snapshot). `f` may run more than once; see
    /// [`Repository::read`].
    ///
    /// # Errors
    ///
    /// The error of `f`, or the mapped database error.
    pub async fn read<'env, T, F>(&self, f: F) -> Result<T, CoreError>
    where
        F: for<'c> FnMut(&'c mut SqliteConnection) -> TxFuture<'env, 'c, Result<T, CoreError>>
            + Send,
        T: Send,
    {
        self.db.read(f).await
    }

    /// Runs `f` in a write transaction as this context's actor. `f` may run more than once and must
    /// [`record`](WriteTx::record) its changes; see [`Repository::write`].
    ///
    /// # Errors
    ///
    /// The error of `f`, unchanged, or the mapped database error.
    pub async fn write<'env, T, F>(&self, f: F) -> Result<T, CoreError>
    where
        F: for<'t> FnMut(&'t mut WriteTx<'t>) -> TxFuture<'env, 't, Result<T, CoreError>> + Send,
        T: Send,
    {
        self.db.write(self.actor, self.clock.as_ref(), f).await
    }
}

#[cfg(test)]
mod tests {
    use harvey_db::DataDir;

    use super::*;
    use crate::migrate::testing::migrated_to;
    use crate::{FakeClock, Source, UtcInstant};

    #[tokio::test]
    async fn with_actor_keeps_db_and_clock() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
        let db = Arc::new(migrated_to(dir, 0, &[]).await.unwrap());
        let now = UtcInstant::from_millisecond_unchecked(42);
        let ctx = Ctx::new(db.clone(), Arc::new(FakeClock::new(now)), Actor::app());
        let mcp = ctx.with_actor(Actor::mcp());
        assert_eq!(ctx.actor().source, Source::App);
        assert_eq!(mcp.actor().source, Source::Mcp);
        assert!(Arc::ptr_eq(mcp.db(), &db) && Arc::ptr_eq(ctx.db(), mcp.db()));
        assert!(Arc::ptr_eq(ctx.clock(), mcp.clock()));
        assert_eq!(mcp.clock().now(), now);
        let n: i64 = ctx
            .read(|c| {
                Box::pin(async move { Ok(sqlx::query_scalar("SELECT 41 + 1").fetch_one(c).await?) })
            })
            .await
            .unwrap();
        assert_eq!(n, 42);
    }
}
