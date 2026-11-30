# Spec — Spike: harvey-mcp opening the App Group DB from Claude Desktop, and `.mcpb` path strategy (#27)

- Issue: GuillaumeOj/harvey#27 (parent epic #4, milestone M0)
- Spec refs: FR-160, FR-161, FR-169 (annotations), FR-170, SPEC §6.5, §6.8 /
  ADR-001, §6.9, §13 (`.mcpb`), §15 Q10, §14 M0
- Feeds: #111 (production `harvey-mcp` skeleton), #115 (`.mcpb` generation and
  install from Settings), #116 (signing), ADR-001 open question on App Group
  access
- Time box: ≤ 3 days of agent work, plus one manual session by the user on a
  Mac with Claude Desktop

## 1. Goal

Prove that `harvey-mcp` (not sandboxed, App Group entitlement only), launched
by Claude Desktop as a stdio MCP server, can open the live SQLite database in
the App Group container while Harvey holds it open in WAL mode, without a
macOS prompt or failure. Then decide how the `.mcpb` extension points at the
binary. Record both as **ADR-004** (`docs/adr/004-mcp-app-group-and-mcpb.md`)
with a go / no-go decision. Prototype code is throwaway, but it must build,
pass clippy and run its test on Linux CI.

## 2. Deviations from the issue text (main moved after it was written)

| Issue says | This spike uses | Why |
| --- | --- | --- |
| App Group `<TeamID>.com.fusily.harvey(.dev)` | **`<TeamID>.com.harvey.dev`** (prod `<TeamID>.com.harvey`) | `main` renamed the identifiers (SPEC §6.5, ADR-001, `scripts/release/entitlements/`, `tauri*.conf.json`). The ADR states the final IDs. |
| ADR template "from #24" | `docs/adr/000-template.md` on `main` | #24 is merged. |
| Connection factory (#31) | Reproduced inside the spike | #31 is not merged; the spike copies its pragmas and the `HARVEY_DATA_DIR` override. |

Integration branch note: this branch was cut from a stale local `main`
(`da1e6a6`, no Cargo workspace). Before any task starts, the lead rebases it
on `origin/main` (`2d2ca7c` or later), which has #17, #19, #23, #24 and #25.

## 3. What is delivered

| # | Deliverable | Path |
| --- | --- | --- |
| D1 | Spike server: second binary `harvey-mcp-spike` (stdio, `rmcp`), tool `spike_ping`, handshake, stderr-only logger. The production `harvey-mcp` `main` stays empty and silent. | `crates/harvey-mcp/src/bin/harvey-mcp-spike.rs` + `crates/harvey-mcp/src/spike/` |
| D2 | App-side helper (sub-commands of the same spike binary, never part of the MCP path): `seed` creates `spike.sqlite` the way the app would (WAL, pragmas, `user_version`, a `spike_item` table with N fake rows), `hold` keeps a connection open in WAL mode and writes a row every second (stands in for the running app), `bump-version` changes `user_version` to test the mismatch, `where` prints the resolved path | same binary, `spike` sub-commands |
| D3 | stdout test: spawns the spike binary with `HARVEY_DATA_DIR` = temp dir (seeded), sends `initialize`, `notifications/initialized`, `tools/list`, `tools/call spike_ping`, then the same after a version mismatch; asserts that **every stdout line** parses as a JSON-RPC 2.0 message, that `spike_ping` returns `{ schema_version, row_count }`, that `readOnlyHint` is `true`, and that the mismatch error text is exactly « Ouvrez Harvey pour mettre à jour ». Runs on Linux and macOS. | `crates/harvey-mcp/tests/spike_stdio.rs` |
| D4 | Dev bundle and launch kit (macOS): a script that builds the spike, wraps it in a dev host app `HarveyMcpSpike.app` (bundle id `com.harvey.dev.mcp-spike`, binary at `Contents/MacOS/harvey-mcp`), signs it in two variants (**ad-hoc** and **Developer ID / same team** when `HARVEY_TEAM_ID` and a signing identity are given locally) with the dev MCP entitlements (`application-groups` = `$(TeamID).com.harvey.dev`), prints a `claude_desktop_config.json` snippet, and hand-builds two `.mcpb` files (strategy A and, if the prototype is built, B) | `crates/harvey-mcp/spike/` (`bundle.sh`, `Info.plist`, `mcpb/`, `README.md`) |
| D5 | Optional strategy B prototype: a thin launcher that finds the Harvey app by bundle id (LaunchServices / `NSWorkspace`) and `exec`s its `harvey-mcp`, with French errors on stderr. Built only if it fits the time box; otherwise B is decided on paper with the reasons. | `crates/harvey-mcp/src/bin/` or `spike/launcher/` (decided in the T1 plan) |
| D6 | ADR-004 with the template headings, the manual runbook, the `.mcpb` manifest skeleton, consequences for #111 and #115, and any ADR-001 / SPEC §13 / §15 Q10 update | `docs/adr/004-mcp-app-group-and-mcpb.md`, `docs/adr/README.md` (row moved from "Reserved" to the index) |
| D7 | Workspace wiring: exact pins for `rmcp`, SQLite and any helpers in `[workspace.dependencies]`; `Cargo.lock` updated | `Cargo.toml`, `crates/harvey-mcp/Cargo.toml` |

Spike code lives in the `spike` module and the `harvey-mcp-spike` binary,
marked as spike code at the top of each file. The release pipeline copies
only `harvey-mcp` into the bundle (`scripts/release/20-build-mcp.sh` and
`30-assemble.sh` stay unchanged), so the spike never ships. The ADR lists the
spike paths to exclude from the coverage gate once #21 lands.

## 4. Prototype behaviour

### Server (`harvey-mcp-spike`, no arguments = serve)

- `rmcp` stdio server, exact pin (latest stable when T1 starts; recorded in
  the ADR). The Tokio runtime uses only the features it needs (workspace
  `tokio` is `default-features = false`).
- One tool, `spike_ping`, no input, annotation `readOnlyHint: true`. It
  returns `{ "schema_version": <user_version>, "row_count": <count of
  spike_item> }`.
- Data dir resolution, in this order: `HARVEY_DATA_DIR` if set; else the real
  home from `getpwuid(getuid())` (never `$HOME`, never cwd) +
  `Library/Group Containers/<group>/Harvey/spike.sqlite`. The group ID comes
  from a build-time `HARVEY_TEAM_ID` (never committed). On macOS, the spike
  also logs (to stderr, path shape only) whether
  `NSFileManager.containerURLForSecurityApplicationGroupIdentifier` returns
  the same directory, so the ADR can say which resolution #111 should use.
- Connection: opened **read-only** (no create: if the file is missing, the
  tool returns « Base Harvey introuvable. Ouvrez Harvey. »). Same pragmas as
  §6.9.1 where they apply to a read-only connection (`busy_timeout=5000`,
  `foreign_keys=ON`); journal mode is only checked (must be `wal`), never set.
- Handshake (FR-170): `PRAGMA user_version` is compared with a compiled-in
  `SPIKE_SCHEMA_VERSION`. On mismatch, **every** tool call returns an MCP tool
  error with exactly « Ouvrez Harvey pour mettre à jour ». The check runs on
  each call, so a version bump while the server runs is caught.
- stdout carries only JSON-RPC. Diagnostics go to stderr through a small
  logger that takes static messages and enums only: it never prints data
  values, row contents, or the full home path (the user name is replaced by
  `~`).
- At start it logs to stderr (for the ADR evidence, no personal data): cwd,
  whether `HOME` matches the `getpwuid` home, `PATH`, parent process name,
  and the code-signing team of the running binary if any.

### Helper sub-commands (run as the app would)

`seed [--rows N]`, `hold [--seconds S]`, `bump-version <n>`, `where`. The
helper may create the DB and directory; the server never does (§6.9.3). In the
manual session the helper runs from inside `HarveyMcpSpike.app` signed like
Harvey (same group), so it behaves as the app would.

### `.mcpb` variants (hand-built, for the manual session)

- **A (absolute path)**: `manifest.json` with `server.type = "binary"` and
  `mcp_config.command` = the absolute path of `harvey-mcp` inside the
  installed dev host app. No executable in the `.mcpb`.
- **B (thin launcher)**, only if D5 is built: the `.mcpb` contains the
  launcher; `mcp_config.command` = `${__dirname}/<launcher>`.
- **C (copy `harvey-mcp` into the `.mcpb`)** is evaluated on paper only.

## 5. What the spike must answer (ADR Decision and Evidence)

1. Does Claude Desktop (version recorded) launch the spike server through
   `claude_desktop_config.json` and through the `.mcpb`, and does
   `spike_ping` return data while `hold` keeps the DB open in WAL mode?
2. Does opening a file in the Group Container trigger the macOS 15+ "would
   like to access data from other apps" prompt, for the **same-team signed**
   build and for the **ad-hoc / unsigned** build? Which process is the
   prompt (or the TCC record) attributed to — `harvey-mcp`, the host app, or
   Claude Desktop as responsible process?
3. WAL across processes: are `-wal` / `-shm` created with permissions both
   processes can use, whichever process opens first? What happens when the
   server opens the DB read-only while no writer has created `-shm` yet?
4. Environment inherited from Claude Desktop: cwd, `HOME`, `PATH`, and any
   variable that differs between config-file and `.mcpb` launch.
5. `.mcpb` strategy, against the criteria: survives app move / rename /
   update; signing and notarization of every executable involved; behaviour
   when Harvey.app is deleted (French message the user sees in Claude
   Desktop); dev vs prod — a prod `.mcpb` must never resolve
   `com.harvey.dev`; how Claude Desktop installs a `.mcpb` (where it unpacks,
   quarantine, exec bit).
6. Signing requirements for `harvey-mcp` (and the launcher if B) that #116
   must apply, and whether ADR-001 needs an update or a superseding ADR.

## 6. Evidence: who runs what

The agent can build, lint, run the Linux/macOS stdio test, run the server
from a terminal, and draft everything. It cannot install a `.mcpb` in Claude
Desktop, click a prompt, sign with the user's Developer ID, or run macOS 14 /
15. So:

1. **Agent (back), T1**: D1–D5, D7; runs what it can on the dev Mac
   (macOS 27 / Darwin 27): terminal runs, ad-hoc bundle, `codesign -dv`
   output, `.mcpb` packing with the official `mcpb` CLI if available (exact
   version recorded) or by hand per the published manifest spec.
2. **Agent (back), T2**: ADR-004 draft with every manual result marked
   `TO VERIFY`, a step-by-step **runbook** (~45 min), and the redacted report
   template the user pastes back.
3. **User (one manual session)**: follows the runbook — seed + hold, register
   via config file, then via each `.mcpb`, ask Claude to call `spike_ping`,
   ad-hoc vs same-team build, move / rename the host app, delete it, bump the
   version. Pastes back the redacted report (Claude Desktop version, macOS
   version, prompts seen, stderr lines from Claude Desktop's MCP log with
   paths redacted).
4. **Agent (back), T3**: fills Evidence and Decision. Status `Accepted` when
   the acceptance criteria are covered; otherwise `Proposed` with the gaps
   under Open questions.

macOS versions: the issue asks for 14/15 and 26; the dev Mac runs 27. The ADR
records exactly which versions were tested. A version that could not be
tested goes under Open questions (for #111 / #115 manual checklist) instead
of blocking the merge.

## 7. Rules

- stdout = protocol only; stderr = no personal data (FR-161).
- The server never creates or migrates the DB; missing file or other schema →
  refuse (FR-170, §6.9.3).
- No EventKit, no bookmarks, no backups in `harvey-mcp` (ADR-001).
- Spike data only in `spike.sqlite`, fake rows only. No real Team ID, user
  name, home path, Claude Desktop log excerpt with personal data, or
  screenshot of real data in commits.
- Exact pins only (`"=x.y.z"`), declared once in `[workspace.dependencies]`.
  Where the crate is already pinned on `main` (`tokio`, `serde`,
  `serde_json`) reuse it. For SQLite use `sqlx` (SPEC §6.2) unless the T1
  plan shows a reason not to; if another open spike branch (#26) already pins
  the same crate, use the same version so the lockfiles merge cleanly.
- `unsafe` (for `getpwuid`, Objective-C calls) only in spike files, each
  block with a `// SAFETY:` comment and a local `allow(unsafe_code)`.
- macOS-only code behind `cfg(target_os = "macos")`; Linux builds and runs the
  test with the fallback path (`HARVEY_DATA_DIR`).

## 8. Acceptance criteria

- [ ] Claude Desktop launches the spike `harvey-mcp` and `spike_ping` returns
  data read from the App Group DB while the helper holds the same DB open in
  WAL mode (manual, recorded in the ADR).
- [ ] Behaviour with same-team signed vs ad-hoc builds, and any macOS prompt,
  documented with macOS and Claude Desktop versions.
- [ ] Automated test proves stdout contains only JSON-RPC lines (D3), green
  on Linux and macOS.
- [ ] Version-mismatch prototype returns « Ouvrez Harvey pour mettre à jour »
  (covered by D3).
- [ ] ADR-004 merged with the `.mcpb` strategy decision (closes §15 Q10), the
  manifest skeleton, signing requirements, `rmcp` version, consequences for
  #111 and #115, and the ADR-001 / SPEC §13 follow-up; README index updated.
- [ ] `cargo build/test --workspace --locked` and
  `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings`
  pass on macOS and Linux; `scripts/fmt.sh --check` and markdownlint pass.
- [ ] Existing `stdout_silent` test still passes (production `harvey-mcp`
  unchanged).

## 9. Out of scope

Production MCP skeleton, maintenance lock handling, tool schemas (#111);
policy, consent, permissions (#112); `.mcpb` generation and install from
Settings (#115); signing pipeline (#116). No UI: `ux`, `ui` and `front` have
no task in this feature.

## 10. Planned tasks

| Task | Node | Depends on | Notes |
| --- | --- | --- | --- |
| T1 Spike server, helper, stdout test, dev bundle + `.mcpb` kit, workspace pins (D1–D5, D7) | back (opus) | rebase on `origin/main` | `plan_first`: binary layout, crate pins, path resolution, whether D5 is built |
| T2 ADR-004 draft + runbook + report template (D6) | back | T1 | Manual results marked `TO VERIFY` |
| — Manual session | user (via ask_user) | T2 | Pastes the redacted report |
| T3 ADR-004 final: evidence, decision, ADR-001 / SPEC follow-ups | back | T2 + report | Then PR |
