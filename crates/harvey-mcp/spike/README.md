# harvey-mcp spike (#27): App Group DB from Claude Desktop, `.mcpb` strategy

Throwaway prototype for ADR-004. It never ships: the release pipeline copies only `harvey-mcp`
(`scripts/release/20-build-mcp.sh`). `cargo build -p harvey-mcp` still compiles the spike
binaries.

Spike paths (already excluded from the coverage gate by `COV_IGNORE` in `.github/workflows/ci.yml`;
remove it when #111 deletes the spike):
`crates/harvey-mcp/src/lib.rs`, `crates/harvey-mcp/src/spike/`,
`crates/harvey-mcp/src/bin/harvey-mcp-spike.rs`, `crates/harvey-mcp/src/bin/harvey-mcp-launcher.rs`,
`crates/harvey-mcp/tests/spike_stdio.rs`, `crates/harvey-mcp/spike/`.

## What is here

| Piece | Path |
| --- | --- |
| Server + helper binary (`harvey-mcp-spike`) | `src/bin/harvey-mcp-spike.rs`, `src/spike/` |
| Strategy B launcher (`harvey-mcp-launcher`) | `src/bin/harvey-mcp-launcher.rs`, `src/spike/launch.rs` |
| stdio test (Linux + macOS) | `tests/spike_stdio.rs` |
| Dev host app + signing | `spike/bundle.sh`, `spike/Info.plist` |
| `.mcpb` manifests and packing | `spike/mcpb/{a,b}/manifest.json`, `spike/pack-mcpb.sh` |

Pins: `rmcp =3.12.0` (features `server`, `macros`, `transport-io`, no `chrono`), `sqlx =0.9.1`
(bundled SQLite 3.54.1), `tokio =1.54.1`. `.mcpb` packing uses `@anthropic-ai/mcpb@2.1.2`,
manifest version `0.3`.

## Server

`harvey-mcp-spike` with no argument serves MCP on stdio. It has one tool, `spike_ping`
(`readOnlyHint: true`), which returns `{ "schema_version", "row_count" }`.

- DB path: `$HARVEY_DATA_DIR/spike.sqlite` if set. Otherwise it uses the `getpwuid` home +
  `Library/Group Containers/<TeamID>.com.harvey.dev/Harvey/spike.sqlite`. The team ID comes from
  `HARVEY_TEAM_ID` **at build time**. Without either, the tool answers « Emplacement de la base
  Harvey inconnu. Réinstallez Harvey. ».
- Connection: read-write **without create**, plus `PRAGMA query_only=ON`. Production
  `harvey-mcp` writes (FR-165), so the WAL behaviour under test is the one of a read-write
  connection. This differs from the spec's "read-only".
  `HARVEY_SPIKE_READ_ONLY=1` switches to `SQLITE_OPEN_READONLY` for comparison: see
  `docs/adr/evidence/004-mcp/t1-read-only.txt`.
- The DB is opened on each call: a missing file gives « Base Harvey introuvable. Ouvrez Harvey. »
  (never created). A `user_version` other than 1 gives « Ouvrez Harvey pour mettre à jour ». Any
  other SQLite failure gives « Base Harvey indisponible. Réessayez dans un instant. » plus the
  SQLite code on stderr.
- stderr: start-up lines (`cwd`, `home_env`, `path_env`, `parent_process`, signature kind,
  App Group entitlement, `container_api` = same/different/nil/skipped). Paths are redacted (home
  → `~`, user name → `<user>`, team ID → `<TeamID>`). No data values are ever logged.
  `HARVEY_SPIKE_SKIP_CONTAINER_API=1` skips the `containerURLForSecurityApplicationGroupIdentifier`
  call, so you can tell whether a macOS prompt comes from that call or from opening the DB.

## Helper (stands in for the app)

```sh
B=target/debug/harvey-mcp-spike      # or …/HarveyMcpSpike.app/Contents/MacOS/harvey-mcp
$B seed --rows 5          # creates dir + DB (WAL, #31 pragmas), user_version = 1
$B hold --seconds 600     # keeps a WAL connection open, inserts a row every second
$B bump-version 2         # simulates an app update: the server now refuses every call
$B where [--full]         # resolved path (redacted unless --full), container API comparison
```

## Run from a terminal

```sh
cargo build -p harvey-mcp
export HARVEY_DATA_DIR="$(mktemp -d)"
target/debug/harvey-mcp-spike seed --rows 3
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"spike_ping","arguments":{}}}' \
  | target/debug/harvey-mcp-spike
cargo test -p harvey-mcp --test spike_stdio
```

## Dev host app and `.mcpb` (macOS)

```sh
# Ad-hoc. Add HARVEY_TEAM_ID=… to resolve the App Group path and add the entitlement.
crates/harvey-mcp/spike/bundle.sh adhoc
# Same team: both values stay in your shell, never in a commit.
HARVEY_TEAM_ID=XXXXXXXXXX HARVEY_SIGN_IDENTITY="Developer ID Application: …" \
  crates/harvey-mcp/spike/bundle.sh team
# Optional: install the host app where the runbook says (e.g. ~/Applications), then pack.
crates/harvey-mcp/spike/pack-mcpb.sh target/mcp-spike/adhoc/HarveyMcpSpike.app adhoc
```

`bundle.sh` writes `target/mcp-spike/<variant>/`:

- `HarveyMcpSpike.app`: bundle id `com.harvey.dev.mcp-spike`, binary `Contents/MacOS/harvey-mcp`,
  signed with hardened runtime and the dev entitlements generated from
  `scripts/release/entitlements/harvey-mcp.dev.entitlements`.
- `harvey-mcp-launcher`: built for bundle id `com.harvey.dev.mcp-spike`. The id is set at build
  time with `HARVEY_LAUNCHER_BUNDLE_ID`, so a prod launcher can never resolve a dev app.
- `claude_desktop_config.snippet.json`: absolute path, local only.

Run the helper from inside the app (`…/HarveyMcpSpike.app/Contents/MacOS/harvey-mcp seed`), so
it has the same signature and group as the server, as the real app would.

`pack-mcpb.sh <app>` writes `target/mcp-spike/mcpb/`:

- `harvey-spike-a.mcpb`: manifest only. `mcp_config.command` is the absolute path of the given
  app's `harvey-mcp`, so re-pack after moving the app.
- `harvey-spike-b.mcpb`: ships `server/harvey-mcp-launcher` (exec bit kept), with
  `command = ${__dirname}/server/harvey-mcp-launcher`. The launcher looks up the bundle id with
  LaunchServices. It logs only how many apps match (and how many are in the Trash), skips Trash
  copies, then runs the first remaining one that has `harvey-mcp` (LaunchServices'
  preferred one). With no match, it prints « Harvey est introuvable. Installez ou rouvrez Harvey,
  puis réessayez. ». If an app is found but its server is missing or cannot start, it prints
  « Harvey est installé mais son connecteur ne démarre pas. Réinstallez Harvey. ».

It packs with the pinned `mcpb` CLI through `npx`, or zips by hand if that is not available.

## Never commit

A real Team ID, signing identity, user name, home path, Claude Desktop logs with personal data,
or anything under `target/mcp-spike/`.
