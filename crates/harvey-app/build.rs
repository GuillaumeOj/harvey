// `COMMANDS` is the single list of app commands (src/commands/names.rs). Declaring them in the app manifest makes
// every command require a permission, so a command no capability grants is rejected at runtime (§6.10).
include!("src/commands/names.rs");
include!("src/e2e_guard.rs");
include!("src/e2e_config.rs");

use std::path::{Path, PathBuf};
use std::{env, fs};

/// Shown by an e2e build made before `bun run --cwd ui build --mode e2e`. No `<h1>Harvey</h1>`, so the smoke spec fails on it.
const PLACEHOLDER_PAGE: &str = "<!doctype html><html lang=\"fr\"><head><meta charset=\"utf-8\"><title>UI not built\
</title></head><body><p>UI not built: run <code>bun run --cwd ui build --mode e2e</code>, then rebuild the e2e app.</p></body>\
</html>\n";

/// The menu bar icon: the 2x file, since the tray takes one image and shows it 18 pt high.
const TRAY_ICON: &str = "../../brand/icon/menubar/harvey-menubarTemplate@2x.png";

fn main() {
    write_tray_icon();
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && env::var_os("CARGO_FEATURE_FAKE_PLATFORM").is_none()
    {
        // The Swift runtime libraries harvey-swift-bridge needs (see its build.rs): without it the app does not start.
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
    if env::var_os("CARGO_FEATURE_E2E").is_some() {
        configure_e2e();
    }
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
}

/// Writes the menu bar icon as raw RGBA pixels to `OUT_DIR/tray-icon.rgba` (`src/tray/mod.rs` embeds it). The brand file
/// is grey + alpha, which `tauri::include_image!` refuses.
fn write_tray_icon() {
    println!("cargo:rerun-if-changed={TRAY_ICON}");
    let file = fs::File::open(TRAY_ICON).expect("cannot open the menu bar icon");
    let mut reader = png::Decoder::new(std::io::BufReader::new(file))
        .read_info()
        .expect("the menu bar icon is not a PNG");
    let mut pixels = vec![0; reader.output_buffer_size().expect("icon size")];
    let info = reader
        .next_frame(&mut pixels)
        .expect("cannot decode the menu bar icon");
    assert_eq!(
        (info.width, info.height, info.color_type, info.bit_depth),
        (36, 36, png::ColorType::GrayscaleAlpha, png::BitDepth::Eight),
        "{TRAY_ICON}: expected 36 x 36, 8-bit grey + alpha"
    );
    let rgba: Vec<u8> = pixels
        .as_chunks::<2>()
        .0
        .iter()
        .flat_map(|&[grey, alpha]| [grey, grey, grey, alpha])
        .collect();
    let out = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("tray-icon.rgba");
    fs::write(out, rgba).expect("cannot write the menu bar icon");
}

/// The `e2e` test build: merges `tauri.e2e.conf.json` into the config tauri-build and `generate_context!` read (through
/// `TAURI_CONFIG`), so the plain `cargo build --features e2e` makes the test app, then refuses a release profile or
/// any identifier but the e2e one.
fn configure_e2e() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    for file in [
        "tauri.e2e.conf.json",
        "src/e2e_guard.rs",
        "src/e2e_config.rs",
        "../../ui/dist-e2e/index.html",
    ] {
        println!(
            "cargo:rerun-if-changed={}",
            manifest_dir.join(file).display()
        );
    }

    let overlay = read_json(&manifest_dir.join("tauri.e2e.conf.json"));
    let external = env::var("TAURI_CONFIG").ok().map(|raw| {
        serde_json::from_str::<serde_json::Value>(&raw).expect("TAURI_CONFIG is not valid JSON")
    });
    let placeholder =
        (!manifest_dir.join("../../ui/dist-e2e/index.html").is_file()).then(write_placeholder);
    let inline = e2e_inline_config(&overlay, external.as_ref(), placeholder.as_deref());

    // Tauri's base config is `tauri.conf.json` with `tauri.<target_os>.conf.json` merged over it when that file exists.
    let mut base = read_json(&manifest_dir.join("tauri.conf.json"));
    let target_os = env::var("CARGO_CFG_TARGET_OS").expect("CARGO_CFG_TARGET_OS");
    let platform_config = manifest_dir.join(format!("tauri.{target_os}.conf.json"));
    if platform_config.is_file() {
        merge_patch(&mut base, &read_json(&platform_config));
    }
    let identifier = effective_identifier(&base, &inline).unwrap_or_default();
    let profile = env::var("PROFILE").expect("PROFILE");
    if let Err(message) = check_e2e_build(&identifier, &profile) {
        panic!("harvey-app e2e build refused: {message}");
    }

    let inline = inline.to_string();
    // generate_context! (a proc macro of this crate's compilation) reads TAURI_CONFIG from rustc's environment.
    println!("cargo:rustc-env=TAURI_CONFIG={inline}");
    // tauri-build reads it from this process's environment and has no other way to take an inline config.
    #[allow(
        unsafe_code,
        reason = "single-threaded build script, before tauri_build runs"
    )]
    // SAFETY: the build script has a single thread and nothing reads the environment concurrently.
    unsafe {
        env::set_var("TAURI_CONFIG", inline);
    }
}

fn read_json(path: &Path) -> serde_json::Value {
    let raw = fs::read_to_string(path)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", path.display()));
    serde_json::from_str(&raw)
        .unwrap_or_else(|error| panic!("{} is not valid JSON: {error}", path.display()))
}

/// Writes the placeholder frontend under OUT_DIR and returns its absolute path (a `frontendDist` value).
fn write_placeholder() -> String {
    let dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("e2e-placeholder-dist");
    fs::create_dir_all(&dir).expect("cannot create the placeholder frontend dir");
    fs::write(dir.join("index.html"), PLACEHOLDER_PAGE)
        .expect("cannot write the placeholder frontend");
    println!(
        "cargo:warning=ui/dist-e2e is not built: this e2e build embeds a placeholder page. Run `bun run --cwd ui build --mode e2e` \
         first for a usable test app."
    );
    dir.to_str().expect("OUT_DIR is not UTF-8").to_owned()
}
