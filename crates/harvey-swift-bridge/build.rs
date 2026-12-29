//! Builds and links the Swift package under `swift/`, only for the real macOS implementation: Linux and
//! `fake-platform` builds never invoke Swift. Same condition as `mod macos` in `src/lib.rs`.

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    // A build script's own `cfg` is the host's; swift-rs is a dependency of macOS hosts only (Cargo.toml).
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && std::env::var_os("CARGO_FEATURE_FAKE_PLATFORM").is_none()
    {
        // The minimum macOS version of `swift/Package.swift`. Also emits `rerun-if-changed` for `swift/`.
        swift_rs::SwiftLinker::new("14.0")
            .with_package("HarveySwiftBridge", "swift")
            .link();
        println!("cargo:rustc-link-lib=framework=ServiceManagement");
        println!("cargo:rustc-link-lib=framework=AppKit");
        // `libswift_Concurrency.dylib` is linked through `@rpath`; macOS has it in /usr/lib/swift. A link argument does
        // not reach dependent crates: `harvey-app/build.rs` has the same line.
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
}
