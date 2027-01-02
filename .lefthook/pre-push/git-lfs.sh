#!/bin/sh
# Uploads the Git LFS objects of the refs being pushed (their list is on stdin). Nothing else: CI is the gate.
# A script and not a lefthook command: lefthook skips a pre-push command when HEAD has nothing new, even if the ref
# being pushed does.
# An app started from the Finder may not have Homebrew, where git-lfs is, in its PATH.
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export PATH
exec git lfs pre-push "$@"
