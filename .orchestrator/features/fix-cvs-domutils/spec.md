# Spec: domutils advisories in `osv-scan`

## Problem

The CI job `osv-scan` fails on six advisories published on 2026-12-22 against `domutils` 3.2.2 in `bun.lock`. All are
denial-of-service issues on untrusted HTML/XML, fixed in 4.1.0 with no 3.x backport.

| Advisory | CVSS | Affected functions |
| --- | --- | --- |
| GHSA-42h4-gpjh-8xhf | 7.5 | `removeSubsets()` quadratic time |
| GHSA-67qx-9g9r-35qr | 7.5 | `getFeed()` media multiplication |
| GHSA-5pwf-qwq7-cwxj | 5.3 | `findOne()`, `existsOne()`, `getElementById()` stack overflow |
| GHSA-f3vc-4w2g-4762 | 5.3 | `getText()`, `textContent()`, `innerText()` stack overflow |
| GHSA-pvqx-4ghw-x6gp | 5.3 | `compareDocumentPosition()`, `uniqueSort()` quadratic time |
| GHSA-qx47-vpjg-465w | 5.3 | `find()`, `findAll()` and helpers quadratic time |

An OSV query of every package in `bun.lock` and `Cargo.lock` on 2026-12-22 found no other advisory that is not already
ignored.

## Findings

- **Where it comes from**: only `e2e` -> `webdriverio` 10.2.0 -> `cheerio` 1.2.0, directly and through `cheerio-select`,
  `css-select` and `htmlparser2`. It is a dev dependency of the test harness and is not shipped in the app.
- **Exposure**: `webdriverio` loads `cheerio` in one place, on demand, inside `getHTML()` and only on a WebDriver BiDi
  session. No file in the repository calls `getHTML()`, but `webdriverio` does so itself to describe an element that did
  not become interactable. Our embedded server (`tauri-plugin-wdio-webdriver` 1.5.1) returns no `webSocketUrl`, so the
  session is never BiDi and `cheerio` is never loaded. (Corrected after approval: the approved text missed the internal
  call. The conclusion is unchanged.)
- **No upgrade available**: `webdriverio` 10.2.0 and `cheerio` 1.2.0 are the latest releases, and `cheerio` requires
  `domutils ^3.2.2`.
- **An override breaks `cheerio`**: `deps-exact` accepts an exact override, so `"domutils": "4.1.2"` was tried in a
  scratch project. `webdriverio` still imports, but `cheerio` then throws `adapter.isTag is not a function` on `.text()`,
  `.find()`, `.html()` and most other calls. Without the override the same calls pass.

## Decision

Add six time-boxed entries to `osv-scanner.toml`. `docs/dependencies.md` allows this when no fixed version exists; here
4.1.0 exists but `cheerio` cannot use it, the same case as the existing `css-what` and `parse5` entries.

- One `[[IgnoredVulns]]` per advisory, at the end of the `# --- bun.lock ---` section.
- `ignoreUntil = 2027-03-21`: within the 90-day cap, and the same date as the `parse5` entry, which waits for the same
  `cheerio` release.
- The first `reason` gives the dependency path, the exposure, why the override fails and what we wait for (a `cheerio`
  release on `domutils` >= 4.1.0). The others name their functions and refer to the first. All end with
  `tracked in #22`, like the existing entries.

## Out of scope

- `package.json`, `bun.lock` and application code: unchanged.
- Some existing entries say that `deps-exact` forbids npm overrides. It only forbids non-exact ones. Those entries are
  left as they are.

## Acceptance criteria

- `osv-scanner.toml` parses and has exactly six new entries, with the ids above; no existing entry changes.
- An OSV query of both lockfiles reports nothing outside the ignore list.
- `bun scripts/deps-exact.ts` passes.
- The `osv-scan` job is green on the pull request. osv-scanner itself is not installed in the sandbox, so CI is the
  final check.

## Tasks

1. `back`: add the six entries to `osv-scanner.toml` and run the checks above. `front` has no work.

There is no `api-contract.md`: nothing crosses between backend and frontend.
