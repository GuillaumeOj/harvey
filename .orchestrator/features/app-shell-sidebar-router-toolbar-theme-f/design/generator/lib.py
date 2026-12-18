"""Tiny FigCraft document builder bound to Harvey variables."""
import json
import zipfile

from svgnet import icon_paths, network

TOKENS = __import__("os").path.join(__import__("os").path.dirname(__file__), "../../../../../brand/tokens.json")


def hex2rgba(h):
    h = h.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255 for i in (0, 2, 4))
    a = int(h[6:8], 16) / 255 if len(h) == 8 else 1.0
    return {"r": round(r, 7), "g": round(g, 7), "b": round(b, 7), "a": round(a, 7)}


class Doc:
    def __init__(self, name):
        self.name = name
        self.nodes = {}
        self.next = 2
        self.page = 1
        self.nodes["1"] = {
            "id": 1, "name": "Shell", "type": "page",
            "background": hex2rgba("#D9D4CC"), "flows": [],
            "prototype": {"device": "None", "background": hex2rgba("#1E1E1E"), "rotation": "portrait"},
            "guides": [], "children": [], "width": 0.0, "height": 0.0,
        }
        self.colvars = {}  # name -> (id, {light, dark})
        self.dimvars = {}  # name -> (id, value)
        self.collections = []
        self.variables = []
        self.text_ids = {"widthAndHeight": [], "height": [], "truncate": []}
        self.shadow_ids = []
        self.desktop_ids = []
        self.layout_ids = {}  # cross alignment -> ids, so post.py can restore each one after the reflow toggle
        self.mode = "light"
        tokens = json.load(open(TOKENS))
        self._make_vars(tokens)

    # ---------- variables ----------
    def _make_vars(self, t):
        c1, c2 = "VariableCollectionId:1", "VariableCollectionId:2"
        self.collections = [
            {"id": c1, "name": "Harvey · Couleurs", "modes": [{"id": c1 + "/mode1", "name": "Clair"}, {"id": c1 + "/mode2", "name": "Sombre"}]},
            {"id": c2, "name": "Harvey · Dimensions", "modes": [{"id": c2 + "/mode1", "name": "Valeur"}]},
        ]
        n = 1
        for group, entries in t["color"].items():
            for name, pair in entries.items():
                vid = f"VariableID:{n}"
                n += 1
                self.colvars[f"{group}/{name}"] = (vid, pair)
                self.variables.append({
                    "id": vid, "name": f"{group}/{name}", "collection": c1, "resolvedType": "color",
                    "values": {c1 + "/mode1": {"type": "color", "value": hex2rgba(pair["light"])},
                               c1 + "/mode2": {"type": "color", "value": hex2rgba(pair["dark"])}},
                    "description": pair.get("description", ""),
                })
        for name, pair in t.get("translucide", {}).items():
            if name.startswith("$"):
                continue
            vid = f"VariableID:{n}"
            n += 1
            self.colvars[f"translucide/{name}"] = (vid, pair)
            self.variables.append({
                "id": vid, "name": f"translucide/{name}", "collection": c1, "resolvedType": "color",
                "values": {c1 + "/mode1": {"type": "color", "value": hex2rgba(pair["light"])},
                           c1 + "/mode2": {"type": "color", "value": hex2rgba(pair["dark"])}},
                "description": pair.get("description", ""),
            })
        dims = {f"rayon/{k}": v for k, v in t["radius"].items()}
        dims.update({f"espace/{k}": v for k, v in t["space"].items()})
        for k, v in t.get("shell", {}).items():
            if not k.startswith("$"):
                dims[f"coque/{k}"] = v["px"]
        for name, v in dims.items():
            vid = f"VariableID:{n}"
            n += 1
            self.dimvars[name] = (vid, v)
            self.variables.append({
                "id": vid, "name": name, "collection": c2, "resolvedType": "number",
                "values": {c2 + "/mode1": {"type": "number", "value": float(v)}}, "description": "",
            })

    def col(self, token):
        vid, pair = self.colvars[token]
        return vid, hex2rgba(pair[self.mode])

    def dim(self, token):
        return self.dimvars[token]

    # ---------- nodes ----------
    def _add(self, parent, node):
        nid = self.next
        self.next += 1
        node["id"] = nid
        node["parent"] = parent
        self.nodes[str(nid)] = node
        self.nodes[str(parent)].setdefault("children", []).append(nid)
        return nid

    def _paint(self, node, key, token, bound, bkey):
        if token is None:
            return
        if token.startswith("#"):
            node[key] = [{"type": "solid", "color": hex2rgba(token), "opacity": 1.0, "visible": True, "blend": "normal"}]
        else:
            vid, rgba = self.col(token)
            node[key] = [{"type": "solid", "color": rgba, "opacity": 1.0, "visible": True, "blend": "normal"}]
            bound[bkey] = vid

    def _num(self, v, bound, key):
        if isinstance(v, str):
            vid, val = self.dim(v)
            bound[key] = vid
            return float(val)
        return float(v)

    def frame(self, parent, name, x=0, y=0, w=10, h=10, fill=None, stroke=None, sw=1, radius=None, clip=False,
              layout=None, sizing=None, absolute=False, opacity=None, typ="frame", stroke_align="inside",
              min_w=None, max_w=None):
        b = {}
        n = {"name": name, "type": typ, "transform": [1.0, 0.0, 0.0, 1.0, float(x), float(y)],
             "width": float(w), "height": float(h), "clip": clip}
        if typ == "ellipse":
            n.update({"start": 0.0, "sweep": 6.283185307179586, "inner": 0.0})
            n.pop("clip")
        self._paint(n, "fills", fill, b, "fill")
        if stroke:
            self._paint(n, "strokes", stroke, b, "stroke")
            n["stroke"] = {"weight": float(sw), "align": stroke_align, "sides": None, "cap_start": "none",
                           "cap_end": "none", "join": "miter", "miter_limit": 4.0, "dashes": []}
        if radius is not None:
            r = self._num(radius, b, "cornerRadius")
            n["corners"] = {"radii": [r] * 4, "smoothing": 0.6}
        if layout:
            mode = layout.get("mode", "horizontal")
            pad = layout.get("pad", [0, 0, 0, 0])
            if not isinstance(pad, list):
                pad = [pad] * 4
            padv = []
            for i, p in enumerate(pad):
                padv.append(self._num(p, b, ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"][i]))
            n["layout"] = {"mode": mode, "wrap": False, "gap": self._num(layout.get("gap", 0), b, "gap"),
                           "cross_gap": 0.0, "padding": padv, "main_align": layout.get("main", "min"),
                           "cross_align": layout.get("cross", "center"), "content_align": "auto",
                           "grid_columns": 2, "grid_rows": 2, "column_tracks": [], "row_tracks": [],
                           "strokes_included": True, "reverse_z": False}
        if sizing or absolute or min_w or max_w:
            sh, sv = sizing or ("fixed", "fixed")
            n["child_layout"] = {"sizing_h": sh, "sizing_v": sv, "absolute": absolute, "min_w": min_w,
                                 "max_w": max_w, "min_h": None, "max_h": None, "grid_column": None,
                                 "grid_row": None, "grid_column_span": 0, "grid_row_span": 0}
        if opacity is not None:
            n["opacity"] = opacity
        if b:
            n["bound"] = b
        nid = self._add(parent, n)
        if layout:
            self.layout_ids.setdefault(n["layout"]["cross_align"], []).append(nid)
        return nid

    def text(self, parent, name, chars, x=0, y=0, style="corps", color="texte/principal", w=None, align="left",
             auto=None, sizing=None, size_scale=1.0, font=None, absolute=False):
        st = STYLES[style]
        fam = font or st[0]
        b = {}
        auto = auto or ("height" if w else "widthAndHeight")
        n = {"name": name, "type": "text", "characters": chars,
             "style": {"font_family": fam, "font_style": st[1], "font_size": st[2] * size_scale,
                       "line_height": {"unit": "pixels", "value": st[3] * size_scale},
                       "letter_spacing": {"unit": "percent", "value": st[4]}, "decoration": "none",
                       "case": st[5], "fills": None, "link": None},
             "auto_resize": auto, "align_h": align, "blend": "normal",
             "transform": [1.0, 0.0, 0.0, 1.0, float(x), float(y)],
             "width": float(w or 10), "height": float(st[3] * size_scale)}
        self._paint(n, "fills", color, b, "fill")
        if sizing or absolute:
            sh, sv = sizing or ("hug", "hug")
            n["child_layout"] = {"sizing_h": sh, "sizing_v": sv, "absolute": absolute, "min_w": None, "max_w": None,
                                 "min_h": None, "max_h": None, "grid_column": None, "grid_row": None,
                                 "grid_column_span": 0, "grid_row_span": 0}
        if b:
            n["bound"] = b
        nid = self._add(parent, n)
        self.text_ids[auto].append(nid)
        return nid

    def icon(self, parent, name, size=16, color="texte/secondaire", x=0, y=0, sw=None, absolute=False):
        """A size×size box holding the lucide icon (24 grid scaled)."""
        box = self.frame(parent, f"icon · {name}", x, y, size, size, sizing=("fixed", "fixed"), absolute=absolute)
        s = size / 24
        net, mx, my, w, h = network(icon_paths(name), s)
        b = {}
        n = {"name": name, "type": "vector", "network": net, "blend": "normal",
             "transform": [1.0, 0.0, 0.0, 1.0, mx, my], "width": max(w, 0.01), "height": max(h, 0.01)}
        self._paint(n, "strokes", color, b, "stroke")
        weight = sw if sw is not None else (1.5 if size <= 20 else 2 * s)
        n["stroke"] = {"weight": float(weight), "align": "center", "sides": None, "cap_start": "round",
                       "cap_end": "round", "join": "round", "miter_limit": 4.0, "dashes": []}
        n["child_layout"] = {"sizing_h": "fixed", "sizing_v": "fixed", "absolute": True, "min_w": None, "max_w": None,
                             "min_h": None, "max_h": None, "grid_column": None, "grid_row": None,
                             "grid_column_span": 0, "grid_row_span": 0}
        if b:
            n["bound"] = b
        self._add(box, n)
        return box

    def top(self, name, x, y, w, h, mode):
        """A top-level frame on the page, in the given theme mode."""
        self.mode = mode
        b = {}
        n = {"name": name, "type": "frame", "transform": [1.0, 0.0, 0.0, 1.0, float(x), float(y)],
             "width": float(w), "height": float(h), "clip": True,
             "var_modes": {"VariableCollectionId:1": "VariableCollectionId:1/" + ("mode1" if mode == "light" else "mode2")}}
        self._paint(n, "fills", "surface/fond", b, "fill")
        rv, r = self.dim("rayon/moyen")
        n["corners"] = {"radii": [float(r)] * 4, "smoothing": 0.6}
        b["cornerRadius"] = rv
        n["bound"] = b
        return self._add(self.page, n)

    def save(self, path):
        doc = {"format": "figcraft", "version": 1, "imageIndex": [], "name": self.name, "pages": [1],
               "nodes": self.nodes, "next_id": self.next, "styles": [],
               "variables": {"collections": self.collections, "variables": self.variables},
               "current_page": 1, "document_colors": [], "comments": []}
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("document.json", json.dumps(doc, ensure_ascii=False))


# style: (family, face, size, line height, letter spacing %, case)
STYLES = {
    "titre-page": ("Inter", "SemiBold", 28, 34, -1.0, "original"),
    "titre-section": ("Inter", "SemiBold", 20, 26, 0.0, "original"),
    "titre-carte": ("Inter", "SemiBold", 15, 20, 0.0, "original"),
    "corps": ("Inter", "Regular", 13, 18, 0.0, "original"),
    "corps-fort": ("Inter", "Medium", 13, 18, 0.0, "original"),
    "petit": ("Inter", "Medium", 12, 16, 0.0, "original"),
    "legende": ("Inter", "SemiBold", 11, 14, 6.0, "upper"),
    "mono": ("JetBrains Mono", "Regular", 13, 18, 0.0, "original"),
    "mono-fort": ("JetBrains Mono", "Medium", 13, 18, 0.0, "original"),
    "mono-petit": ("JetBrains Mono", "Regular", 11, 14, 0.0, "original"),
    "annotation": ("Inter", "Medium", 12, 16, 0.0, "original"),
}
