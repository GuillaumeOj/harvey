//! Where `Device` settings live: [`DeviceStore`], implemented by `local.json` ([`LocalSettingsFile`]) and, for tests,
//! by [`MemoryDeviceStore`].

pub use harvey_db::LocalSettingsFile;
use serde_json::{Map, Value};

use crate::{CoreError, UtcInstant};

/// The device-local values, by key. The file I/O stays in `harvey-db`.
pub trait DeviceStore: Send + Sync {
    /// Every stored value. `now` names a corrupt file moved aside (see [`LocalSettingsFile::load`]).
    ///
    /// # Errors
    ///
    /// `Storage` when the store cannot be read.
    fn load(&self, now: UtcInstant) -> Result<Map<String, Value>, CoreError>;

    /// Replaces every stored value.
    ///
    /// # Errors
    ///
    /// `Storage` when the store cannot be written; the previous values are then intact.
    fn save(&self, values: &Map<String, Value>) -> Result<(), CoreError>;
}

impl DeviceStore for LocalSettingsFile {
    fn load(&self, now: UtcInstant) -> Result<Map<String, Value>, CoreError> {
        Self::load(self, now).map_err(storage)
    }

    fn save(&self, values: &Map<String, Value>) -> Result<(), CoreError> {
        Self::save(self, values).map_err(storage)
    }
}

/// Every `local.json` failure is `Storage` (`DbError` holds no path or value).
#[allow(clippy::needless_pass_by_value)] // `map_err` passes the error by value.
fn storage(e: harvey_db::DbError) -> CoreError {
    tracing::warn!(error = %e, "local settings file not usable");
    CoreError::Storage
}

#[cfg(any(test, feature = "test-util"))]
pub use memory::MemoryDeviceStore;

#[cfg(any(test, feature = "test-util"))]
mod memory {
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    use serde_json::{Map, Value};

    use super::DeviceStore;
    use crate::{CoreError, UtcInstant};

    /// An in-memory [`DeviceStore`] that counts its calls and can be told to fail (feature `test-util`).
    #[derive(Debug, Default)]
    pub struct MemoryDeviceStore {
        values: Mutex<Map<String, Value>>,
        loads: AtomicUsize,
        saves: AtomicUsize,
        fail: AtomicBool,
    }

    impl MemoryDeviceStore {
        /// An empty store.
        #[must_use]
        pub fn new() -> Self {
            Self::default()
        }

        /// A store holding `values`.
        #[must_use]
        pub fn with(values: Map<String, Value>) -> Self {
            Self {
                values: Mutex::new(values),
                ..Self::default()
            }
        }

        /// What is stored now.
        #[must_use]
        pub fn values(&self) -> Map<String, Value> {
            self.values.lock().unwrap().clone()
        }

        /// How many times [`DeviceStore::load`] ran.
        #[must_use]
        pub fn loads(&self) -> usize {
            self.loads.load(Ordering::SeqCst)
        }

        /// How many times [`DeviceStore::save`] succeeded.
        #[must_use]
        pub fn saves(&self) -> usize {
            self.saves.load(Ordering::SeqCst)
        }

        /// From now on, every call fails with `Storage` (or works again with `false`).
        pub fn set_failing(&self, fail: bool) {
            self.fail.store(fail, Ordering::SeqCst);
        }

        fn check(&self) -> Result<(), CoreError> {
            if self.fail.load(Ordering::SeqCst) {
                Err(CoreError::Storage)
            } else {
                Ok(())
            }
        }
    }

    impl DeviceStore for MemoryDeviceStore {
        fn load(&self, _now: UtcInstant) -> Result<Map<String, Value>, CoreError> {
            self.check()?;
            self.loads.fetch_add(1, Ordering::SeqCst);
            Ok(self.values())
        }

        fn save(&self, values: &Map<String, Value>) -> Result<(), CoreError> {
            self.check()?;
            values.clone_into(&mut self.values.lock().unwrap());
            self.saves.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
    }
}
