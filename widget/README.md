# widget/ — WidgetKit + UniFFI spike (#26)

SPIKE(#26): throwaway code, replaced by #88. Decision record: ADR-003.

| Path | What |
| --- | --- |
| `project.yml` | XcodeGen spec (version pinned in `.xcodegen-version`). The `.xcodeproj` is generated and git-ignored. |
| `Base.xcconfig` | Shared settings; optionally includes the git-ignored `Local.xcconfig` (`DEVELOPMENT_TEAM`). |
| `HarveySpikeHost/` | Host app, **not sandboxed** (stands in for Harvey.app, ADR-001), App Group only. Creates `Harvey-spike/`, shows the path and counter, Increment / Relire / Recharger le widget. |
| `HarveyWidget/` | Sandboxed WidgetKit extension (kind `HarveySpikeWidget`, systemSmall): `TimelineProvider`, `SpikeIncrementIntent` via `Button(intent:)`, `Text(timerInterval:)`. |
| `Shared/` | App Group resolution, FFI open + schema check, French error texts, `phys_footprint`, logger and signposter (`com.harvey.dev.spike`). |
| `HarveySpikeTests/` | XCTest: Swift → UniFFI → Rust round trip against a temp dir, error mapping. |
| `Generated/` | Output of `scripts/build-ffi.sh` (git-ignored). |

## Build

```sh
scripts/spike/widget-build.sh --unsigned --test   # agent sandbox: build, tests, size report
scripts/spike/widget-build.sh --variant sync      # runtime B, for the size comparison
cp widget/Local.xcconfig.example widget/Local.xcconfig   # set DEVELOPMENT_TEAM
scripts/spike/widget-build.sh --adhoc             # ad-hoc signature, signing matrix
scripts/spike/widget-build.sh --signed            # Apple Development; installs /Applications/HarveySpikeHost.app
HARVEY_TEAM_ID=… scripts/spike/widget-measure.sh  # user runbook → docs/adr/evidence/003-widget/
```

How the FFI is wired: `harvey_ffi.swift` is compiled into each target, the C module
`harvey_ffiFFI` comes from `-Xcc -fmodule-map-file=Generated/harvey_ffiFFI.modulemap`, and
`libharvey_ffi.a` is linked into the host, the extension and the tests (each process has
its own runtime). The aggregate target `HarveyFFI` runs `scripts/build-ffi.sh` as the
pre-build step; `widget-build.sh` builds the bindings first (XcodeGen needs the files) and
sets `HARVEY_SKIP_FFI_BUILD=YES`.

The App Group ID is `$(DEVELOPMENT_TEAM).com.harvey.dev` (`HARVEY_APP_GROUP` in
`Base.xcconfig`): the entitlements (written by XcodeGen from the `entitlements.properties`
in `project.yml`) grant `$(HARVEY_APP_GROUP)`, and the code reads `HarveyAppGroup` from
Info.plist and resolves the container with
`FileManager.containerURL(forSecurityApplicationGroupIdentifier:)`. An unsigned build has
no Team ID, so the app shows "Groupe d'apps indisponible".

## Sandbox notes (agents)

- `xcodebuild test` fails in the agent sandbox (`com.apple.testmanagerd.control`: "Sandbox
  restriction"). `widget-build.sh --test` runs `build-for-testing` and then
  `xcrun xctest` on the bundle, which works.
- DerivedData lives in `widget/build/` (`-derivedDataPath`), since `~/Library/Developer` is
  not writable. CoreSimulator errors in the log are noise (no simulator is used).

## XcodeGen vs a hand-maintained `.xcodeproj` (for ADR-003)

- **Diff noise / review**: `project.yml` is ~140 lines of readable YAML; the generated
  `project.pbxproj` is ~700 lines of object IDs that change on every target edit. Reviews
  read the YAML only.
- **Reproducibility**: `xcodegen generate` is deterministic for a given version; the
  version is pinned and checked by the build script. CI needs `brew install xcodegen`
  (or the pinned release binary), one more tool than a committed `.xcodeproj`.
- **Coverage of what we need**: app + app extension embedding, entitlements, generated
  Info.plist, aggregate pre-build target, xcconfig with optional include, unit tests,
  schemes. Nothing needed a hand edit of the generated project.
- **Cost**: developers must regenerate after pulling changes to `project.yml`
  (`widget-build.sh` always does). Opening Xcode on a stale project is the main pitfall.
- **Recommendation**: keep XcodeGen for #88.
