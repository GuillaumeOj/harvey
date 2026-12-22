#!/usr/bin/env python3
"""Proof that the reorganisation changed nothing but places and names (spec.md, section 6).

    verify.py <before.figcraft> <after.figcraft>
    verify.py --png <figcraft-cli> <work dir> <before.figcraft> <after.figcraft>

The first form compares the JSON of the two files. The second exports every top-level frame and every master of both files
as PNG, in a few parallel processes, and compares the hashes. Exit code 1 with the list of differences, 0 without.

The PNG result depends on the FigCraft version. 0.12.1 finds no difference. 0.21.0 draws a few pixels differently depending on
where a layer sits on the canvas, so 8 layers differ by 3 to 54 pixels: 57072, 57344, 57616, 45997, 46590, 46655, 61211, 61940.
Shifting only these layers in the original file gives the same PNGs as the reorganised file: the design data is unchanged.
"""

import collections
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor

import reorganise as r

IDENTITY = [1, 0, 0, 1, 0, 0]
CONTAINERS = ("page", "section")
JOBS = 4


def load(path):
    with zipfile.ZipFile(path) as archive:
        if archive.testzip():
            sys.exit(f"verify: {path} is damaged")
        others = {i.filename: hashlib.sha256(archive.read(i)).hexdigest() for i in archive.infolist()
                  if i.filename != "document.json"}
        return json.loads(archive.read("document.json")), others


def is_top(nodes, node):
    """A top-level layer: directly on a page or in a section."""
    return node["type"] != "page" and nodes[str(node["parent"])]["type"] in CONTAINERS


def top_layers(nodes, *types):
    return [n["id"] for n in nodes.values() if n["type"] in types and is_top(nodes, n)]


def moved(node, allowed):
    """The layer without the fields that may change; the transform keeps its matrix, not its position."""
    kept = {k: v for k, v in node.items() if k not in allowed}
    if "place" in allowed:
        kept.pop("parent", None)
        kept["transform"] = node.get("transform", IDENTITY)[:4]
    return kept


def verify(before, after, files_before, files_after):
    errors = []
    old, new = before["nodes"], after["nodes"]
    page_names = {page: name for _, pages in r.PAGES for _, page, name, _ in pages if page}
    section_names = {section: name for section, name, _ in r.MASTER_SECTIONS}
    titles = {title: section_names[section] for section, (title, _) in r.HEADERS.items()}
    names = {**page_names, **section_names, **r.FRAME_NAMES}
    removed = {layer for pair in r.EMPTIED_SECTIONS.items() for layer in pair}

    # The rest of the document and the images.
    for key in {*before, *after} - {"nodes", "pages", "next_id", "current_page"}:
        if before.get(key) != after.get(key):
            errors.append(f"document field {key} changed")
    if files_before != files_after:
        errors.append("the images changed")

    # Every layer that existed.
    for key, node in old.items():
        layer = int(key)
        now = new.get(key)
        if now is None:
            if layer not in removed:
                errors.append(f"layer {key} « {node['name']} » is gone")
            continue
        allowed = set()
        if node["type"] in CONTAINERS:
            allowed.add("children")
        if node["type"] == "section":
            allowed |= {"width", "height"}
        if is_top(old, node):
            allowed.add("place")
        if layer in names:
            allowed.add("name")
            if now["name"] != names[layer]:
                errors.append(f"layer {key} is named « {now['name']} », not « {names[layer]} »")
        if layer in titles or layer in r.NOTE_EDITS:
            allowed |= {"characters", "width", "height", "auto_resize", "child_layout"}
            expected = titles.get(layer, node["characters"])
            for a, b in r.NOTE_EDITS.get(layer, []):
                expected = expected.replace(a, b)
            if now["characters"] != expected:
                errors.append(f"text {key} does not have the expected words")
        a, b = moved(node, allowed), moved(now, allowed)
        if a != b:
            fields = sorted(k for k in {*a, *b} if a.get(k) != b.get(k))
            errors.append(f"layer {key} « {node['name']} » changed: {', '.join(fields)}")

    # What is new: only pages, sections, texts and the Read me frame, never inside an existing frame.
    added = [node for key, node in new.items() if key not in old]
    for node in added:
        if node["id"] < before["next_id"] or node["type"] not in ("page", "section", "text", "frame"):
            errors.append(f"unexpected new layer {node['id']} « {node['name']} » ({node['type']})")
    frames = [node for node in added if node["type"] == "frame"]
    if [node["name"] for node in frames] != ["Read me"]:
        errors.append(f"unexpected new frames: {[node['name'] for node in frames]}")
    if after["next_id"] <= max(map(int, new)):
        errors.append("next_id is not above every id")

    # The tree: each layer is in exactly one child list, that of its parent, and reachable from a page.
    seen, queue = collections.Counter(after["pages"]), list(after["pages"])
    while queue:
        parent = queue.pop()
        for child in new[str(parent)].get("children", []):
            seen[child] += 1
            if str(child) not in new:
                errors.append(f"layer {child}, listed in {parent}, does not exist")
                continue
            if new[str(child)]["parent"] != parent:
                errors.append(f"layer {child} is listed in {parent} but its parent is {new[str(child)]['parent']}")
            if seen[child] == 1:
                queue.append(child)
    errors += [f"layer {layer} is in {count} child lists" for layer, count in seen.items() if count > 1]
    errors += [f"layer {key} is in no child list" for key in new if int(key) not in seen]
    errors += [f"key {key} holds layer {node['id']}" for key, node in new.items() if int(key) != node["id"]]
    if new[str(after["current_page"])]["name"] != "Read me" or after["pages"][0] != after["current_page"]:
        errors.append("the file does not open on Read me")

    # Instances. Their `component` is compared above; here, the master must still be a component.
    instances = 0
    for node in new.values():
        if node["type"] == "instance":
            instances += 1
            if new.get(str(node["component"]), {}).get("type") != "component":
                errors.append(f"instance {node['id']} lost its master {node['component']}")

    top = top_layers(old, "frame")
    print(f"layers: {len(old)} before, {len(new)} after ({len(added)} added, {len(old.keys() - new.keys())} removed)")
    print(f"pages: {len(before['pages'])} before, {len(after['pages'])} after; {instances} instances checked")
    print(f"top-level frames: {len(top)}, on another page: {sum(page(old, k) != page(new, k) for k in top if str(k) in new)}")
    return errors


def page(nodes, key):
    node = nodes[str(key)]
    while node["type"] != "page":
        node = nodes[str(node["parent"])]
    return node["id"]


def export(cli, path, ids, folder):
    """Export the layers in JOBS processes, each of which loads the file once. Returns {id: hash}."""
    folder.mkdir(parents=True, exist_ok=True)
    source = pathlib.Path(path).resolve()
    cli = os.path.abspath(shutil.which(cli) or cli)  # the processes run in another folder

    def job(n):
        steps = [{"command": "file.export", "params": {"ids": [i], "format": "png", "scale": 1, "path": f"{i}.png"}}
                 for i in ids[n::JOBS]]
        script = folder / f"steps-{n}.json"
        script.write_text(json.dumps(steps))
        done = subprocess.run([cli, "run", script.name, "--in", str(source)], cwd=folder, capture_output=True, text=True)
        if done.returncode or '"ok":false' in done.stdout:
            sys.exit(f"verify: export failed: {done.stderr[-500:]}{done.stdout[-500:]}")

    for i in ids:
        (folder / f"{i}.png").unlink(missing_ok=True)
    with ThreadPoolExecutor(JOBS) as pool:
        list(pool.map(job, range(JOBS)))
    return {i: hashlib.sha256((folder / f"{i}.png").read_bytes()).hexdigest() for i in ids}


def verify_png(cli, work, before_path, after_path, before, after):
    nodes = before["nodes"]
    frames = top_layers(nodes, "frame")
    masters = top_layers(nodes, *r.MASTER_TYPES)
    missing = [i for i in frames + masters if str(i) not in after["nodes"]]
    if missing:
        return [f"layer {i} is not in the second file" for i in missing]
    work = pathlib.Path(work)
    a = export(cli, before_path, frames + masters, work / "before")
    b = export(cli, after_path, frames + masters, work / "after")
    print(f"PNG: {len(frames)} top-level frames and {len(masters)} masters compared")
    return [f"the PNG of {i} « {nodes[str(i)]['name']} » changed" for i in a if a[i] != b[i]]


def main():
    args = sys.argv[1:]
    png = args[:1] == ["--png"]
    if len(args) != (5 if png else 2):
        sys.exit(__doc__)
    before_path, after_path = args[-2:]
    (before, files_before), (after, files_after) = load(before_path), load(after_path)
    if png:
        errors = verify_png(args[1], args[2], before_path, after_path, before, after)
    else:
        errors = verify(before, after, files_before, files_after)
    for error in errors[:100]:
        print(f"FAIL {error}")
    print(f"{'FAILED' if errors else 'OK'}: {len(errors)} differences")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
