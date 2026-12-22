#!/usr/bin/env python3
"""Replace the shared design file with its reorganised version, only if nobody saved it in between (spec.md, section 6).

    apply.py <expected sha> <Harvey.figcraft> <new.figcraft>

The sha is the SHA-1 that `shasum` prints. Stops without touching the file if its sha is not the expected one, or if the
backup already exists. Nothing is deleted except the temporary file: a backup made before a late stop stays there.
"""

import hashlib
import os
import pathlib
import sys

BACKUP = "Harvey (before reorganisation).figcraft"


def sha(data):
    return hashlib.sha1(data).hexdigest()


def write_new(path, data):
    """Write a file that must not exist yet, then read it back."""
    with open(path, "xb") as file:
        file.write(data)
        file.flush()
        os.fsync(file.fileno())
    if path.read_bytes() != data:
        sys.exit(f"apply: {path} was not written correctly")


def apply(expected, target, source):
    backup = target.with_name(BACKUP)
    temporary = target.with_name(f"{target.name}.reorganised.tmp")
    if backup.exists():
        sys.exit(f"apply: {backup} already exists, nothing done")
    current = target.read_bytes()
    if sha(current) != expected:
        sys.exit(f"apply: {target} is {sha(current)}, not {expected}, nothing done")
    new = source.read_bytes()

    write_new(backup, current)
    print(f"backup: {sha(current)}  {backup}")
    write_new(temporary, new)
    try:
        if sha(target.read_bytes()) != expected:
            sys.exit(f"apply: {target} changed during the run, not replaced; {backup} was made and is left there")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    if target.read_bytes() != new:
        sys.exit(f"apply: {target} does not hold the new file; the old one is in {backup}")
    print(f"saved:  {sha(new)}  {target}")


def main():
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    apply(sys.argv[1], pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3]))


if __name__ == "__main__":
    main()
