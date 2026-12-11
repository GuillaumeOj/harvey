# Contract — `scripts/release/build.sh` ↔ `build-macos` CI job

This is the interface between the back node (scripts) and the front node (CI workflow). Neither changes it without the
lead's approval.

## Entry point

```sh
scripts/release/build.sh            # from the repo root (it works from any directory)
```

- Exit `0` on success. Non-zero on any failure, with the reason on stderr.
- It needs only the tools on a `macos-15` GitHub runner after `setup-bun` and `rustup`: `bun`, `cargo` (toolchain from
  `rust-toolchain.toml`, target `aarch64-apple-darwin`), Xcode CLT (`plutil`, `lipo`, `ditto`, `codesign`, `strings`),
  `shasum`, `jq`. It does not install tools itself, except `bun install --frozen-lockfile`. CI runs
  `rustup toolchain install` (it reads `rust-toolchain.toml`) before `build.sh`. Locally, the rustup proxy installs
  the pinned toolchain on the first `cargo` call.
- It uses no secret and no network beyond the bun and crates.io registries.

## Environment

| Variable | Values | Default | Effect |
|---|---|---|---|
| `HARVEY_CHANNEL` | `release`, `dev` | `release` | `dev` adds `--config crates/harvey-app/tauri.dev.conf.json`, so the app is `Harvey Dev`, `com.harvey.dev`, scheme `harvey-dev`. Any other value fails. |
| `HARVEY_VERSION` | SemVer | unset | When set, it must equal `[workspace.package] version`, or the build fails at the start. It never overrides the version. |

CI sets neither variable.

## Outputs (release channel)

| Path | What |
|---|---|
| `dist/Harvey.app` | Assembled, unsigned bundle |
| `dist/Harvey-<version>-arm64-unsigned.zip` | `ditto -c -k --keepParent` of the bundle |
| `dist/SHA256SUMS` | One line, `<sha256>  Harvey-<version>-arm64-unsigned.zip` (path relative to `dist/`) |

Dev channel: `dist/Harvey Dev.app` and `dist/Harvey-Dev-<version>-arm64-unsigned.zip`, with the same `SHA256SUMS` format.

`dist/` holds nothing else at the top level that matches `*.zip`. The CI upload uses:

```yaml
path: |
  dist/*.zip
  dist/SHA256SUMS
```

## Step scripts (stable names, #116 / #117 depend on them)

`10-build-app.sh`, `20-build-mcp.sh`, `30-assemble.sh`, `40-verify.sh`, `50-package-unsigned.sh` (run by `build.sh`);
`60-sign.sh`, `70-notarize.sh`, `80-dmg.sh` (stubs, not run by `build.sh`, exit 1). Shared helpers: `lib.sh`.
