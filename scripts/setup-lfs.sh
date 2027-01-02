#!/usr/bin/env bash
# Turns on the Git LFS filter for this repository (see docs/dev-setup.md). Safe to run again.
# Writes the repository's own config, which all its worktrees share; never the global one, and no git hook (the
# upload on push is lefthook's `pre-push`). Not `git lfs install`: it does not write the absolute path of git-lfs.
# Usage: scripts/setup-lfs.sh [--worktree]   (--worktree: this worktree only, to try the filter)
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

case "$#:${1:-}" in
  0:) scope=--local ;;
  1:--worktree) scope=--worktree ;;
  *)
    echo "usage: scripts/setup-lfs.sh [--worktree]" >&2
    exit 2
    ;;
esac

# Without this extension, git can write `--worktree` to the config that all worktrees share.
if [[ "$scope" == --worktree && "$(git config --type=bool extensions.worktreeConfig)" != true ]]; then
  echo "setup-lfs: --worktree needs \`git config extensions.worktreeConfig true\` first" >&2
  exit 1
fi

if ! lfs="$(command -v git-lfs)"; then
  echo "setup-lfs: git-lfs not found; run \`brew install git-lfs\`, then this script again (see docs/dev-setup.md)" >&2
  exit 1
fi
# An absolute path: an app started from the Finder may not have Homebrew in its PATH.
[[ "$lfs" == /* ]] || lfs="$PWD/$lfs"
# git runs the filter through a shell: quote the path for it.
escaped="'\\''" # a single quote inside single quotes; in a variable so that every bash reads it the same
quoted="'${lfs//\'/$escaped}'"

# A sandboxed agent can write neither `.git/lfs` nor the index, and git-lfs needs a temp file there even to compare a
# file, so `git status` would die. Then, and only then, its storage is a temporary folder: nothing can be staged, so no
# pointer can be committed whose image is only there. The images already in `.git/lfs` are still read: git-lfs looks
# for them beside an alternate object folder of git. The test is part of the config value, not a script of the
# repository: git can run the filter before a checkout has written `scripts/`. git expands `%f` and `%%` in the value.
read -r -d '' choose_storage <<'SH' || true
c=$(git rev-parse --git-common-dir)
if [ -e "$c/lfs" ] && [ ! -w "$c/lfs" ] && i=$(git rev-parse --git-path index) && [ -e "$i" ] && [ ! -w "$i" ] && [ ! -w "${i%/*}" ]; then
n=${GIT_CONFIG_COUNT:-0}
export "GIT_CONFIG_KEY_$n=lfs.storage" "GIT_CONFIG_VALUE_$n=${TMPDIR:-/tmp/git-lfs-$(id -u)}/git-lfs-read-only" "GIT_CONFIG_COUNT=$((n + 1))"
export "GIT_ALTERNATE_OBJECT_DIRECTORIES=$c/objects${GIT_ALTERNATE_OBJECT_DIRECTORIES:+:$GIT_ALTERNATE_OBJECT_DIRECTORIES}"
fi
SH

for filter in "clean:clean -- %f" "smudge:smudge -- %f" "process:filter-process"; do
  git config "$scope" --replace-all "filter.lfs.${filter%%:*}" "$choose_storage
exec $quoted ${filter#*:}"
done
# A broken set-up then fails, instead of committing the image itself.
git config "$scope" filter.lfs.required true
# The filter takes the temporary storage only if this folder exists, and git-lfs would only make it at its first use.
mkdir -p "$(git rev-parse --git-common-dir)/lfs"

echo "setup-lfs: Git LFS filter set ($scope, $lfs)."
echo "setup-lfs: if images show as text (LFS pointers), run \`git lfs pull\`."

# With no pre-push hook, the filter's first run makes git-lfs add hooks that fail where git-lfs is not in PATH.
if [[ ! -e "$(git rev-parse --git-path hooks)/pre-push" ]]; then
  echo "setup-lfs: no pre-push hook yet: run \`bunx lefthook install\` here before any other git command." >&2
fi
