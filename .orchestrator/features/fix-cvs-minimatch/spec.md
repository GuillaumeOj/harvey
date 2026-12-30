# Spec: minimatch advisory in osv-scan

CI job `osv-scan` fails on `main`:

| Advisory | CVSS | Package | Locked | Fixed in | Source |
|---|---|---|---|---|---|
| GHSA-p9q2-3w37-w9wr | 5.9 | minimatch (npm) | 11.0.21 | 11.0.25 | `bun.lock` |

## Cause

`minimatch@11.0.21` is a transitive dev dependency. No `package.json` names it. Its two dependents in `bun.lock`:

- `@wdio/cli@10.2.0` (e2e harness) asks for `^11.0.1`
- `glob@14.0.9` asks for `^11.0.8`

Both ranges accept 11.0.25, so a lockfile refresh fixes it. No ignore, override or parent upgrade is needed.

The lockfile also holds `minimatch@10.2.6` twice (`mocha`, `readdir-glob`, range `^10.2.2`). The reported scan does not
list it for this advisory. Its older advisories are already ignored in `osv-scanner.toml` until 2027-02-28.

## Change

- `bun.lock`: the top-level `minimatch` entry goes from 11.0.21 to 11.0.25 (exactly the fixed version, to keep the
  change minimal), with the registry's integrity hash. Other entries move only if 11.0.25's own dependency ranges
  require it, and the task report names each one.

## Out of scope

- `osv-scanner.toml`: no new ignore; existing ones stay (CODEOWNERS file).
- `package.json` files: no override, no new direct dependency.
- The `minimatch@10.2.6` copies, `mocha`, `glob` and `@wdio/*` versions.
- Application code. No UI or API change, so no `ux-brief.md` or `api-contract.md`.

## Acceptance

1. `bun.lock` has no `minimatch@11.0.21`; `git diff` against the base touches only `bun.lock` and these docs.
2. `bun install --frozen-lockfile` passes and leaves the lockfile unchanged.
3. `bun scripts/deps-exact.ts` and `bun test scripts/` pass.
4. `bun run --cwd e2e typecheck` passes, and `wdio` still loads (`--version` or `--help`), since `@wdio/cli` uses the
   new version. The full e2e suite runs in CI.
5. No advisory outside `osv-scanner.toml` remains for the lockfile. If the scan cannot run in the sandbox, the report
   says so and the `osv-scan` job on the PR is the check.

If 11.0.25 is unavailable or a new advisory shows up on it, the owner stops and reports to the lead. No ignore is added
without the user's approval.

## Tasks

One task, `front` (owner of the bun workspaces): refresh the `minimatch` lock entry and run the checks above.
`back` has no work, beyond a review if `front` asks for one.
