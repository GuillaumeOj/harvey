// Guards of the `e2e` test build (ADR-005): it must never ship. `build.rs` includes this file (so: plain `std`, no
// `crate::` paths, no inner doc comment) and the lib uses it for the runtime check. The compile-time guard is the
// `compile_error!` in `lib.rs`; the release pipeline guard is `scripts/release/40-verify.sh` check 6.

/// Identifier of the e2e test build (`tauri.e2e.conf.json`). It ends with `.dev`, so the dev-identifier guard and
/// `BuildChannel::Dev` hold, and its WebKit / Application Support paths never collide with dev or release.
pub const E2E_IDENTIFIER: &str = "com.harvey.e2e.dev";

/// The one command that builds the e2e test app (`bun run --cwd e2e build:app` runs it).
pub const E2E_BUILD_COMMAND: &str = "bun run --cwd ui build --mode e2e && cargo build -p harvey-app --features e2e,fake-platform --locked --target-dir target/e2e";

/// An `e2e` binary runs only with the e2e identifier (runtime guard in `run()`, and part of the build-script guard).
pub fn check_e2e_identifier(identifier: &str) -> Result<(), String> {
    if identifier == E2E_IDENTIFIER {
        return Ok(());
    }
    Err(format!(
        "the `e2e` feature needs the identifier `{E2E_IDENTIFIER}`, got `{identifier}`. Build the test app with \
         `{E2E_BUILD_COMMAND}`, without `--config` or `TAURI_CONFIG` overrides."
    ))
}

/// Build-script guard. `profile` is Cargo's `PROFILE` (`debug` or `release`): the e2e build is debug only.
pub fn check_e2e_build(identifier: &str, profile: &str) -> Result<(), String> {
    if profile == "release" {
        return Err(format!(
            "the `e2e` feature is for the debug test build only and must never reach a release build. Build the test \
             app with `{E2E_BUILD_COMMAND}`; release builds run `scripts/release/build.sh`, without `e2e`."
        ));
    }
    check_e2e_identifier(identifier)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_e2e_identifier_runs() {
        assert_eq!(check_e2e_identifier(E2E_IDENTIFIER), Ok(()));
        for other in ["com.harvey", "com.harvey.dev", "com.harvey.e2e", ""] {
            let error = check_e2e_identifier(other).unwrap_err();
            assert!(
                error.contains(other) && error.contains(E2E_BUILD_COMMAND),
                "{error}"
            );
        }
    }

    #[test]
    fn the_e2e_build_is_debug_only_with_the_e2e_identifier() {
        assert_eq!(check_e2e_build(E2E_IDENTIFIER, "debug"), Ok(()));
        let release = check_e2e_build(E2E_IDENTIFIER, "release").unwrap_err();
        assert!(
            release.contains("release") && release.contains(E2E_BUILD_COMMAND),
            "{release}"
        );
        assert!(check_e2e_build("com.harvey", "debug").is_err());
        assert!(check_e2e_build("com.harvey.dev", "debug").is_err());
        assert!(check_e2e_build("com.harvey", "release").is_err());
    }

    #[test]
    fn the_e2e_identifier_passes_the_dev_guard() {
        assert_eq!(crate::check_dev_identifier(E2E_IDENTIFIER, true), Ok(()));
        assert_eq!(
            crate::BuildChannel::from_identifier(E2E_IDENTIFIER),
            crate::BuildChannel::Dev
        );
    }
}
