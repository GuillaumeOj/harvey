#!/usr/bin/env python3
"""Replace the shared design file with its reorganised version, only if nobody saved it in between (spec.md, section 6).

    apply.py <expected sha> <Harvey.figcraft> <new sha> <new.figcraft>

A sha is the SHA-1 that `shasum` prints. Stops without touching the file if one is not the expected one, or if there is
already a backup of another version. The new bytes go into the existing file, which keeps its identity in Google Drive
(a rename over it is refused there). That is not atomic: if the write fails, the old bytes are written back.
"""

import hashlib
import os
import pathlib
import sys

BACKUP = "Harvey (before reorganisation).figcraft"


def sha(data):
    return hashlib.sha1(data).hexdigest()


def write(file, data):
    file.write(data)
    file.truncate()
    file.flush()
    os.fsync(file.fileno())


def overwrite(path, data):
    """Put the bytes in the existing file and read it back."""
    with open(path, "r+b") as file:
        write(file, data)
    if path.read_bytes() != data:
        raise OSError("the file read back is not the one written")


def apply(expected, target, new_sha, source):
    backup = target.with_name(BACKUP)
    new = source.read_bytes()
    if sha(new) != new_sha:
        sys.exit(f"apply: {source} is {sha(new)}, not {new_sha}, nothing done")
    current = target.read_bytes()
    if sha(current) != expected:
        sys.exit(f"apply: {target} is {sha(current)}, not {expected}, nothing done")
    if not backup.exists():
        with open(backup, "xb") as file:
            write(file, current)
    if sha(backup.read_bytes()) != expected:
        sys.exit(f"apply: {backup} is not a copy of {expected}, {target} not touched")
    print(f"backup: {expected}  {backup}")

    try:
        open(target, "r+b").close()
    except OSError as error:
        sys.exit(f"apply: {target} cannot be opened for writing, not touched: {error}")
    if sha(target.read_bytes()) != expected:
        sys.exit(f"apply: {target} changed during the run, not touched")
    try:
        overwrite(target, new)
    except BaseException as error:
        try:
            overwrite(target, current)
        except BaseException as second:
            sys.exit(f"apply: write failed ({error!r}) AND restore failed ({second!r}): {target} is damaged, use {backup}")
        sys.exit(f"apply: write failed ({error!r}); the old version is back in {target}")
    print(f"saved:  {new_sha}  {target}")


def main():
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    apply(sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3], pathlib.Path(sys.argv[4]))


if __name__ == "__main__":
    main()
