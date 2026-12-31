# Spec: glob advisory in `osv-scan`

## Problem

The CI job `osv-scan` fails on `main` since 2026-12-30:

| Advisory | CVSS | Package | Locked | Fixed in | Source |
| --- | --- | --- | --- | --- | --- |
| GHSA-ph72-6qx5-m2gq | 6.3 | glob (npm) | 13.0.7 and 14.0.9 | 15.0.5 | `bun.lock` |

With `includeChildMatches: false`, a directory name that contains glob characters is used unescaped in an ignore
pattern, so some files are wrongly listed or hidden. There is no 13.x or 14.x backport. An OSV query of both lockfiles
on 2026-12-31 found no other advisory outside the ignore list.

## Findings

- **Where it comes from**: only the `e2e` harness, never shipped in the app. `mocha` 12.0.3 asks for `glob ^13.0.0` and
  `@wdio/config` 10.2.0 for `glob ^14.0.2`. Both are the latest releases, so no parent upgrade exists.
- **Exposure**: none today. No installed package other than `glob` itself mentions `includeChildMatches`.
- **An override works**: `deps-exact` accepts an exact override. With `"glob": "15.0.5"` in a scratch copy, on Node 24:
  - `@wdio/config` and `mocha` find the same files as before for our `specs` pattern and several others;
  - `wdio --version`, the `e2e` type check, a small `mocha` run, `deps-exact` and `bun test scripts/` pass;
  - the OSV query reports nothing outside the ignore list.
  - Not tested: the real e2e suite, which cannot run in the sandbox. The `e2e` CI job covers it.

This differs from the `domutils` case, where the override broke `cheerio` and an ignore was the only way.

## Decision

Fix it with an exact override rather than an ignore, as `docs/dependencies.md` asks ("Fix first").

1. **Root `package.json`**: add `"overrides": { "glob": "15.0.5" }`. 15.0.5 is the first fixed version (2026-12-14).
2. **`bun.lock`**: regenerate with `bun install --ignore-scripts --minimum-release-age 604800`, so that no new version is
   younger than the 7-day delay. Expected changes, and no others:
   - `glob` 13.0.7 and 14.0.9 become one 15.0.5;
   - `path-scurry` 2.0.2 and 3.0.3 become one 4.1.5 (2026-12-22; a plain install would take 4.1.8, 3 days old);
   - `minipass` 7.1.3 is no longer needed.
3. **`osv-scanner.toml`**: remove the two `glob` 13.0.7 ignores, GHSA-qxr8-q827-836c and GHSA-c6wh-w8c3-cv3g. They match
   nothing once 13.0.7 is gone. No ignore is added.
4. **`docs/dependencies.md`**: in "Advisories", a short note that an exact override is allowed when no parent release
   accepts the fixed version and the parents are checked to work with it, and that it is removed once they accept the
   fix. It lists the `glob` override and what it waits for (`mocha` and `@wdio/config` accepting `glob` >= 15.0.5).

**Risk**: `mocha` and `@wdio/config` run on a `glob` major they do not declare. It is limited to the test harness, and a
break would show in the `e2e` job.

**Alternative, not chosen**: a 90-day ignore. It changes no code, but leaves the vulnerable versions in place and has to be
renewed.

## Amendment, 2026-12-31: `glob` 15.0.14

`osv-scan` failed on PR #447 on a second advisory, published on 2026-12-31 at 00:30 UTC: GHSA-w4g8-mp59-hhc3 (low).
It affects `glob` 9.2.0 to 15.0.13, so also the versions on `main`, and is fixed in 15.0.14. With an `ignore` option,
some patterns still read directories that `childrenIgnored()` excludes. No installed package other than `glob` mentions
`childrenIgnored`.

- The override becomes `"glob": "15.0.14"`, which requires `minimatch ^11.0.26`: the lock moves from 11.0.25 to 11.0.26.
  `path-scurry` stays at 4.1.5.
- Both versions date from 2026-12-25 and reach the 7-day delay on 2027-01-01 at 21:53 UTC. The user waived the delay
  for these two packages on 2026-12-31.
- This replaces 15.0.5 and "`minimatch` out of scope" elsewhere in this spec. The rest is unchanged.

## Out of scope

- Versions of `mocha`, `@wdio/*`, `minimatch` and any other package; `e2e/package.json` and application code.
- The other ignore entries. Several say that `deps-exact` forbids npm overrides, but it only forbids non-exact ones. Their
  wording, and whether an override would fix them too, is a separate piece of work.

## Acceptance criteria

- `bun.lock` has no `glob` below 15.0.5, and its diff contains only the changes listed above.
- `bun install --frozen-lockfile` passes and leaves `bun.lock` unchanged.
- `bun scripts/deps-exact.ts`, `bun test scripts/`, `bun run --cwd e2e typecheck`, `biome ci .` and `markdownlint-cli2`
  pass, and `@wdio/config` still resolves the four spec files.
- An OSV query of both lockfiles reports nothing outside `osv-scanner.toml`.
- `osv-scan` and `e2e` are green on the pull request.

If a check fails because of `glob` 15, the owner stops and reports to the lead. No ignore is added without the user's
approval.

## Tasks

1. `front` (owner of the bun workspaces): the four changes above and the checks. `back` has no work beyond the review if
   `front` asks for one.

There is no `api-contract.md` or `ux-brief.md`: nothing crosses between backend and frontend, and no UI changes.
