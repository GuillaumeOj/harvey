"""SVG (lucide) elements -> FigCraft vector networks."""
import math
import re

ICON_DIR = __import__("os").environ.get("LUCIDE_ICONS", "/tmp/claude-501/lucide/package/icons")


def _tok(d):
    return re.findall(r"[MmLlHhVvCcSsQqAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?", d)


def _arc_to_cubics(x1, y1, rx, ry, phi, fa, fs, x2, y2):
    if rx == 0 or ry == 0:
        return [((x1, y1), (x2, y2), (x2, y2))]
    phi = math.radians(phi)
    cp, sp = math.cos(phi), math.sin(phi)
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = cp * dx + sp * dy, -sp * dx + cp * dy
    rx, ry = abs(rx), abs(ry)
    lam = x1p**2 / rx**2 + y1p**2 / ry**2
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num = rx**2 * ry**2 - rx**2 * y1p**2 - ry**2 * x1p**2
    den = rx**2 * y1p**2 + ry**2 * x1p**2
    co = math.sqrt(max(0, num / den)) if den else 0
    if fa == fs:
        co = -co
    cxp, cyp = co * rx * y1p / ry, -co * ry * x1p / rx
    cx = cp * cxp - sp * cyp + (x1 + x2) / 2
    cy = sp * cxp + cp * cyp + (y1 + y2) / 2

    def ang(ux, uy, vx, vy):
        a = math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        return a

    t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not fs and dt > 0:
        dt -= 2 * math.pi
    elif fs and dt < 0:
        dt += 2 * math.pi
    n = max(1, math.ceil(abs(dt) / (math.pi / 2) - 1e-9))
    d = dt / n
    k = 4 / 3 * math.tan(d / 4)
    out = []

    def pt(t):
        return (cx + rx * math.cos(t) * cp - ry * math.sin(t) * sp, cy + rx * math.cos(t) * sp + ry * math.sin(t) * cp)

    def der(t):
        return (-rx * math.sin(t) * cp - ry * math.cos(t) * sp, -rx * math.sin(t) * sp + ry * math.cos(t) * cp)

    t = t1
    for _ in range(n):
        p0, p3 = pt(t), pt(t + d)
        d0, d3 = der(t), der(t + d)
        c1 = (p0[0] + k * d0[0], p0[1] + k * d0[1])
        c2 = (p3[0] - k * d3[0], p3[1] - k * d3[1])
        out.append((c1, c2, p3))
        t += d
    out[-1] = (out[-1][0], out[-1][1], (x2, y2))
    return out


def parse_path(d):
    """-> list of subpaths: (start, [(c1, c2, p) | (None, None, p)], closed)."""
    toks = _tok(d)
    i = 0
    subs = []
    cur = None
    cmd = None
    x = y = 0.0
    sx = sy = 0.0
    last_c2 = None

    def num():
        nonlocal i
        v = float(toks[i])
        i += 1
        return v

    while i < len(toks):
        if re.match(r"[A-Za-z]", toks[i]):
            cmd = toks[i]
            i += 1
        if cmd in "Zz":
            if cur:
                cur[2] = True
            x, y = sx, sy
            cur = None
            last_c2 = None
            cmd = None
            continue
        rel = cmd.islower()
        c = cmd.upper()
        if c == "M":
            nx, ny = num(), num()
            if rel:
                nx, ny = x + nx, y + ny
            x, y, sx, sy = nx, ny, nx, ny
            cur = [(x, y), [], False]
            subs.append(cur)
            cmd = "l" if rel else "L"
            last_c2 = None
            continue
        if cur is None:
            cur = [(x, y), [], False]
            subs.append(cur)
            sx, sy = x, y
        if c in "LHV":
            if c == "L":
                nx, ny = num(), num()
                if rel:
                    nx, ny = x + nx, y + ny
            elif c == "H":
                nx = num() + (x if rel else 0)
                ny = y
            else:
                ny = num() + (y if rel else 0)
                nx = x
            cur[1].append((None, None, (nx, ny)))
            x, y = nx, ny
            last_c2 = None
        elif c in "CS":
            if c == "C":
                vals = [num() for _ in range(6)]
                if rel:
                    vals = [v + (x if j % 2 == 0 else y) for j, v in enumerate(vals)]
                c1 = (vals[0], vals[1])
                c2 = (vals[2], vals[3])
                p = (vals[4], vals[5])
            else:
                vals = [num() for _ in range(4)]
                if rel:
                    vals = [v + (x if j % 2 == 0 else y) for j, v in enumerate(vals)]
                c1 = (2 * x - last_c2[0], 2 * y - last_c2[1]) if last_c2 else (x, y)
                c2 = (vals[0], vals[1])
                p = (vals[2], vals[3])
            cur[1].append((c1, c2, p))
            last_c2 = c2
            x, y = p
        elif c == "Q":
            vals = [num() for _ in range(4)]
            if rel:
                vals = [v + (x if j % 2 == 0 else y) for j, v in enumerate(vals)]
            q = (vals[0], vals[1])
            p = (vals[2], vals[3])
            c1 = (x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y))
            c2 = (p[0] + 2 / 3 * (q[0] - p[0]), p[1] + 2 / 3 * (q[1] - p[1]))
            cur[1].append((c1, c2, p))
            x, y = p
            last_c2 = None
        elif c == "A":
            rx, ry, phi, fa, fs, nx, ny = num(), num(), num(), num(), num(), num(), num()
            if rel:
                nx, ny = x + nx, y + ny
            for seg in _arc_to_cubics(x, y, rx, ry, phi, int(fa), int(fs), nx, ny):
                cur[1].append(seg)
            x, y = nx, ny
            last_c2 = None
        else:
            raise ValueError(f"unsupported command {cmd}")
    return subs


def element_paths(svg):
    out = []
    for m in re.finditer(r"<(path|circle|rect|line|polyline|polygon|ellipse)\b([^>]*)/?>", svg):
        tag, attrs = m.group(1), dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(2)))
        f = lambda k, dflt=0.0: float(attrs.get(k, dflt))
        if tag == "path":
            out.append(attrs["d"])
        elif tag in ("circle", "ellipse"):
            cx, cy = f("cx"), f("cy")
            rx = f("r") if tag == "circle" else f("rx")
            ry = f("r") if tag == "circle" else f("ry")
            out.append(f"M{cx - rx} {cy}A{rx} {ry} 0 1 0 {cx + rx} {cy}A{rx} {ry} 0 1 0 {cx - rx} {cy}Z")
        elif tag == "rect":
            x, y, w, h = f("x"), f("y"), f("width"), f("height")
            r = f("rx", attrs.get("ry", 0))
            if r:
                out.append(
                    f"M{x + r} {y}H{x + w - r}A{r} {r} 0 0 1 {x + w} {y + r}V{y + h - r}"
                    f"A{r} {r} 0 0 1 {x + w - r} {y + h}H{x + r}A{r} {r} 0 0 1 {x} {y + h - r}"
                    f"V{y + r}A{r} {r} 0 0 1 {x + r} {y}Z"
                )
            else:
                out.append(f"M{x} {y}H{x + w}V{y + h}H{x}Z")
        elif tag == "line":
            out.append(f"M{f('x1')} {f('y1')}L{f('x2')} {f('y2')}")
        else:
            pts = attrs["points"].split()
            d = "M" + " L".join(f"{pts[j]} {pts[j + 1]}" for j in range(0, len(pts), 2))
            out.append(d + ("Z" if tag == "polygon" else ""))
    return out


def network(ds, scale):
    """Build a vector network from path strings; returns (network, minx, miny, w, h)."""
    verts, segs = [], []

    def vid(p):
        verts.append({"x": p[0] * scale, "y": p[1] * scale, "radius": 0.0})
        return len(verts) - 1

    for d in ds:
        for start, cmds, closed in parse_path(d):
            s = vid(start)
            prev = s
            prevp = start
            for k, (c1, c2, p) in enumerate(cmds):
                last = k == len(cmds) - 1
                if last and closed and abs(p[0] - start[0]) < 1e-6 and abs(p[1] - start[1]) < 1e-6:
                    b = s
                else:
                    b = vid(p)
                if c1 is None:
                    ta, tb = [0.0, 0.0], [0.0, 0.0]
                else:
                    ta = [(c1[0] - prevp[0]) * scale, (c1[1] - prevp[1]) * scale]
                    tb = [(c2[0] - p[0]) * scale, (c2[1] - p[1]) * scale]
                segs.append({"a": prev, "b": b, "ta": ta, "tb": tb})
                prev, prevp = b, p
            if closed and prev != s:
                segs.append({"a": prev, "b": s, "ta": [0.0, 0.0], "tb": [0.0, 0.0]})
    # bounds by sampling the curves
    xs, ys = [], []
    for sg in segs:
        a, b = verts[sg["a"]], verts[sg["b"]]
        p0 = (a["x"], a["y"])
        p3 = (b["x"], b["y"])
        p1 = (p0[0] + sg["ta"][0], p0[1] + sg["ta"][1])
        p2 = (p3[0] + sg["tb"][0], p3[1] + sg["tb"][1])
        for j in range(21):
            t = j / 20
            mt = 1 - t
            xs.append(mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0])
            ys.append(mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1])
    mnx, mny = min(xs), min(ys)
    for v in verts:
        v["x"] -= mnx
        v["y"] -= mny
    return {"vertices": verts, "segments": segs, "regions": []}, mnx, mny, max(xs) - mnx, max(ys) - mny


_cache = {}


def icon_paths(name):
    if name not in _cache:
        with open(f"{ICON_DIR}/{name}.svg") as fh:
            _cache[name] = element_paths(fh.read())
    return _cache[name]
