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
    if not collapsed and not overlay:  # the overlay keeps the toolbar toggle at x 80, over the wordmark's place
        d.text(sb, "Harvey (mot-symbole)", "Harvey", 84, (TB * f - 20 * f) / 2,
               style="titre-carte", color="marque/primaire", size_scale=f)
    ry = h - 12 * f - ROW * f
    lst = d.frame(sb, "liste (nav, défile si besoin)", 0, TB * f, w, ry - 8 * f - 4 - TB * f, clip=True)
    y = 8 * f
    for i, (label, icon) in enumerate(NAV):
        st = "active" if i == active else "rest"
        if hover == i:
            st = "active-hover" if i == active else "hover"
        if focus == i:
            st = "focus"
        nav_item(d, lst, label, icon, collapsed, st, f, y=y, x=8 * f)
        y += (ROW + 2) * f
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


def timer(d, parent, state, f=1.0, w=None):
    running = state == "running"
    c = d.frame(parent, f"Chrono · {state} (stand-in #85)", 0, 0, w or 200 * f, CTRL * f, fill="surface/surface",
                stroke="surface/bordure", radius="rayon/petit",
                layout={"mode": "horizontal", "gap": "espace/2", "pad": [0, 4 * f, 0, 10 * f], "cross": "center"},
                sizing=("fixed", "fixed"))
    d.frame(c, "point", 0, 0, 8 * f, 8 * f, fill="marque/primaire" if running else "texte/secondaire", typ="ellipse",
            sizing=("fixed", "fixed"))
    d.text(c, "référence", "2026-0042", style="mono", color="texte/principal", size_scale=f * 0.92,
           sizing=("fill", "hug"), auto="truncate", w=60)
    d.text(c, "durée", "00:42:07", style="mono-fort", color="texte/principal" if running else "texte/secondaire",
           size_scale=f * 0.92)
    b = d.frame(c, "Arrêter" if running else "Reprendre", 0, 0, 24 * f, 24 * f, radius="rayon/petit",
                layout={"mode": "horizontal", "main": "center", "cross": "center"}, sizing=("fixed", "fixed"))
    d.icon(b, "square" if running else "play", 14 * f, "texte/secondaire")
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
    if badge_n:
        used += (36 + 9 * len(badge_n)) * f + 8 * f
    tw = 200 * f
    if timer_state:
        rest = w - used - (32 * f if icon_search else 200 * f) - 8 * f
        tw = max(140 * f, min(200 * f, rest))
        used += tw + 8 * f
    sw = max(0, min(480 * f, w - used - 40 * f))
    search(d, t, sw, search_state, keycap=not narrow and sw > 300 * f, f=f, icon_only=icon_search)
    d.frame(t, "espace (zone de glisser)", 0, 0, 10, 10, sizing=("fill", "fixed"))
    if timer_state:
        timer(d, t, timer_state, f, tw)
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


def cell(d, win, x, y, cap=None, w=None):
    if cap:
        d.text(win, "légende", cap, x, y - 22, style="legende", color="texte/secondaire")
    return d.frame(win, f"cellule · {cap or ''}", x, y, w or 10, CTRL, layout={"mode": "horizontal", "gap": "espace/2",
                   "cross": "center", "main": "max" if w else "min"}, sizing=("fixed" if w else "hug", "fixed"))


def menu_empty(d, win, x, y):
    m = d.frame(win, "Menu Nouveau · vide (role=menu)", x, y, 280, 10, fill="surface/surface", stroke="surface/bordure",
                radius="rayon/moyen", layout={"mode": "vertical", "pad": "espace/1", "cross": "min"},
                sizing=("fixed", "hug"))
    row = d.frame(m, "ligne désactivée (aria-disabled)", 0, 0, 272, 10, radius="rayon/petit",
                  layout={"mode": "horizontal", "pad": [6, 8, 6, 8], "cross": "center"}, sizing=("fill", "hug"))
    d.text(row, "Aucune création", "Aucune création disponible pour le moment.", style="corps",
           color="texte/secondaire", w=256, sizing=("fill", "hug"))
    d.shadow_ids.append(m)
    return m


@group
def toolbar_states(d, y0):
    for i, mode in enumerate(("light", "dark")):
        x0 = i * 1700
        win = d.top(f"06 Barre d’outils · états · {'clair' if mode == 'light' else 'sombre'}", x0, y0, 1600, 640, mode)
        d.text(win, "titre", "Basculer la barre latérale", 24, 24, style="titre-carte")
        for c, st in enumerate(("rest", "hover", "focus", "pressed")):
            ghost(d, cell(d, win, 24 + c * 140, 84, {"rest": "repos", "hover": "survol", "focus": "focus-visible",
                                                      "pressed": "appuyé"}[st]), "Basculer", "panel-left", st)
        d.text(win, "titre", "Recherche (bouton, ⌘K)", 640, 24, style="titre-carte")
        for c, (st, cap) in enumerate((("idle", "repos"), ("hover", "survol"), ("focus", "focus-visible"),
                                        ("pressed", "appuyé / palette ouverte"))):
            search(d, cell(d, win, 640 + (c % 2) * 470, 84 + (c // 2) * 76, cap), 440, st)
        search(d, cell(d, win, 640, 236, "< 1 100 px : sans touche"), 440, "idle", keycap=False)
        search(d, cell(d, win, 1110, 236, "largeur < ~560 px : icône seule"), 0, icon_only=True)
        d.text(win, "titre", "Chrono · Nouveau · Validations (groupe de droite)", 24, 300, style="titre-carte")
        rows = [("chrono vide, aucune validation : rien, aucune largeur", None, None),
                ("chrono en cours", "running", None), ("chrono en pause", "paused", None),
                ("3 validations en attente", None, "3"), ("plus de 99", "running", "99+")]
        for r, (cap, ts, bn) in enumerate(rows):
            col, row = r % 2, r // 2
            c = cell(d, win, 24 + col * 560, 360 + row * 76, cap, w=480)
            d.frame(c, "bord gauche (illustratif)", 0, 0, 1, CTRL, fill="surface/bordure", sizing=("fixed", "fixed"))
            d.frame(c, "espace", 0, 0, 10, 10, sizing=("fill", "fixed"))
            if ts:
                timer(d, c, ts)
            ghost(d, c, "Nouveau (+)", "plus", "rest")
            if bn:
                badge(d, c, bn)
        d.text(win, "titre", "Nouveau (+)", 1150, 300, style="titre-carte")
        for c, st in enumerate(("rest", "hover", "focus")):
            ghost(d, cell(d, win, 1150 + c * 120, 360, {"rest": "repos", "hover": "survol",
                                                         "focus": "focus-visible"}[st]), "Nouveau (+)", "plus", st)
        ghost(d, cell(d, win, 1290, 436, "ouvert, registre vide (⌘N aussi)"), "Nouveau (+)", "plus", "pressed")
        menu_empty(d, win, 1290 + 32 - 280, 436 + 32 + 6)
    return y0 + 740


def scrim(d, win, W, H):
    d.frame(win, "voile (aria-hidden)", 0, 0, W, H, fill="translucide/voile")


def dialog(d, win, name, x, y, w, h=None):
    dl = d.frame(win, name, x, y, w, h or 10, fill="surface/surface", stroke="surface/bordure", radius="rayon/grand",
                 clip=True, layout={"mode": "vertical", "cross": "center"}, sizing=("fixed", "fixed" if h else "hug"))
    d.shadow_ids.append(dl)
    return dl


def palette(d, win, W, typed=None):
    dl = dialog(d, win, "Palette de recherche (role=dialog, « Recherche »)", (W - 560) / 2, 120, 560)
    f = d.frame(dl, "champ (input autofocus)", 0, 0, 560, 52, layout={"mode": "horizontal", "gap": 10,
                "pad": [0, 16, 0, 16], "cross": "center"}, sizing=("fill", "fixed"))
    d.icon(f, "search", 18, "texte/secondaire")
    if typed:
        d.text(f, "saisie", typed, style="titre-carte", color="texte/principal")
        d.frame(f, "curseur", 0, 0, 1.5, 20, fill="marque/primaire", sizing=("fixed", "fixed"))
    else:
        d.frame(f, "curseur", 0, 0, 1.5, 20, fill="marque/primaire", sizing=("fixed", "fixed"))
        d.text(f, "placeholder", "Rechercher…", style="titre-carte", color="texte/secondaire")
    d.frame(dl, "filet", 0, 0, 560, 1, fill="surface/bordure", sizing=("fill", "fixed"))
    b = d.frame(dl, "corps", 0, 0, 560, 10, layout={"mode": "vertical", "gap": "espace/1", "pad": [28, 24, 28, 24],
                "cross": "center"}, sizing=("fill", "hug"))
    d.text(b, "à venir", "La recherche arrive bientôt.", style="corps", color="texte/secondaire")
    d.text(b, "indice", "Échap pour fermer", style="legende", color="texte/secondaire")


HELP = [("Général", [("Rechercher", "⌘K"), ("Réglages", "⌘,"), ("Raccourcis clavier", "⌘/")]),
        ("Création et temps", [("Nouveau (selon la page)", "⌘N"), ("Démarrer ou arrêter le chrono", "⌘T")]),
        ("Page", [("Filtrer la page", "⌘F")]),
        ("Navigation", [("Afficher ou masquer la barre latérale", "⌃⌘S")] +
         [(f"Aller à {n}", f"⌘{i + 1}") for i, (n, _) in enumerate(NAV)])]


def help_sheet(d, win, W, H):
    mh = H * 0.8
    dl = dialog(d, win, "Raccourcis clavier (role=dialog)", (W - 560) / 2, (H - mh) / 2, 560, mh)
    hd = d.frame(dl, "en-tête", 0, 0, 560, 64, layout={"mode": "horizontal", "pad": [0, 16, 0, 24], "cross": "center"},
                 sizing=("fill", "fixed"))
    d.text(hd, "h2", "Raccourcis clavier", style="titre-section")
    d.frame(hd, "espace", 0, 0, 10, 10, sizing=("fill", "fixed"))
    ghost(d, hd, "Fermer (x)", "x")
    body = d.frame(dl, "corps (défile)", 0, 0, 560, mh - 64, clip=True,
                   layout={"mode": "vertical", "gap": "espace/6", "pad": [4, 24, 24, 24], "cross": "center"},
                   sizing=("fill", "fixed"))
    for g, rows in HELP:
        grp = d.frame(body, f"groupe {g}", 0, 0, 512, 10, layout={"mode": "vertical", "gap": 0, "cross": "center"},
                      sizing=("fill", "hug"))
        d.text(grp, "h3", g, style="legende", color="texte/secondaire", w=512, sizing=("fill", "hug"))
        d.frame(grp, "gap", 0, 0, 1, 6, sizing=("fixed", "fixed"))
        for label, chord in rows:
            r = d.frame(grp, f"ligne {label}", 0, 0, 512, 32, layout={"mode": "horizontal", "cross": "center"},
                        sizing=("fill", "fixed"))
            d.text(r, "dt", label, style="corps", color="texte/principal")
            d.frame(r, "espace", 0, 0, 10, 10, sizing=("fill", "fixed"))
            kc(d, r, chord)
    d.frame(win, "barre de défilement (indicatif)", (W - 560) / 2 + 560 - 8, (H - mh) / 2 + 72, 4, 260,
            fill="surface/bordure", radius=2)


@group
def pages(d, y0):
    for i, mode in enumerate(("light", "dark")):
        x = i * 1300
        window(d, "07 Page introuvable · 1200", x, y0, 1200, 800, mode, not_found=True,
               page_title="Page introuvable")
        w = window(d, "08 Palette de recherche · vide · 1200", x, y0 + 900, 1200, 800, mode, search_state="pressed")
        scrim(d, w, 1200, 800)
        palette(d, w, 1200)
        w = window(d, "08 Palette de recherche · saisie · 1200", x, y0 + 1800, 1200, 800, mode, search_state="pressed")
        scrim(d, w, 1200, 800)
        palette(d, w, 1200, typed="Martin")
        w = window(d, "09 Raccourcis clavier · 1200", x, y0 + 2700, 1200, 800, mode)
        scrim(d, w, 1200, 800)
        help_sheet(d, w, 1200, 800)
    return y0 + 3600


@group
def sizes(d, y0):
    for i, mode in enumerate(("light", "dark")):
        x = i * 1700
        window(d, "03 Fenêtre étroite · 960 · repliée d’office", x, y0, 960, 640, mode, active=3)
        w = window(d, "03 Fenêtre étroite · 960 · superposition ouverte", x, y0 + 740, 960, 640, mode, active=3)
        d.frame(w, "voile (aria-hidden)", SB, 0, 960 - SB, 640, fill="translucide/voile")
        sidebar(d, w, 640, False, active=3, vibrancy=False, overlay=True)
        traffic_lights(d, w)
        ghost(d, cell(d, w, SBC + 24, (TB - CTRL) / 2), "Basculer (au-dessus de la superposition)", "panel-left",
              "pressed")
        window(d, "04 Fenêtre large · 1600", x, y0 + 1480, 1600, 1000, mode, active=1, timer_state="running",
               badge_n="3")
        window(d, "10 Transparence réduite · 1200", x, y0 + 2580, 1200, 800, mode, vibrancy=False)
        window(d, "10 Texte plus grand · 150 %", x, y0 + 3480, 1200, 800, mode, f=1.5, active=1,
               timer_state="running", badge_n="3")
        window(d, "10 Texte plus grand · 200 %", x, y0 + 4380, 1200, 800, mode, f=2.0, active=1,
               timer_state="running", badge_n="3", icon_search=True)
    return y0 + 5280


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
