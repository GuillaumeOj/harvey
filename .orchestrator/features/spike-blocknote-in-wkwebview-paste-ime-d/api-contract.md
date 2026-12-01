# Contract — Spike: BlockNote in WKWebView (#29)

Between **back** (Tauri side) and **front** (spike screen). No IPC command is added: the spike talks to nothing but
itself. The contract is about paths, run commands and the self-test report. The owner of each value may change it
before its task is done, and must then update this file in the same branch.

## 1. Paths (front)

| What | Path |
| --- | --- |
| Spike HTML entry | `ui/spike/editor.html` (served at `/spike/editor.html`) |
| Spike code | `ui/spike/**` (`main.tsx`, `editor/`, `fixtures/`, `self-test/`) |
| Paste filter | `ui/spike/editor/paste-filter.ts` exporting `ALLOWED_LINK_SCHEMES` and `filterPastedHtml(html): string` |
| Paste fixtures | `ui/spike/fixtures/paste/<source>.html` — `word-mac`, `pages`, `safari`, `chrome`, `google-docs`, `notes`, `textedit`, `plain` (`.txt`), `hostile` |
| Spike build output | `ui/dist-spike/` (git-ignored); production build stays `ui/dist/` |
| Prod-build guard | `ui/scripts/check-no-spike.ts`, run as `bun run --cwd ui check:no-spike` after `bun run --cwd ui build` |
| Evidence | `docs/adr/evidence/006-blocknote/` (`tauri.md` by back; `licences.md`, `json-sample.json`, `self-test-report.json`, `manual-runbook.md` by front) |

## 2. Run (back)

| What | Value |
| --- | --- |
| Overlay | `crates/harvey-app/tauri.spike.conf.json` |
| Identifier / product name | `com.harvey.spike.dev` / `Harvey Spike` |
| Window | label `main`, title `Harvey Spike`, URL `spike/editor.html`, same size and `incognito: true` as `main` |
| Dev run (HMR, dev CSP) | `bun run spike:dev` (root `package.json`) |
| Recorded run (production CSP, debug build, embeds `ui/dist-spike`) | `bun run spike:app` (root `package.json`): `tauri build --debug --no-bundle --config crates/harvey-app/tauri.spike.conf.json`, then runs `target/debug/harvey-app`. The overlay's `beforeBuildCommand` is `bun run --cwd ui build --mode spike` and its `frontendDist` is `../../ui/dist-spike`; the front only has to make `vite build --mode spike` write `ui/dist-spike/spike/editor.html` |
| CSP in `spike:app` | exactly the `app.security.csp` of `tauri.conf.json` (the overlay sets neither `csp` nor `devCsp`). `tauri build` passes `--features tauri/custom-protocol`, so `is_dev()` is false and `devCsp` is never selected: see `docs/adr/evidence/006-blocknote/tauri.md` §1 |
| Native drop | `dragDropEnabled` left at its default (on); no `tauri://drag-drop` listener in the spike |

`spike:app` is a single command. Both modes need a logged-in macOS GUI session; the agent sandbox can build and start them but not show the window.

## 3. Self-test report (front)

Shown in the spike screen, copied by « Copier le rapport », committed as
`docs/adr/evidence/006-blocknote/self-test-report.json` (one per machine/OS: `self-test-report-<macos>.json`).

```ts
type SelfTestReport = {
  schema: 1;
  ranAt: string;                    // ISO 8601 UTC
  userAgent: string;
  blocknote: Record<string, string>; // package → exact version
  mode: "spike:app" | "spike:dev";
  csp: { violations: { directive: string; blockedURI: string; sample: string }[] };
  paste: {
    source: string;                  // fixture name
    pass: boolean;
    imageBlocks: number;             // must be 0
    disallowedLinks: number;         // must be 0
    keptLinks: number;
    blockTypes: Record<string, number>;
    notes: string[];
  }[];
  fixture: { words: number; blocks: number; jsonBytes: number; jsonGzipBytes: number; textBytes: number; renderMs: number };
  latency: { position: "start" | "middle" | "end" | "table"; n: number; p50: number; p95: number; max: number }[];
  autosave: { runs: number; p95SerializeMs: number };
};
```

The live typing-latency panel shows the same `latency` shape for the manual measurement.
