"""App shell frames (#40). Usage: python3 shell.py OUT.figcraft  (then reflow + export, see README)."""
import json
import sys

from lib import Doc

NAV = [("Tableau de bord", "layout-dashboard"), ("Clients", "users"), ("Prospects", "user-plus"),
       ("Dossiers", "folder-open"), ("Personnes", "user"), ("Sociétés", "building-2"), ("Temps", "clock"),
       ("Facturation", "receipt-euro"), ("Agenda", "calendar")]
SB, SBC, TB, ROW, CTRL = 240, 56, 52, 32, 32
BREAK = 1100


def nav_item(d, parent, label, icon, collapsed, state="rest", f=1.0, y=0, x=8, w=None, inactive=False):
    """One sidebar link. state: rest | hover | active | active-hover | focus | pressed."""
    fill = {"rest": None, "hover": "surface/survol", "active": "marque/primaire-teinte",
            "active-hover": "marque/primaire-teinte", "focus": None,
            "pressed": "marque/primaire-teinte-appuye"}[state]
    active = state in ("active", "active-hover", "pressed")
    fg = "marque/primaire-teinte-texte" if active else "texte/secondaire"
    if inactive and active:
        fg = "texte/secondaire"
    iw = 40 * f if collapsed else (w or (SB - 16) * f)
    item = d.frame(parent, f"Lien · {label} · {state}", x, y, iw, ROW * f, fill=fill, radius="rayon/petit",
                   layout={"mode": "horizontal", "gap": 10 * f, "pad": [0, 12 * f, 0, 12 * f], "cross": "center"})
    d.icon(item, icon, 16 * f, fg)
    if not collapsed:
        d.text(item, "label", label, style="corps-fort" if active else "corps", color=fg if active else "texte/principal",
               size_scale=f, sizing=("fill", "hug"), auto="truncate", w=100)
    if state == "focus":
        ring(d, item, iw, ROW * f)
    return item


def ring(d, item, w, h, r=10):
    """2 px --ring at 2 px offset, as an absolute child."""
    d.frame(item, "focus-visible · ring 2px offset 2px", -4, -4, w + 8, h + 8, stroke="marque/accent", sw=2,
            radius=r, absolute=True)


def traffic_lights(d, parent, inactive=False):
    cols = ["#FF5F57", "#FEBC2E", "#28C840"] if not inactive else ["#CFC9C0"] * 3
    for i, c in enumerate(cols):
        d.frame(parent, "feu (natif, trafficLightPosition x16 y20)", 16 + 20 * i, 20, 12, 12, fill=c,
                stroke="#00000026", sw=0.5, typ="ellipse")


def sidebar(d, win, h, collapsed, active=0, vibrancy=True, f=1.0, overlay=False, hover=None, pressed_settings=False,
            focus=None):
    w = (SBC if collapsed else SB) * f
    if vibrancy:
        desk = d.frame(win, "bureau (derrière la vibrancy, illustratif)", 0, 0, w, h, fill="#7F776E")
        d.desktop_ids.append(desk)
    sb = d.frame(win, "Barre latérale" + (" · superposée" if overlay else ""), 0, 0, w, h,
                 fill="translucide/barre-laterale" if vibrancy else "surface/barre-laterale", clip=True)
    if overlay:
        d.shadow_ids.append(sb)
    d.frame(win, "bordure barre latérale", w - 1, 0, 1, h, fill="surface/bordure")
    if not collapsed:
        d.text(sb, "Harvey (mot-symbole)", "Harvey", 84 * f if f > 1 else 84, (TB * f - 20 * f) / 2,
               style="titre-carte", color="marque/primaire", size_scale=f)
    y = TB * f + 8 * f
    for i, (label, icon) in enumerate(NAV):
        st = "active" if i == active else "rest"
        if hover == i:
            st = "active-hover" if i == active else "hover"
        if focus == i:
            st = "focus"
        nav_item(d, sb, label, icon, collapsed, st, f, y=y, x=8 * f)
        y += (ROW + 2) * f
    ry = h - 12 * f - ROW * f
    d.frame(sb, "séparateur", 12 * f, ry - 8 * f, w - 24 * f, 1, fill="surface/bordure")
    nav_item(d, sb, "Réglages", "settings", collapsed, "pressed" if pressed_settings else "rest", f, y=ry, x=8 * f)
    return sb


def ghost(d, parent, name, icon, state="rest", f=1.0, size=CTRL):
    fill = {"rest": None, "hover": "surface/separateur", "pressed": "surface/bordure", "focus": None}[state]
    b = d.frame(parent, f"{name} · {state}", 0, 0, size * f, size * f, fill=fill, radius="rayon/petit",
                layout={"mode": "horizontal", "main": "center", "cross": "center"}, sizing=("fixed", "fixed"))
    d.icon(b, icon, 16 * f, "texte/principal" if state != "rest" else "texte/secondaire")
    if state == "focus":
        ring(d, b, size * f, size * f)
    return b


def search(d, parent, w, state="idle", keycap=True, f=1.0, icon_only=False):
    if icon_only:
        return ghost(d, parent, "Recherche (icône seule)", "search", "rest", f)
    fill = "surface/separateur" if state == "pressed" else "surface/surface"
    s = d.frame(parent, f"Recherche · {state}", 0, 0, w, CTRL * f, fill=fill,
                stroke="texte/secondaire" if state == "hover" else "surface/bordure", radius="rayon/petit",
                layout={"mode": "horizontal", "gap": "espace/2", "pad": [0, 6 * f, 0, 10 * f], "cross": "center"},
                sizing=("fixed", "fixed"))
    d.icon(s, "search", 16 * f, "texte/secondaire")
    d.text(s, "Rechercher…", "Rechercher…", style="corps", color="texte/secondaire", size_scale=f,
           sizing=("fill", "hug"), auto="truncate", w=100)
    if keycap:
        kc(d, s, "⌘K", f)
    if state == "focus":
        ring(d, s, w, CTRL * f)
    return s


def kc(d, parent, chord, f=1.0):
    k = d.frame(parent, f"touche {chord}", 0, 0, 10, 20 * f, fill="surface/separateur", radius="rayon/petit",
                layout={"mode": "horizontal", "pad": [0, 6 * f, 0, 6 * f], "cross": "center"}, sizing=("hug", "fixed"))
    d.text(k, chord, chord, style="corps-fort", color="texte/secondaire", size_scale=f * 0.92)
    return k


def timer(d, parent, state, f=1.0):
    running = state == "running"
    c = d.frame(parent, f"Chrono · {state} (stand-in #85)", 0, 0, 200 * f, CTRL * f, fill="surface/surface",
                stroke="surface/bordure", radius="rayon/petit",
                layout={"mode": "horizontal", "gap": "espace/2", "pad": [0, 4 * f, 0, 10 * f], "cross": "center"},
                sizing=("fixed", "fixed"))
    d.frame(c, "point", 0, 0, 8 * f, 8 * f, fill="marque/primaire" if running else "texte/secondaire", typ="ellipse",
            sizing=("fixed", "fixed"))
    d.text(c, "référence", "DOS-2025-0142 Martin", style="mono", color="texte/principal", size_scale=f * 0.92,
           sizing=("fill", "hug"), auto="truncate", w=60)
    d.text(c, "durée", "00:42:07", style="mono-fort", color="texte/principal" if running else "texte/secondaire",
           size_scale=f * 0.92)
    b = d.frame(c, "arrêter" if running else "en pause", 0, 0, 24 * f, 24 * f, radius="rayon/petit",
                layout={"mode": "horizontal", "main": "center", "cross": "center"}, sizing=("fixed", "fixed"))
    d.icon(b, "square" if running else "pause", 14 * f, "texte/secondaire")
    return c


def badge(d, parent, count="3", f=1.0):
    b = d.frame(parent, f"Validations · {count}", 0, 0, 10, 28 * f, fill="marque/primaire-teinte", radius=14 * f,
                layout={"mode": "horizontal", "gap": 6 * f, "pad": [0, 10 * f, 0, 8 * f], "cross": "center"},
                sizing=("hug", "fixed"))
    d.icon(b, "shield-check", 16 * f, "marque/primaire-teinte-texte")
    d.text(b, "compte", count, style="corps-fort", color="marque/primaire-teinte-texte", size_scale=f)
    return b


def toolbar(d, win, x, w, f=1.0, collapsed=False, narrow=False, timer_state=None, badge_n=None, search_state="idle",
            plus_state="rest", toggle_state="rest", icon_search=False):
    h = TB * f
    t = d.frame(win, "Barre d’outils (role=toolbar)", x, 0, w, h, fill="surface/fond",
                layout={"mode": "horizontal", "gap": "espace/2", "pad": [0, 12 * f, 0, (24 if collapsed else 12) * f],
                        "cross": "center"})
    ghost(d, t, "Basculer la barre latérale", "panel-left", toggle_state, f)
    used = 12 * f + (24 if collapsed else 12) * f + CTRL * f * 2 + 8 * f * 3
    if timer_state:
        used += 200 * f + 8 * f
    if badge_n:
        used += 56 * f + 8 * f
    sw = max(0, min(480 * f, w - used - 40 * f))
    search(d, t, sw, search_state, keycap=not narrow and sw > 300 * f, f=f, icon_only=icon_search)
    d.frame(t, "espace (zone de glisser)", 0, 0, 10, 10, sizing=("fill", "fixed"))
    if timer_state:
        timer(d, t, timer_state, f)
    ghost(d, t, "Nouveau (+)", "plus", plus_state, f)
    if badge_n:
        badge(d, t, badge_n, f)
    d.frame(win, "bordure barre d’outils", x, h - 1, w, 1, fill="surface/bordure")
    return t


def placeholder(d, win, x, y, w, h, title, f=1.0, not_found=False):
    bw = min(360 * f, w - 64)
    bh = (96 + 20 + 34 + 4 + 26 + 12 + 36 + (52 if not_found else 0)) * f
    blk = d.frame(win, "Bloc page (max 360)", x + (w - bw) / 2, y + (h - bh) * 0.42, bw, bh,
                  layout={"mode": "vertical", "gap": 0, "cross": "center"})
    d.icon(blk, "file-question" if not_found else "hourglass", 96 * f, "texte/secondaire", sw=1.5 * f)
    d.frame(blk, "gap", 0, 0, 1, 20 * f, sizing=("fixed", "fixed"))
    d.text(blk, "h1", title, style="titre-page", color="texte/principal", size_scale=f, w=bw, align="center",
           sizing=("fill", "hug"))
    if not not_found:
        d.frame(blk, "gap", 0, 0, 1, 4 * f, sizing=("fixed", "fixed"))
        d.text(blk, "sous-titre", "Bientôt disponible", style="titre-section", color="texte/secondaire", size_scale=f,
               w=bw, align="center", sizing=("fill", "hug"))
    d.frame(blk, "gap", 0, 0, 1, 12 * f, sizing=("fixed", "fixed"))
    body = ("Cette page n’existe pas ou a été déplacée." if not_found else
            "Cette section n’est pas encore prête. Elle arrivera dans une prochaine version de Harvey.")
    d.text(blk, "corps", body, style="corps", color="texte/secondaire", size_scale=f, w=bw, align="center",
           sizing=("fill", "hug"))
    if not_found:
        d.frame(blk, "gap", 0, 0, 1, 24 * f, sizing=("fixed", "fixed"))
        b = d.frame(blk, "Retour au tableau de bord (lien, variant default)", 0, 0, 10, 36 * f, fill="marque/primaire",
                    radius=8, layout={"mode": "horizontal", "pad": [0, 16 * f, 0, 16 * f], "cross": "center"},
                    sizing=("hug", "fixed"))
        d.text(b, "label", "Retour au tableau de bord", style="corps-fort", color="marque/sur-primaire", size_scale=f)
    return blk


def window(d, name, X, Y, W, H, mode, collapsed=False, active=0, page_title=None, f=1.0, vibrancy=True,
           timer_state=None, badge_n=None, tooltip=None, overlay=False, not_found=False, **tb):
    win = d.top(f"{name} · {'clair' if mode == 'light' else 'sombre'}", X, Y, W, H, mode)
    narrow = W < BREAK
    collapsed = collapsed or narrow
    sw = (SBC if collapsed else SB) * f
    d.frame(win, "Contenu (main)", sw, TB * f, W - sw, H - TB * f, fill="surface/fond")
    placeholder(d, win, sw, TB * f, W - sw, H - TB * f, page_title or NAV[active][0], f, not_found=not_found)
    toolbar(d, win, sw, W - sw, f, collapsed, narrow, timer_state, badge_n, **tb)
    sidebar(d, win, H, collapsed, active=-1 if not_found else active, vibrancy=vibrancy, f=f)
    traffic_lights(d, win)  # window level: they overhang the 56 px collapsed sidebar
    if tooltip is not None:
        y = TB * f + 8 * f + tooltip * (ROW + 2) * f
        tip = d.frame(win, "Infobulle (side=right)", sw + 6, y + 2 * f, 10, 28 * f, fill="texte/principal",
                      radius="rayon/petit", layout={"mode": "horizontal", "gap": "espace/2", "pad": [0, 8, 0, 8],
                                                    "cross": "center"}, sizing=("hug", "fixed"))
        d.text(tip, "label", NAV[tooltip][0], style="corps-fort", color="surface/fond", size_scale=f)
        d.text(tip, "raccourci", f"⌘{tooltip + 1}", style="corps", color="surface/bordure", size_scale=f)
        d.shadow_ids.append(tip)
    return win


GROUPS = {}


def group(fn):
    GROUPS[fn.__name__] = fn
    return fn


@group
def main_window(d, y0):
    for i, mode in enumerate(("light", "dark")):
        x = i * 1300
        window(d, "01 Fenêtre · déployée · 1200", x, y0, 1200, 800, mode)
        window(d, "02 Fenêtre · repliée + infobulle · 1200", x, y0 + 900, 1200, 800, mode, collapsed=True,
               active=1, tooltip=1)
    return y0 + 1800


STATES = [("rest", "repos"), ("hover", "survol"), ("active", "actif"), ("active-hover", "actif + survol"),
          ("focus", "focus-visible"), ("pressed", "appuyé"), ("inactive", "actif, fenêtre inactive")]


@group
def sidebar_states(d, y0):
    for i, mode in enumerate(("light", "dark")):
        x0 = i * 1900
        win = d.top(f"05 Barre latérale · états des liens · {'clair' if mode == 'light' else 'sombre'}", x0, y0,
                    1800, 330, mode)
        d.frame(win, "fond barre latérale (opaque, référence)", 0, 0, 1800, 330, fill="surface/barre-laterale")
        for c, (st, cap) in enumerate(STATES):
            x = 24 + c * 250
            d.text(win, "légende", cap, x, 20, style="legende", color="texte/secondaire")
            real = "active" if st == "inactive" else st
            nav_item(d, win, "Clients", "users", False, real, y=48, x=x, w=224, inactive=st == "inactive")
            nav_item(d, win, "Clients", "users", True, real, y=100, x=x, inactive=st == "inactive")
            if st in ("rest", "hover", "focus", "pressed"):
                nav_item(d, win, "Réglages", "settings", False, st, y=152, x=x, w=224)
                nav_item(d, win, "Réglages", "settings", True, st, y=204, x=x)
        d.text(win, "note", "Réglages est une action (ouvre la fenêtre Réglages) : jamais l’état actif, "
               "seulement repos, survol, focus-visible et appuyé.", 24, 270, style="corps", color="texte/secondaire")
    return y0 + 430


if __name__ == "__main__":
    out = sys.argv[1]
    which = sys.argv[2:] or list(GROUPS)
    d = Doc("app-shell")
    y = 0
    for g in which:
        y = GROUPS[g](d, y) + 200
    d.save(out)
    json.dump({"text": d.text_ids, "shadow": d.shadow_ids, "desktop": d.desktop_ids, "layout": d.layout_ids},
              open(out + ".ids.json", "w"))
    print(out, len(d.nodes), {k: len(v) for k, v in d.text_ids.items()})
