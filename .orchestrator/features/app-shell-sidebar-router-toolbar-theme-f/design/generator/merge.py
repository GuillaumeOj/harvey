"""Merge processed (reflowed) FigCraft files into one page, stacking each file's frames below the previous ones.

Usage: python3 merge.py OUT.figcraft IN1.figcraft IN2.figcraft ...
All inputs come from this generator, so they share the same variable collections (the first file's are kept).
"""
import json
import sys
import zipfile

GAP = 300


def load(path):
    with zipfile.ZipFile(path) as z:
        return json.loads(z.read("document.json"))


def main(out, inputs):
    base = load(inputs[0])
    page = base["nodes"][str(base["pages"][0])]
    nodes = {k: v for k, v in base["nodes"].items()}
    next_id = base["next_id"]

    def bottom():
        return max(nodes[str(c)].get("transform", [1, 0, 0, 1, 0, 0])[5] + nodes[str(c)]["height"] for c in page["children"])

    for path in inputs[1:]:
        doc = load(path)
        src_page = doc["pages"][0]
        shift = next_id
        dy = bottom() + GAP
        remap = lambda i: page["id"] if i == src_page else i + shift
        for k, n in doc["nodes"].items():
            if n["id"] == src_page:
                continue
            n = dict(n)
            n["id"] = remap(n["id"])
            n["parent"] = remap(n["parent"])
            if "children" in n:
                n["children"] = [remap(c) for c in n["children"]]
            if n["parent"] == page["id"]:
                t = list(n.get("transform", [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]))
                t[5] += dy
                n["transform"] = t
                page["children"].append(n["id"])
            nodes[str(n["id"])] = n
        next_id = doc["next_id"] + shift
    base["nodes"] = nodes
    base["next_id"] = next_id
    base["name"] = "app-shell"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("document.json", json.dumps(base, ensure_ascii=False))
    print(out, len(nodes), "nodes,", len(page["children"]), "frames")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
