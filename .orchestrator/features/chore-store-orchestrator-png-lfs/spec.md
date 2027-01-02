# Store orchestrator PNGs with Git LFS

## Goal

PNGs under `.orchestrator/` are stored with Git LFS, now and for every later feature. Git keeps a 130-byte pointer per
image, so the repository stops growing with each design round.

## Today

| What | Measured on 2027-01-02 |
| --- | --- |
| PNGs under `.orchestrator/` at the tip of `main` | 1,069 files, 222.6 MB, all in `features/*/design/` |
| All versions of them in the history of `main` | 1,543 blobs, 221 MB on disk, out of a 256 MB pack |
| PNGs elsewhere | 4 files, 0.9 MB (`brand/icon/`) |
| LFS set-up | `git-lfs` 3.8.1 is installed; no `.gitattributes`, no LFS filter in the git config |

## Decisions

1. **Scope: `.orchestrator/**/*.png` only.** The four `brand/icon` PNGs stay in git: the app build reads them
   (`crates/harvey-app/build.rs`, `tauri.conf.json`), and in LFS every CI build would have to download them.
2. **Convert the files at the tip, do not rewrite history.** One commit turns the 1,069 files into pointers.
   Consequence: the 221 MB already in history stay there, and a full clone still downloads them. Removing them needs
   `git lfs migrate import` and a force-push of `main`, which changes the commit ids and breaks every open branch,
   pull request and worktree. It can be done later, on its own, when nothing is in flight.
3. **The LFS filter goes in the repository's own git config** (`.git/config`, shared by all its worktrees), written by
   a new script, `scripts/setup-lfs.sh`. The usual `git lfs install` writes the user's global config, which the
   orchestrator replaces with its own for each agent, so agents would not see it. The script stores the absolute path
   of `git-lfs`, because an app started from the Finder may not have Homebrew in its `PATH`, and sets
   `filter.lfs.required`, so that a broken set-up fails instead of committing a raw image.
4. **Uploading on push.** LFS objects are sent by a `pre-push` hook. Lefthook owns that hook in this repository, and
   `git lfs` does not replace it. `lefthook.yml` gets a `pre-push` entry that runs only `git lfs pre-push`. No check
   comes back on push.
5. **CI guard.** `lint-docs` runs `git lfs fsck --pointers HEAD`, which fails when a PNG under `.orchestrator/` was
   committed raw. CI does not download the images: `actions/checkout` leaves LFS off by default and no job reads them.
6. **Docs.** `docs/dev-setup.md` gets the set-up step, the hook, and what to do with a branch that has raw PNGs.
   `docs/ci.md` gets the guard.

## What the user has to do

- **Once, before the pull request is merged:** run `scripts/setup-lfs.sh` from a worktree of this feature (the main
  checkout does not have the script yet; the config it writes is shared with it). Without it, new checkouts show
  pointer text instead of images (agents cannot look at the designs), and new PNGs are committed raw, which CI
  refuses.
- **Once more, after the read-only fallback is merged:** run `scripts/setup-lfs.sh` again, to replace the filter.
- **Check the LFS allowance** of the GitHub account (Settings → Billing). This adds about 0.22 GB of storage at first;
  each new version of an image adds its full size, and downloads count as bandwidth.

## Features in flight

`matters-ui-list-detail-page-creation-par` was merged first: its 178 PNGs were converted here, in a second commit, when
`main` was brought in. The feature therefore converts 1,247 files (255.9 MB).

Still open on 2027-01-02: `duplicate-a-matter` (30 new PNGs) and `pinned-and-recent-matters` (14). They only add files,
so the conversion does not conflict with them. Once this feature is merged, each must bring `main` in and then turn its
PNGs into pointers with one more commit (`docs/dev-setup.md`, « A branch with raw PNGs »). `git add --renormalize` must
be run outside the agents' sandbox, which cannot write the index. The CI guard catches a miss.

## Tested, and not tested

Tested in a scratch repository with git 2.54 and `git-lfs` 3.8.1:

- with the attribute but no filter, a PNG is committed raw without any error, and `git lfs fsck --pointers` reports it;
- with the filter set by absolute path, the conversion works even when `git-lfs` is not in `PATH`;
- a branch with raw PNGs rebases on the converted `main`, then needs the extra commit described above.

Found after the conversion: a sandboxed agent can write neither `.git/lfs` nor the index, so `git status`, `git diff`
and `bun run check` died when git had to read a PNG again. The filter now uses a storage under `$TMPDIR` in that case
only; `scripts/setup-lfs.test.ts` simulates it with permission bits, not with the real sandbox.

Not tested:

- **the upload through lefthook**: `git push` is not allowed to agents. The push of this pull request is the first
  real test. GitHub is expected to refuse a push whose LFS objects are missing, so a failure should be visible.

The orchestrator's own commit, merge and rebase work with the filter on: seen on this feature's branches.

## Tasks

1. **back: tooling.** `scripts/setup-lfs.sh` (safe to run twice, clear error when `git-lfs` is missing),
   the `pre-push` entry, the CI guard, the docs.
2. **back, after 1: conversion.** `.gitattributes` and the 1,069 pointers in one commit, so that no commit has the
   attribute with raw files.

`front` reviews both. There is no UI or API change, so there is no `ux-brief.md` or `api-contract.md`.

## Done when

- `git lfs fsck --pointers HEAD` passes, and `git lfs ls-files` lists every PNG under `.orchestrator/` and nothing else.
- Each converted file has the same content as before (the pointer's sha256 equals that of the old blob).
- A PNG committed by the orchestrator in a feature worktree is stored as a pointer.
- CI is green, and an image opens from the pull request on GitHub.
