# Release pipeline (`scripts/release/`)

Builds Harvey for macOS 14+ on Apple silicon (arm64). Today it makes an **unsigned** build: the Tauri app plus
`harvey-mcp`, a patched `Info.plist` and the French `InfoPlist.strings`, zipped with a checksum. The `build-macos` CI
job runs it on every PR and every push to `main`, with no secrets. Signing, notarization and the DMG come with #116
and #117.

## Run it

```sh
scripts/release/build.sh                        # dist/Harvey.app, com.harvey, scheme harvey
HARVEY_CHANNEL=dev scripts/release/build.sh     # dist/Harvey Dev.app, com.harvey.dev, scheme harvey-dev
```

It works from any directory. It needs macOS (on Linux it stops with "macOS only"), the prerequisites in
`docs/dev-setup.md` (Xcode, rustup, bun) and `jq` (shipped with macOS 15). A clean build takes a few
minutes. `build.sh` deletes `dist/` and creates it again, then runs steps 10 → 50. You can also run one step on its own,
for example `scripts/release/40-verify.sh` after editing the bundle by hand. A step whose input is missing says which
step to run first.

### Inputs

| Variable | Values | Default | Effect |
| --- | --- | --- | --- |
| `HARVEY_CHANNEL` | `release`, `dev` | `release` | `dev` builds with `--config crates/harvey-app/tauri.dev.conf.json`. Any other value fails. |
| `HARVEY_VERSION` | SemVer | unset | When set, it must equal the workspace version, or every step fails at the start. It never overrides the version. #117 uses it to tie a tag to the build. |

The version has a single source: `[workspace.package] version` in `Cargo.toml`, read with
`cargo metadata --no-deps --locked` and `jq`. `tauri.conf.json` has no `version`, so Tauri uses the crate version. The
bundle name and identifier are read from the Tauri config of the channel, never hard-coded.

### Outputs

| | `release` | `dev` |
| --- | --- | --- |
| Bundle | `dist/Harvey.app` | `dist/Harvey Dev.app` |
| Identifier | `com.harvey` | `com.harvey.dev` |
| URL scheme | `harvey` | `harvey-dev` |
| Zip | `dist/Harvey-<v>-arm64-unsigned.zip` | `dist/Harvey-Dev-<v>-arm64-unsigned.zip` |
| Checksum | `dist/SHA256SUMS` | `dist/SHA256SUMS` |

`SHA256SUMS` holds one line with the path relative to `dist/`, so you can check it with:

```sh
cd dist && shasum -a 256 -c SHA256SUMS
```

## Steps (SPEC §13)

| Script | SPEC §13 | Status |
| --- | --- | --- |
| `10-build-app.sh` | 1. `tauri build --bundles app`, unsigned, arm64 | **Done.** `bun install --frozen-lockfile`, then `bunx tauri build --bundles app --target aarch64-apple-darwin --ci`. The bundle is copied to `dist/` with `ditto`. |
| `20-build-mcp.sh` | 2. (the `harvey-mcp` binary) | **Done.** `cargo build --release --locked -p harvey-mcp --target aarch64-apple-darwin`. |
| `30-assemble.sh` | 2. Assemble and patch | **Done:** copies `harvey-mcp` into `Contents/MacOS/` (mode 755), patches `Info.plist` (usage strings, `CFBundleURLTypes`, `LSMinimumSystemVersion` 14.0, `CFBundleDevelopmentRegion` fr), writes `Contents/Resources/fr.lproj/InfoPlist.strings`. **Placeholders (#116):** widget `.appex` build and embedding; `actool` → `Assets.car` and `CFBundleIconName`. The script logs both as `SKIPPED … TODO(#116)`. |
| `40-verify.sh` | 4. Verify (unsigned part) | **Done** for the unsigned bundle (checks below). #116 adds `codesign -dv --entitlements -` on each nested item and `spctl -a -vv`. |
| `50-package-unsigned.sh` | (stands in for 5 until then) | **Done.** `ditto -c -k --keepParent` → zip, then `SHA256SUMS`. |
| `60-sign.sh` | 3. Sign inside-out | **Stub (#116).** Exits 1. Rule: frameworks/dylibs → `harvey-mcp` → widget `.appex` → `Harvey.app`, never `codesign --deep`, entitlements from `entitlements/`. |
| `70-notarize.sh` | 5. Notarize and staple the app | **Stub (#117).** Exits 1. |
| `80-dmg.sh` | 5. DMG, notarize and staple it | **Stub (#116 / #117).** Exits 1. |

`build.sh` runs 10 → 50 only. Shared code (paths, channel, version, logging, `require_tool`, `die`) is in `lib.sh`.
`entitlements/` holds the entitlement files 60 will use. Nothing reads them yet.

`30-assemble.sh` is safe to run twice on the same bundle: it only replaces. `install` overwrites `harvey-mcp`,
`plutil -replace` sets or adds each key (the whole `CFBundleURLTypes` array included), and `InfoPlist.strings` is
rewritten whole.

### `40-verify.sh` checks

It is read-only. It exits 1 with `FAIL [check N: name] …` on the first check that fails.

1. `plutil -lint` passes on `Info.plist` and `fr.lproj/InfoPlist.strings`.
2. The 5 patched keys have the expected values, including the channel's identifier and scheme.
3. `lipo -archs` is exactly `arm64` for the main executable (`CFBundleExecutable`) and `harvey-mcp`.
4. `harvey-mcp` exists, is a regular file and is executable. (It runs before 3, so a missing file is named as such.)
5. `CFBundleShortVersionString` equals the workspace version.
6. No e2e or devtools: `cargo tree -e features` for `harvey-app` (default features, as `tauri build` uses them) shows no
   `tauri` feature `devtools` and no `webdriver` crate (which covers the e2e plugin `tauri-plugin-wdio-webdriver`);
   the inverted tree (`-i harvey-app`, the only one that lists the root package's own features) shows no `harvey-app`
   feature `e2e`; `strings` finds in the main binary neither `webdriver` nor the e2e identifier (read from
   `tauri.e2e.conf.json`), nor the test hooks of that build: `HARVEY_E2E_` (the variable its panels answer from) and
   `e2e.counter` (the row of its fake numbering counter). Local paths (the checkout's own, which may be a worktree
   named after a feature) are dropped before matching. `build.sh` doesn't support `--debug` builds.
   This is the last of four guards against shipping the e2e test build (ADR-005): `harvey-app` also refuses it at
   compile time (`compile_error!` on `e2e` without `debug_assertions`), in `build.rs` (release profile or an identifier
   other than `com.harvey.e2e.dev`) and at start-up (identifier check in `run()`). If the plugin is replaced by a crate
   whose name lacks `webdriver`, add its name to check 6.
7. Code signature status (see below).
8. Prints the bundle tree.

### Signing: why check 7 accepts a linker-signed bundle

These steps sign nothing. No identity, certificate, keychain, Apple ID or notary credential is used, and `codesign -s`
appears nowhere. `10-build-app.sh` unsets the `APPLE_*` signing variables. Neither Tauri config sets a
`signingIdentity`, so Tauri doesn't sign or seal the bundle. If it ever does, step 10 fails, because the `Info.plist`
patch in step 30 would break the seal.

The linker (`ld`) still gives every arm64 Mach-O an ad-hoc **linker-signed** signature: the arm64 kernel won't run an
executable without one. That signature binds neither `Info.plist` nor the resources (`Sealed Resources=none`). On such a
bundle, `codesign --verify Harvey.app` reports `code has no resources but signature indicates they must be present`.
That is the expected unsigned state, not a broken seal. So check 7 passes when:

- `codesign --verify` passes, or reports "not signed at all"; or
- the bundle has no sealed resources and each Mach-O in `Contents/MacOS/` is linker-signed or unsigned, and its own
  signature still matches its code.

It fails when the bundle carries a seal that doesn't verify, for example one the `Info.plist` patch broke, or when a
binary was modified after linking (`invalid signature`: the kernel would kill it at launch).

## Rules

- Never `codesign --deep`. No signing material in any of these steps: signing happens only in the tag-only
  `sign-notarize` job (#117).
- The build never launches the app and never touches user data (`~/Library/Group Containers/*`,
  `~/Library/Application Support/com.harvey*`). It writes only under `target/`, `dist/` and `node_modules/`.
- Each step checks for the tools it needs first and fails fast with a clear message.

## Opening an unsigned build (Gatekeeper)

A downloaded unsigned build (for example the CI artifact `harvey-macos-unsigned`) carries the quarantine attribute, so
Gatekeeper says the app "is damaged" or "can't be opened". For local testing only, remove the attribute:

```sh
xattr -dr com.apple.quarantine "Harvey.app"
```

Or try to open it once, then click "Open Anyway" in System Settings › Privacy & Security (macOS 15 dropped the
Control-click → Open shortcut). A build made on your own Mac is not quarantined. Never ship an unsigned build.
