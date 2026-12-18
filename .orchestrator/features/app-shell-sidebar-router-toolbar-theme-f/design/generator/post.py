"""Print the FigCraft batch that finishes a generated file: text reflow, layout reflow, desktop gradient, shadows."""
import json, sys
ids = json.load(open(sys.argv[1] + ".ids.json"))
cmds = [{"command": "node.set", "params": {"ids": v, "props": {"textAutoResize": k}}} for k, v in ids["text"].items() if v]
cmds.append({"command": "node.set", "params": {"ids": ids["layout"], "props": {"crossAlign": "min"}}})
cmds.append({"command": "node.set", "params": {"ids": ids["layout"], "props": {"crossAlign": "center"}}})
if ids["desktop"]:
    cmds.append({"command": "node.set", "params": {"ids": ids["desktop"], "props": {"fills": [{"type": "linearGradient", "stops": ["#8C969B", "#9C9088", "#868B80"], "from": [0, 0], "to": [1, 1]}]}}})
if ids["shadow"]:
    cmds.append({"command": "node.set", "params": {"ids": ids["shadow"], "props": {"effects": [{"type": "dropShadow", "color": "#0000002E", "offset": [0, 6], "radius": 16}]}}})
print(json.dumps(cmds, separators=(",", ":")))
