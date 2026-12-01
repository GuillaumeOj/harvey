//! SPIKE(#27): throwaway prototype of the `harvey-mcp` stdio server, its app-side helper and the
//! strategy-B launcher. See `crates/harvey-mcp/spike/README.md`.

#[cfg(target_os = "macos")]
pub mod container;
pub mod db;
pub mod env;
pub mod helper;
#[cfg(target_os = "macos")]
pub mod launch;
pub mod log;
pub mod paths;
pub mod server;

/// Schema version this build was compiled for (FR-170 handshake, compared with `user_version`).
pub const SPIKE_SCHEMA_VERSION: i64 = 1;

/// Tool error when `user_version` differs from [`SPIKE_SCHEMA_VERSION`] (FR-170).
pub const MSG_UPDATE: &str = "Ouvrez Harvey pour mettre à jour";
/// Tool error when the database file does not exist (the server never creates it, §6.9.3).
pub const MSG_MISSING: &str = "Base Harvey introuvable. Ouvrez Harvey.";
/// Tool error when the file exists but cannot be opened or read.
pub const MSG_UNAVAILABLE: &str = "Base Harvey indisponible. Réessayez dans un instant.";
/// Tool error when the data directory cannot be resolved (no team ID compiled in, no home).
pub const MSG_NO_PATH: &str = "Emplacement de la base Harvey inconnu. Réinstallez Harvey.";
/// Launcher error when no Harvey app is registered with LaunchServices.
pub const MSG_APP_NOT_FOUND: &str =
    "Harvey est introuvable. Installez ou rouvrez Harvey, puis réessayez.";
/// Launcher error when the app is found but its server cannot be started.
pub const MSG_LAUNCH_FAILED: &str =
    "Harvey est installé mais son connecteur ne démarre pas. Réinstallez Harvey.";
