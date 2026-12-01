//! Resolves the Apple Team ID (names the App Group directory) and checks it at build time.
//!
//! `HARVEY_TEAM_ID`: exactly 10 ASCII `[A-Z0-9]`. Missing: the dev channel uses the placeholder (with a warning),
//! the release channel fails. The channel rule must match `paths::Channel::current()`.

const PLACEHOLDER: &str = "0000000000";

fn main() {
    println!("cargo:rerun-if-env-changed=HARVEY_TEAM_ID");
    println!("cargo:rerun-if-changed=build.rs");

    let dev = std::env::var_os("CARGO_CFG_DEBUG_ASSERTIONS").is_some()
        || std::env::var_os("CARGO_FEATURE_DEV_IDS").is_some();

    // An empty value (a CI variable that expands to nothing) counts as unset.
    let team_id = match std::env::var("HARVEY_TEAM_ID") {
        Ok(v) if v.is_empty() => missing(dev),
        Ok(v) if valid(&v) => v,
        Ok(_) => fail("HARVEY_TEAM_ID must be exactly 10 ASCII uppercase letters or digits"),
        Err(std::env::VarError::NotUnicode(_)) => fail("HARVEY_TEAM_ID is not valid unicode"),
        Err(std::env::VarError::NotPresent) => missing(dev),
    };
    println!("cargo:rustc-env=HARVEY_RESOLVED_TEAM_ID={team_id}");
}

fn missing(dev: bool) -> String {
    if dev {
        println!(
            "cargo:warning=HARVEY_TEAM_ID is not set: using the development placeholder {PLACEHOLDER}"
        );
        PLACEHOLDER.to_owned()
    } else {
        fail(
            "HARVEY_TEAM_ID is required for a release build (it names the App Group directory). \
             Set it to the 10-character Apple Team ID, or build with the `dev-ids` feature for a development build",
        )
    }
}

fn valid(v: &str) -> bool {
    v.len() == 10
        && v.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

fn fail(msg: &str) -> ! {
    eprintln!("error: {msg}");
    std::process::exit(1);
}
