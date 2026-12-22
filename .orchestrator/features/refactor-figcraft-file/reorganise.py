#!/usr/bin/env python3
"""One-off: put the pages of Harvey.figcraft in the order of spec.md, sections 3 and 4.

    reorganise.py <in.figcraft> <out.figcraft>

Only moves layers: parents, positions, child lists, the listed names and the listed Components texts change. Everything is
found by id: a missing id stops the script, and a page, frame or master the tables don't know is kept and reported.
The JSON is edited directly, because the engine re-lays out instances when it saves. `verify.py` checks the result.
"""

import copy
import json
import math
import os
import re
import sys
import textwrap
import zipfile

# --- Tables ----------------------------------------------------------------------------------------------------------

# (group, [(key, page id or None for a new page, name, what it holds)]). A group is a divider page named "--- <group>".
PAGES = [
    (None, [("README", None, "Read me", "")]),
    ("Foundations", [
        ("BRAND", 2, "Brand guide", "Voice, colour, type, icons, tokens"),
        ("APP_ICON", 847, "App icon", "The icon and how it was chosen"),
        ("COMPONENTS", 29059, "Components", "Every shared master, by kind"),
        ("UI_KIT", 28742, "UI kit", "Table, modal, toasts, dialog, forms, badge, empty state"),
    ]),
    ("Main window", [
        ("APP_SHELL", 1021, "App shell", "Window, sidebar, toolbar, search, shortcuts"),
        ("DASHBOARD", 29467, "Dashboard", "Cards, widgets, page states, onboarding reminder"),
        ("LINKS", 107839, "Links", "External links and the error toast"),
    ]),
    ("Editor", [
        ("EDITOR_WRITING", 12882, "Editor · Writing", "Compact and document, slash menu, toolbar, links"),
        ("MENTIONS", 46137, "Editor · Mentions and dates", "« @ » menu, date picker, chips"),
        ("AUTOSAVE", 44806, "Editor · Autosave", "Save status and conflict notices"),
        ("FOCUS", 60157, "Editor · Focus mode", "Focus bar, notice, fallback"),
    ]),
    ("Settings window", [
        ("WINDOW", 15510, "Settings · Window", "Sizes, sidebar, rows, maintenance"),
        ("GENERAL", 46684, "Settings · General", "Firm details"),
        ("CHOICE", 61941, "Settings · Choice lists", "Rows, rename, reorder, add, delete"),
        ("STARTUP", 106203, "Settings · Startup", "Login item and menu bar"),
        ("ABOUT", None, "Settings · About", "Version, storage, disk encryption"),
    ]),
    ("Onboarding", [("ONBOARDING", 97356, "Onboarding", "First run, firm profile, new steps")]),
    ("Drafts and archive", [
        ("LOWFI_EDITOR", 3794, "Low-fi · Editor", "Wireframes"),
        ("LOWFI_MENTIONS", 34763, "Low-fi · Mentions and dates", "Wireframes"),
        ("ARCHIVE", None, "Archive", "Superseded frames"),
    ]),
]

# Page key -> [(section, [(light frame, dark frame)])], top to bottom.
SECTIONS = {
    "UI_KIT": [
        ("Data table", [
            (19658, 19865),  # 01 · Data table · default · sorted asc · hover + focused row
            (20072, 20151),  # 02 · Data table · quick search « del » · sorted desc by Créé le
            (20230, 20470),  # 03 · Data table · filter popover (all four kinds) + chips
            (20710, 20932),  # 03b · Data table · filter popover scrolled to its end (date range, qui
            (21154, 21362),  # 04 · Data table · multi-select + bulk bar
            (21570, 21778),  # 05 · Data table · archived shown
            (21986, 22150),  # 06 · Data table · loading skeleton
            (22314, 22329),  # 07 · Data table · no data at all (EmptyState, clients illustration)
            (22344, 22397),  # 08 · Data table · nothing matches the search
            (22450, 22502),  # 09 · Data table · everything archived, switch off
            (22554, 22606),  # 10 · Data table · load error (role=alert)
            (22658, 22917),  # 11 · Data table · long list scrolled (header shadow) + truncated cells
        ]),
        ("Quick-create modal", [
            (23176, 23416),  # 12 · Quick-create modal · empty (focus on Nom)
            (23656, 23897),  # 13 · Quick-create modal · filled, focus in Note (hint ⌘↩)
            (24138, 24389),  # 14 · Quick-create modal · validation errors after submit
            (24640, 24883),  # 15 · Quick-create modal · submitting (locked, Création…)
            (25126, 25371),  # 16 · Quick-create modal · server error banner, focus on Créer
            (25616, 25869),  # 17 · Quick-create modal · dirty form closed: « Abandonner la saisie ?
        ]),
        ("Toasts", [
            (26122, 26231),  # 20 · Toasts · types, undo countdown, focus, reduced motion
            (26340, 26554),  # 21 · Toasts · three stacked, newest (undo) on top
        ]),
        ("Confirm dialog", [
            (26768, 26954),  # 30 · Confirm dialog · default (focus on Annuler)
            (27140, 27227),  # 31 · Confirm dialog · busy, error, typed (empty, matched), neutral
        ]),
        ("Form kit", [
            (27314, 27650),  # 40 · Form kit · every field type × state
            (27986, 28173),  # 41 · Form kit · counter, rich text, toggle, radios, select and ref pop
        ]),
        ("Status badge", [
            (28360, 28551),  # 50 · Status badge · 10 colours × table/detail × active/inactive
        ]),
        ("Empty state", [
            (28766, 28919),  # 60 · EmptyState · nine illustrations, Bientôt disponible, Aucun résult
        ]),
    ],
    "APP_SHELL": [
        ("Window", [
            (1022, 1162),  # 01 Window · expanded · 1200
            (1096, 1236),  # 02 Window · collapsed + tooltip · 1200
            (2648, 3151),  # 03 Narrow window · 960 · collapsed by width
            (2710, 3213),  # 03 Narrow window · 960 · overlay open
            (2824, 3327),  # 04 Wide window · 1600
        ]),
        ("Sidebar and toolbar", [
            (1302, 1393),  # 05 Sidebar · link states
            (1486, 1644),  # 06 Toolbar · states
        ]),
        ("Page not found", [
            (1804, 2225),  # 07 Page not found · 1200
        ]),
        ("Search and shortcuts", [
            (1879, 2300),  # 08 Search palette · empty · 1200
            (1964, 2385),  # 08 Search palette · typed · 1200
            (2049, 2470),  # 09 Keyboard shortcuts · 1200
        ]),
        ("Accessibility", [
            (2910, 3413),  # 10 Reduced transparency · 1200
            (2984, 3487),  # 10 Larger text · 150 %
            (3068, 3571),  # 10 Larger text · 200 %
        ]),
    ],
    "DASHBOARD": [
        ("Full set", [
            (35223, 41228),  # Dashboard / Full set / wide 1600
            (35539, 41612),  # Dashboard / Full set / regular 1200
            (35855, 41980),  # Dashboard / Full set / regular 960 (sidebar collapsed)
            (35917, 42337),  # Dashboard / Full set / narrow 150% (1100 window, sidebar expanded; dra
        ]),
        ("Milestone M1", [
            (36233, 43092),  # Dashboard / M1 / welcome alone
            (36549, 43170),  # Dashboard / M1 / welcome + prospects + backup
            (36865, 43300),  # Dashboard / M1 / welcome + prospects (empty) + backup
            (37181, 43396),  # Dashboard / M1 / welcome + prospects + backup / 1600
            (37497, 43526),  # Dashboard / M1 / narrow 150% (1100 × 700 window; drawn at ÷1.5, export
        ]),
        ("Page states", [
            (37813, 43656),  # Dashboard / Page / first load
            (38129, 43822),  # Dashboard / Page / error
        ]),
        ("Cards", [
            (40035, 42712),  # Dashboard / Card / states / span 1
            (40253, 42930),  # Dashboard / Card / states / span 2
        ]),
        ("Widgets", [
            (41148, 43901),  # Dashboard / Tokens
            (40415, 43981),  # Dashboard / KPI band / states
            (40615, 44181),  # Dashboard / Time strip / states
            (40758, 44324),  # Dashboard / Status chips / states
            (40853, 44419),  # Dashboard / Prospects donut
        ]),
        ("Onboarding reminder", [
            (102979, 103071),  # 07a · Reminder · one entry (M1)
            (103163, 103263),  # 07b · Reminder · three entries (6-step fixture)
            (103363, 103455),  # 07c · Reminder · stacked under the welcome banner
            (103547, 103700),  # 07d · Reminder · narrow wrap · 1100 × 700 at 150 % (drawn ÷1.5, export
        ]),
    ],
    "LINKS": [
        ("External link", [
            (107840, 107963),  # 01 · ExternalLink · states
            (107904, 108027),  # 02 · ExternalLink · in context
        ]),
        ("Error toast", [
            (107928, 108051),  # 03 · Error toast · refused, malformed, not opened
        ]),
    ],
    "EDITOR_WRITING": [
        ("Compact and document", [
            (11024, 11084),  # editor-compact
            (11144, 11309),  # editor-document
        ]),
        ("Slash menu", [
            (11474, 11665),  # slash-menu
        ]),
        ("Toolbar and link", [
            (11856, 12084),  # toolbar
            (12312, 12370),  # link-popover
        ]),
        ("Side menu", [
            (12428, 12612),  # side-menu
        ]),
        ("Paste notice", [
            (12796, 12839),  # paste-notice
        ]),
    ],
    "MENTIONS": [
        ("Mention menu", [
            (46138, 58930),  # Mention menu · results
            (57888, 59277),  # Mention menu · states
        ]),
        ("Date picker", [
            (58279, 59501),  # Date picker
        ]),
        ("Chips", [
            (58640, 59859),  # Chips
            (58829, 60040),  # Document sample
        ]),
    ],
    "AUTOSAVE": [
        ("Save status", [
            (44807, 44914),  # status-compact
            (45015, 45084),  # status-document
        ]),
        ("Conflict notices", [
            (45149, 45318),  # notice-rebased
            (45397, 45592),  # notice-reloaded
            (45760, 45930),  # notice-deleted
        ]),
    ],
    "FOCUS": [
        ("Entry button", [
            (60158, 60255),  # entry-button
        ]),
        ("Focus bar", [
            (60352, 60383),  # focus-bar-visible
            (60414, 60447),  # focus-bar-hidden
            (60480, 60518),  # focus-bar-hover
        ]),
        ("Notice and fallback", [
            (60556, 60607),  # focus-notice
            (60658, 60694),  # focus-fallback
        ]),
        ("Larger text and motion", [
            (60730, 60754),  # focus-large-text
            (60778, 60860),  # focus-motion
        ]),
    ],
    "WINDOW": [
        ("Sizes", [
            (12948, 13008),  # 01 · First open · Général · 760 × 540
            (13068, 13152),  # 02a · Minimum · 640 × 460 · rows wrap, stacked row
            (13236, 13320),  # 02b · Wide · 1100 × 700 · column stops at 600
        ]),
        ("Sidebar and rows", [
            (13404, 13450),  # 03 · Sidebar item states
            (13496, 13580),  # 04a · Generic section · rows · 760 × 540
            (13664, 13764),  # 04b · Long section · scrolled · header hairline
            (13864, 13939),  # 05 · Setting row states
            (14498, 14557),  # 07 · Reopened · Numérotation · placeholder
        ]),
        ("Maintenance", [
            (14014, 14103),  # 06a · Maintenance on · rows disabled
            (14192, 14281),  # 06b · Maintenance off · success banner (4 s)
            (14370, 14434),  # 06c · Maintenance on · placeholder section
        ]),
        ("Loading", [
            (14792, 14864),  # 09a · Loading · row skeletons
        ]),
        ("Larger text", [
            (15234, 15303),  # 10a · Larger text · 150 %
            (15372, 15441),  # 10b · Larger text · 200 %
        ]),
    ],
    "GENERAL": [
        ("Filled and empty", [
            (46991, 56766),  # 01 · Empty (fresh install) · 760 wide, whole section (window scrolls)
            (46685, 52301),  # 02 · Filled · focus (Nom) + hover (Adresse) · 760 wide, whole section
        ]),
        ("Errors and conflict", [
            (47297, 56384),  # 03a · Errors sheet (design sheet, not a reachable state) · A: invalid
            (47603, 56078),  # 03b · Realistic · SIREN changed → SIRET mismatch, SIREN held · 760 wid
            (47906, 55772),  # 03c · Realistic (B2) · SIRET fixed → TVA mismatch, SIREN + SIRET held
            (49122, 54548),  # 05 · Conflict (stale) · fresh values elsewhere, user value kept + noti
        ]),
        ("Saving", [
            (48206, 55466),  # 04a · Saving (> 400 ms) · Nom du cabinet · 760 wide, whole section (wi
            (48510, 55160),  # 04b · Saved · single field (2 s, then 150 ms fade) · 760 wide, whole s
            (48816, 54854),  # 04c · Saved · grouped save, one « Enregistré » per field sent · 760 wi
        ]),
        ("Long content", [
            (49428, 54242),  # 06a · Long content · 120-char name (auto-grow, 2 lines), 60-char addre
            (49734, 53936),  # 06b · Long content at the 640 × 460 minimum · scrolled to Identifiants
        ]),
        ("Loading and maintenance", [
            (50040, 53625),  # 07 · Maintenance on · controls disabled, typed value held · 760 wide,
            (50343, 53533),  # 08a · Loading · intro + real group titles, 2 / 4 / 3 field skeletons (
            (50408, 53219),  # 08b · Read error (Storage) · #42 error block with Réessayer · 760 × 54
        ]),
        ("Larger text", [
            (50714, 52913),  # 09a · Larger text · 150 % · whole section · postal code and city stack
            (50971, 52607),  # 09b · Larger text · 200 % · whole section
        ]),
    ],
    "CHOICE": [
        ("Lists and window sizes", [
            (61942, 79739),  # 00a · Default · Statuts de prospect · 760 × 540
            (62290, 80087),  # 00b · List chooser open · grouped select · 760 × 540
            (62671, 80468),  # 00c · Minimum window 640 × 460 · compact layout (table < 29rem)
            (62959, 80756),  # 00d · Wide window 1 100 × 700 · column stops at 600, centred
            (63307, 81104),  # 20 · Statuts de facture · badges, computed hints (Contestée, Irrécouvr
            (63700, 81497),  # 21 · Domaines d’activité · editable code (mono) · whole section
            (64543, 82340),  # 22 · Moyens de paiement · read-only code · whole section
            (64965, 82762),  # 23 · Activités · no badge, no code; in-use values show « Valeur utilis
        ]),
        ("Rows", [
            (65521, 83318),  # 01 · Row · default value ★ · delete disabled, reason as tooltip (focus
            (65839, 83636),  # 02 · Row · « Équivaut à » (lock badge) · delete disabled with its reas
            (66189, 83986),  # 03 · Row · computed status hint (second line, info 12) + badge tooltip
            (66584, 84381),  # 04 · Row · deactivated (texte-secondaire, « Désactivée », ★ disabled)
            (66902, 84699),  # 05 · Row · in use: info « Valeur utilisée » replaces the trash, popove
            (67222, 85020),  # 06 · Row · last active value of its équivalence · switch disabled, rea
            (71308, 89111),  # 11 · Row controls · rest / hover / focus-visible / disabled, and row h
        ]),
        ("Rename and colour", [
            (67572, 85370),  # 07a · Inline rename · field open, text selected (↩ saves, Échap cancel
            (67920, 85718),  # 07b · Inline rename · saving (field read-only, aria-busy, no spinner)
            (68268, 86066),  # 07c · Inline rename · saved: « Enregistré » 2 s on the second line
            (68616, 86414),  # 08 · Colour popover · current Ardoise (check + ring), focus moved to P
        ]),
        ("Errors", [
            (68988, 86791),  # 09a · Error · empty label in an open rename (ref.label_required, sent
            (69342, 87145),  # 09b · Error · duplicate label on add (conflict.ref.label_taken)
            (69709, 87512),  # 09c · Error · invalid code (server answer layout; typing cannot produc
            (70153, 87956),  # 09d · Error · duplicate code (conflict.ref.code_taken)
        ]),
        ("Reorder", [
            (70597, 88400),  # 10a · Reorder with the mouse · lifted row, drop indicator, empty slot
            (70950, 88753),  # 10b · Reorder with the keyboard · Rendez-vous fixé picked up and moved
            (72293, 90096),  # 13a · List notice · reorder mismatch (list rolled back and reloaded)
        ]),
        ("Add", [
            (73215, 91018),  # 14a · Add a value · status list · « Équivaut à » select open (preselec
            (73591, 91394),  # 14b · Add a value · Domaines d’activité · code field (uppercased as ty
            (74456, 92259),  # 14c · Add a value · compact (640) · stacked add row
        ]),
        ("Delete", [
            (72650, 90453),  # 13b · List notice · value deleted in another window
            (74765, 92568),  # 15a · Delete · confirmation (alertdialog, focus on Annuler)
            (75331, 93135),  # 15b · Delete · busy (spinner, inert, Échap ignored)
            (75898, 93703),  # 15c · Delete · the value became used meanwhile: « Désactiver à la plac
            (76472, 94278),  # 15d · Compact ⋯ menu · « Supprimer… » disabled with its reason as a se
        ]),
        ("Loading and maintenance", [
            (76768, 94575),  # 16a · Loading · chooser and header at once, 6 skeleton rows, no « Ajou
            (76938, 94745),  # 16b · Read error (Storage) · #42 error block in the card's place, choo
            (77009, 94816),  # 16c · Maintenance · #42 banner, every control aria-disabled, reason on
        ]),
        ("Long content and larger text", [
            (71705, 89508),  # 12a · Larger text 150 % · 760 × 540 window drawn at logical px (÷1.5)
            (71993, 89796),  # 12b · Larger text 200 % · 760 × 540 window drawn at logical px (÷2)
            (77364, 95171),  # 17a · Long content · 100-character label clamped to 2 lines, full text
            (77682, 95489),  # 17b · Long content · 100-character label at 640 (compact: clamp lifted
            (77946, 95753),  # 17c · Long list · Rôles des parties (19 values) · whole section (the w
            (78782, 96589),  # 17d · Long list · 640 × 460 scrolled to the end: « Ajouter une valeur
        ]),
    ],
    "STARTUP": [
        ("On, off and approval", [
            (106204, 107052),  # 01 · Enabled · 760 × 540
            (106257, 107113),  # 02 · Disabled · 760 × 540
            (106310, 107174),  # 03 · Requires approval · notice + button · 760 × 540
        ]),
        ("Errors and unavailable", [
            (106363, 107246),  # 04a · Error · change failed (login_item_failed) · 760 × 540
            (106416, 107314),  # 04b · Error · status not_found · 760 × 540
            (106469, 107382),  # 05 · Unavailable · switch aria-disabled, neutral text · 760 × 540
            (106681, 107635),  # 08 · Read error (Storage) · #42 error block · 760 × 540
        ]),
        ("Saving and loading", [
            (106522, 107445),  # 06a · Busy (> 300 ms) · turning on, switch locked · 760 × 540
            (106575, 107510),  # 06b · Saved · « Enregistré » 2 s, then 150 ms fade · 760 × 540
            (106628, 107575),  # 07 · Loading · intro + one skeleton row · 760 × 540
        ]),
        ("Minimum window", [
            (106734, 107696),  # 09 · Minimum 640 × 460 · requires approval
        ]),
        ("Menu bar", [
            (106964, 106976),  # 10 · Menu bar · template icon among other status items
            (106988, 107009),  # 11 · Menu bar · native menu open
        ]),
    ],
    "ABOUT": [
        ("About", [
            (14616, 14704),  # 08 · À propos · full (tall window)
        ]),
        ("Loading and error", [
            (14936, 15024),  # 09b · Loading · À propos
            (15112, 15173),  # 09c · Error · read failed (Storage) · À propos
        ]),
        ("Disk encryption", [
            (103853, 103966),  # 08a · À propos · « Chiffrement du disque » · FileVault active
            (104079, 104192),  # 08b · À propos · « Chiffrement du disque » · FileVault inactive
            (104305, 104418),  # 08c · À propos · « Chiffrement du disque » · FileVault unknown
        ]),
    ],
    "ONBOARDING": [
        ("Container and progress", [
            (97357, 97655),  # 01 · Container anatomy · firm-profile step, 960 × 720 window, error sl
            (97953, 98050),  # 02 · Progress strip · states
            (98147, 98178),  # 02b · Progress strip · 200 % text · 640 content width (drawn ÷2, expor
        ]),
        ("Welcome", [
            (98209, 98262),  # 03a · Welcome · FileVault active
            (98315, 98368),  # 03b · Welcome · FileVault inactive
            (98421, 98474),  # 03c · Welcome · FileVault unknown
        ]),
        ("Firm profile", [
            (98527, 98817),  # 04a · Firm profile · empty · 960 window, whole step
            (99107, 99399),  # 04b · Firm profile · filled · form dirty, « Passer cette étape » hover
            (99691, 99981),  # 04c · Firm profile · errors sheet after « Continuer » (SIREN invalid +
            (100271, 100571),  # 04d · Firm profile · failed save (Storage), values kept, focus stays o
            (100871, 101169),  # 04e · Firm profile · conflict (stale), typed values kept, untouched fi
            (101467, 101759),  # 04f · Firm profile · saving > 400 ms · « Enregistrement… », actions ar
        ]),
        ("Done", [
            (102051, 102087),  # 05a · Done · nothing skipped
            (102123, 102168),  # 05b · Done · one skipped
            (102213, 102286),  # 05c · Done · several skipped
            (102359, 102439),  # 05d · Done · several skipped filevault inactive
        ]),
        ("New steps", [
            (102519, 102617),  # 06a · New-steps prompt · 1 step · over the dashboard 1200 × 800
            (102715, 102820),  # 06b · New-steps prompt · 2 steps · over the dashboard 1200 × 800
            (102925, 102952),  # 06c · Container with only the new step · « Étape 1 sur 1 », « Terminer
        ]),
        ("Larger text", [
            (104531, 104582),  # 09a-150 · Larger text 150 % · welcome · 640 × 720 content (drawn ÷1.5,
            (104633, 104921),  # 09b-150 · Larger text 150 % · profile · 640 × 720 content (drawn ÷1.5,
            (105209, 105280),  # 09c-150 · Larger text 150 % · done · 640 × 720 content (drawn ÷1.5, ex
            (105351, 105402),  # 09a-200 · Larger text 200 % · welcome · 640 × 720 content (drawn ÷2, e
            (105453, 105741),  # 09b-200 · Larger text 200 % · profile · 640 × 720 content (drawn ÷2, e
            (106029, 106100),  # 09c-200 · Larger text 200 % · done · 640 × 720 content (drawn ÷2, expo
        ]),
    ],
    "ARCHIVE": [
        ("Firm profile step (#43) · replaced by Onboarding 04a–04c (#46)", [
            (51757, 57616),  # 10a · Onboarding · « Profil du cabinet » · empty · 760 main window, wh
            (51485, 57072),  # 10b · Onboarding · « Profil du cabinet » · filled · 760 main window, w
            (52029, 57344),  # 10c · Onboarding · errors after « Continuer » (SIREN invalid + TVA mis
        ]),
    ],
}

# Frames renamed in English (their drawn text does not change).
FRAME_NAMES = {
    6: "01 · Essence & voice",
    56: "02 · Colour",
    287: "03 · Typography",
    349: "04 · Iconography & empty states",
    422: "05 · Components",
    796: "06 · Design tokens",
    892: "07 · App icon",
    930: "08 · Decision path",
}

ICONS = 29060
CONTROLS = 29097
MENUS = 45991
TABLES = 29464
SETTINGS = 29197
CHOICE_LISTS = 60957
EDITOR = 44723
ONBOARDING = 97291
APP_ICON = 1019
# Sections named after an issue whose masters and note all go elsewhere: section -> its title. Both layers are removed,
# the only ones this script removes, and only once the section holds nothing else.
EMPTIED_SECTIONS = {46562: 46563, 107768: 107769}  # Forms · Général (#43), Links (#48)

# Sections of the Components page, top to bottom: (section id, name, name prefixes).
MASTER_SECTIONS = [
    (ICONS, "Icons · Lucide", ["Icon /"]),
    (APP_ICON, "App icon", ["Icône Harvey /"]),
    (CONTROLS, "Controls and forms",
     ["Control /", "Button /", "Checkbox", "Radio", "Icon button", "Keycap", "Form /", "Link /"]),
    (MENUS, "Menus, tooltips, toasts and pickers", ["Menu /", "Tooltip", "Toast /", "Date picker /"]),
    (TABLES, "Tables, badges and illustrations", ["Table row", "Status badge", "Illustration /"]),
    (SETTINGS, "Window and settings", ["Window /", "Settings /"]),
    (CHOICE_LISTS, "Choice lists", ["Ref /"]),
    (EDITOR, "Editor", ["Editor /", "Chip /"]),
    (ONBOARDING, "Onboarding", ["Onboarding /"]),
]

# Section id -> rows of blocks. A block is (caption id or None for a new caption, [masters under that caption]).
# The Icons section is not listed: its grid stays as it is.
MASTER_ROWS = {
    APP_ICON: [[(None, [863]), (None, [879]), (None, [887])]],
    CONTROLS: [
        [(None, [29100]), (None, [19405]), (None, [19418]), (None, [19441]), (None, [19444]), (60139, [60156])],
        [(None, [29165])],
        [(None, [29123])],
        [(61190, [61211])],
        [(None, [29153])],
        [(None, [46567]), (None, [46604]), (None, [51456]), (None, [46590]), (None, [46595])],
        [(107771, [107815])],
    ],
    MENUS: [
        [(61212, [61225, 61242]), (None, [46080]), (None, [46114]), (None, [46062]), (None, [46064]), (None, [46068])],
        [(None, [46123]), (None, [46060]), (61243, [61244])],
        [(107837, [107838])],
    ],
    TABLES: [
        [(None, [19446]), (None, [19537])],
        [(28761, [28743, 28745, 28747, 28749, 28751, 28753, 28755, 28757, 28759])],
    ],
    SETTINGS: [
        [(None, [29454]), (None, [29200]), (None, [46591]), (None, [29204])],
        [(None, [29208])],
        [(None, [29255])],
        [(None, [29380]), (None, [29428])],
        [(None, [29439]), (None, [46655])],
    ],
    CHOICE_LISTS: [
        [(60960, [60996]), (60997, [61009]), (61010, [61029]), (61030, [61031]), (61035, [61049])],
        [(61050, [61093]), (61094, [61167]), (61168, [61189])],
        [(61246, [61247]), (61250, [61251]), (61256, [61277])],
        [(61278, [61279])],
        [(61294, [61672, 61704])],
        [(61705, [61841])],
        [(61842, [61843, 61867, 61902])],
        [(61903, [61940])],
    ],
    EDITOR: [[(None, [44754]), (None, [44805])], [(None, [45997]), (None, [46039])]],
    ONBOARDING: [
        [(97294, [97305]), (97306, [97325]), (97326, [97341]), (97342, [97343]), (97351, [97352])],
    ],
}

# Section id -> title layer, note layers. None: the script writes one.
HEADERS = {
    APP_ICON: (None, []),
    CONTROLS: (29098, [29099, 46564, 107770]),
    MENUS: (45992, [46136]),
    TABLES: (29465, [29466]),
    SETTINGS: (29198, [29199]),
    CHOICE_LISTS: (60958, [60959]),
    EDITOR: (44724, [44725]),
    ONBOARDING: (97292, [97293]),
}
APP_ICON_NOTE = "The app icon masters, 1024 × 1024, with one layer per Icon Composer layer, and the menu bar glyph at 18 × 18."

# Notes that name a page or section by its old name: text id -> [(old, new)].
NOTE_EDITS = {
    29466: [("«\u00a0Controls\u00a0»", "«\u00a0Controls and forms\u00a0»")],
    44725: [("« Autosave (#52) · hi-fi »", "« Editor · Autosave »"),
            ("Save status (one", "Autosave (#52): save status (one"),
            ("instances only.", "instances only. The inline chips are from #51.")],
    46136: [("the date picker and the inline chips of #51", "the date picker and the inline chips (section « Editor ») of #51"),
            ("« Mentions (#51) · hi-fi »", "« Editor · Mentions and dates »")],
    60959: [("« Settings · Listes de choix »", "« Settings · Choice lists »")],
    46564: [("Stacked form fields", "Forms (#43): stacked form fields")],
    107770: [("Masters of the page « Links ».", "Links (#48), page « Links ».")],
}

RULES = [
    "A page is a product area, never an issue. No issue number in a page name.",
    "A new screen goes in the group of its window. Main window pages follow the sidebar: Dashboard, Clients, Prospects, "
    "Matters, People, Companies, Time, Billing, Calendar, then Claude approvals. A new settings section is "
    "« Settings · <Section> », in the order of FR\u2011141.",
    "A frame goes on the page of the surface it shows. A modal or overlay goes with the flow that opens it.",
    "Group frames in sections. Light left, dark right. Name them «\u00a0NN · State · size · light\u00a0» or «\u00a0dark\u00a0».",
    "Every shared master is on Components, in the section of its name prefix. Add a new prefix to the table first.",
    "Low-fi work goes on a « Low-fi · <Area> » page. A superseded frame moves to Archive.",
    "Page, section and layer names are in English. UI copy is in French.",
    "Re-read the file just before saving, save at once, then run the check.",
]

PAD, TITLE_Y, CONTENT_Y = 100.0, 72.0, 200.0  # inside a section of a screen page
GAP, SECTION_GAP = 100.0, 200.0
MASTER_X, MASTER_WIDTH, BLOCK_GAP, ROW_GAP, CAPTION_GAP = 40.0, 2700.0, 48.0, 64.0, 12.0
MASTER_TYPES = ("component", "componentSet")


def die(message):
    sys.exit(f"reorganise: {message}")


def strip_theme(name):
    """('01 · Empty', 'light') for '01 · Empty · light'; (name, None) without a theme."""
    match = re.search(r"[ \-/·]+(light|dark)$", name, re.I)
    return (name[: match.start()], match[1].lower()) if match else (name, None)


def text_width(characters, size):
    return float(math.ceil(len(characters) * size * 0.68))


def section_of_prefix(name):
    for section, _, prefixes in MASTER_SECTIONS:
        for prefix in prefixes:
            if name == prefix or name.startswith(prefix if prefix.endswith("/") else prefix + " /"):
                return section
    return None


class Document:
    def __init__(self, data):
        self.data = data
        self.nodes = data["nodes"]
        self.report = []
        self.moved_page = 0

    def __getitem__(self, layer):
        node = self.nodes.get(str(layer))
        if node is None:
            die(f"layer {layer} is not in the file")
        return node

    def children(self, layer):
        return self[layer].get("children", [])

    def page_of(self, layer):
        node = self[layer]
        while node["type"] != "page":
            node = self[node["parent"]]
        return node["id"]

    def position(self, layer):
        return tuple(self[layer].get("transform", [1, 0, 0, 1, 0.0, 0.0])[4:])

    def place(self, layer, x, y):
        node = self[layer]
        if x == 0 and y == 0 and node.get("transform", [1, 0, 0, 1])[:4] == [1, 0, 0, 1]:
            node.pop("transform", None)
        else:
            node["transform"] = node.get("transform", [1.0, 0.0, 0.0, 1.0, 0.0, 0.0])[:4] + [float(x), float(y)]

    def move(self, layer, parent):
        """Append a layer to a parent."""
        old = self[layer].get("parent")
        if old is not None:
            self[old]["children"].remove(layer)
        self[layer]["parent"] = parent
        self[parent].setdefault("children", []).append(layer)

    def add(self, fields, parent=None):
        layer = self.data["next_id"]
        self.data["next_id"] += 1
        self.nodes[str(layer)] = {"id": layer, **fields}
        if parent is not None:
            self.move(layer, parent)
        return layer

    def add_page(self, name):
        page = {k: copy.deepcopy(v) for k, v in self[29059].items() if k not in ("id", "children")}
        return self.add({**page, "name": name, "flows": [], "guides": []})

    def add_section(self, page, name):
        fields = {k: copy.deepcopy(v) for k, v in self[CONTROLS].items() if k not in ("id", "children", "parent", "transform")}
        fields["name"] = name
        # Three editor pages have the background of our sections: use the background of the other pages there.
        if abs(self[page]["background"]["r"] - fields["fills"][0]["color"]["r"]) < 0.02:
            fields["fills"][0]["color"] = copy.deepcopy(self[29059]["background"])
        return self.add(fields, page)

    def add_text(self, parent, name, characters, style, x, y, width, colour=6, height=None):
        """`style` is a text style id, or (size, line height) in Inter Semi Bold."""
        ref = None
        if isinstance(style, str):
            ref = style
            source = next((s for s in self.data["styles"] if s["id"] == style), None) or die(f"no text style {style}")
            font = {**copy.deepcopy(source["style"]), "style_id": style}
        else:
            font = copy.deepcopy(self[29098]["style"])
            font["font_size"], font["line_height"]["value"] = map(float, style)
        if height is None:
            per_line = int(width / (font["font_size"] * 0.5))
            height = len(textwrap.wrap(characters, per_line)) * font["line_height"]["value"]
        variable = next(v for v in self.data["variables"]["variables"] if v["id"] == f"VariableID:{colour}")
        light = next(iter(variable["values"].values()))["value"]
        layer = self.add({
            "name": name, "type": "text", "characters": characters, "style": font, "auto_resize": "height",
            "blend": "normal", "width": float(width), "height": float(height),
            "fills": [{"type": "solid", "color": copy.deepcopy(light), "opacity": 1.0, "visible": True, "blend": "normal"}],
            "child_layout": {**copy.deepcopy(self[29099]["child_layout"])},
            "bound": {"fill": f"VariableID:{colour}"},
            **({"styles": {"fill": None, "stroke": None, "effect": None, "grid": None, "text": ref}} if ref else {}),
        }, parent)
        self.place(layer, x, y)
        return layer

    def set_text(self, layer, characters):
        """Change a title or note: one line for a title, a wrapped estimate for a note."""
        node = self[layer]
        size, line = node["style"]["font_size"], node["style"]["line_height"]["value"]
        node["characters"] = characters
        if node.get("auto_resize") != "height":
            node["auto_resize"] = "height"
            node["child_layout"]["sizing_h"] = "fixed"
            node["width"] = text_width(characters, size)
            node["height"] = line
        else:
            node["height"] = len(textwrap.wrap(characters, int(node["width"] / (size * 0.5)))) * line


# --- Pages -----------------------------------------------------------------------------------------------------------


def arrange_pages(doc):
    known = [page for _, pages in PAGES for _, page, _, _ in pages if page]
    for page in known:
        if doc[page]["type"] != "page":
            die(f"layer {page} is not a page")
    if any(doc[p]["name"] == "Read me" for p in doc.data["pages"]):
        die("the file has a Read me page already: it was reorganised before")

    order, ids = [], {}
    for group, pages in PAGES:
        if group:
            order.append(doc.add_page(f"--- {group}"))
        for key, page, name, _ in pages:
            page = page or doc.add_page(name)
            doc[page]["name"] = name
            ids[key] = page
            order.append(page)
    for page in doc.data["pages"]:
        if page not in known:
            doc.report.append(f"unknown page {page} « {doc[page]['name']} » is kept, at the end")
            order.append(page)
    doc.data["pages"] = order
    doc.data["current_page"] = ids["README"]
    return ids


# --- Screen pages ----------------------------------------------------------------------------------------------------


def arrange_screens(doc, ids):
    sections = {key: list(SECTIONS[key]) for key in SECTIONS}
    listed = {frame for page in sections.values() for _, rows in page for row in rows for frame in row}
    before = {frame: doc.page_of(frame) for frame in sorted(listed)}

    # A frame the tables don't know stays on its page, in a last section, beside its twin.
    for key, page_sections in sections.items():
        twins = {}
        for layer in doc.children(ids[key]):
            node = doc[layer]
            if layer in listed or node["type"] == "section":
                continue
            base, theme = strip_theme(node["name"])
            twins.setdefault(base if theme else f"{base} {layer}", {}).setdefault(theme or "light", []).append(layer)
            doc.report.append(f"unknown layer {layer} « {node['name']} » is kept, in the last section of « {doc[ids[key]]['name']} »")
        rows = []
        for pair in twins.values():
            lights, darks = pair.get("light", []), pair.get("dark", [])
            for i in range(max(len(lights), len(darks))):
                rows.append((lights[i] if i < len(lights) else None, darks[i] if i < len(darks) else None))
        if rows:
            page_sections.append(("Not sorted yet", rows))

    for key, page_sections in sections.items():
        page = ids[key]
        existing = [c for c in doc.children(page) if doc[c]["type"] == "section"]
        lights = [doc[a]["width"] for _, rows in page_sections for a, _ in rows if a]
        darks = [doc[b]["width"] for _, rows in page_sections for _, b in rows if b]
        dark_x = PAD + (max(lights) + GAP if lights else 0)
        width = dark_x + max(darks) + PAD if darks else dark_x - GAP + PAD
        y = 0.0
        for name, rows in page_sections:
            section = doc.add_section(page, name)
            doc.add_text(section, "title", name, (48, 60), PAD, TITLE_Y, text_width(name, 48), height=60)
            inner = CONTENT_Y
            for light, dark in rows:
                height = 0.0
                for frame, x in ((light, PAD), (dark, dark_x)):
                    if frame:
                        doc.move(frame, section)
                        doc.place(frame, x, inner)
                        height = max(height, doc[frame]["height"])
                inner += height + GAP
            doc[section]["width"], doc[section]["height"] = width, inner - GAP + PAD
            doc.place(section, 0, y)
            y += doc[section]["height"] + SECTION_GAP
        for section in existing:
            doc.report.append(f"existing section {section} « {doc[section]['name']} » is kept, under the others")
            doc.place(section, 0, y)
            y += doc[section]["height"] + SECTION_GAP

    doc.moved_page = sum(doc.page_of(frame) != page for frame, page in before.items())


# --- Components ------------------------------------------------------------------------------------------------------


def find_caption(doc, master):
    """The text just above (or, for an icon, just under) a master the tables don't know."""
    x, y = doc.position(master)
    bottom = y + doc[master]["height"]
    for layer in doc.children(doc[master]["parent"]):
        if doc[layer]["type"] == "text" and doc[layer]["name"] == "caption":
            cx, cy = doc.position(layer)
            if abs(cx - x) < 4 and (0 < y - cy <= 40 or 0 <= cy - bottom <= 16):
                return layer
    return None


def arrange_components(doc, page):
    listed = {m for rows in MASTER_ROWS.values() for row in rows for _, masters in row for m in masters}
    for master in sorted(listed):
        if doc[master]["type"] not in MASTER_TYPES:
            die(f"layer {master} is not a master")

    # Masters the tables don't know: by prefix, at the end of the section.
    rows = {section: [list(row) for row in blocks] for section, blocks in MASTER_ROWS.items()}
    names = {section: name for section, name, _ in MASTER_SECTIONS}
    new_icons = []
    for layer, node in list(doc.nodes.items()):
        layer = int(layer)
        if node["type"] not in MASTER_TYPES or layer in listed or doc[node["parent"]]["type"] == "componentSet":
            continue
        section = section_of_prefix(node["name"])
        if doc[node["parent"]]["type"] not in ("page", "section"):
            doc.report.append(f"master {layer} « {node['name']} » is inside layer {node['parent']}: left there, move it by hand")
        elif section is None:
            doc.report.append(f"master {layer} « {node['name']} » has an unknown prefix: left where it is")
        elif section == ICONS:
            if node["parent"] != ICONS:
                doc.report.append(f"new icon master {layer} « {node['name']} » goes in Icons · Lucide")
                new_icons.append(layer)
        else:
            doc.report.append(f"new master {layer} « {node['name']} » goes in « {names[section]} »")
            rows[section].append([(find_caption(doc, layer), [layer])])

    if new_icons:
        bottom = max(doc.position(c)[1] + doc[c]["height"] for c in doc.children(ICONS))
        for i, icon in enumerate(new_icons):
            caption = find_caption(doc, icon)
            x, y = 40 + 160 * (i % 8), bottom + 32 + 72 * (i // 8)
            doc.move(icon, ICONS)
            doc.place(icon, x, y)
            if caption:
                doc.move(caption, ICONS)
                doc.place(caption, x, y + 24)
            doc[ICONS]["height"] = y + 24 + 16 + 40

    # Every block changes section before the leftovers of a section are looked at.
    for section, blocks in rows.items():
        title, notes = HEADERS[section]
        for layer in [title, *notes, *(c for row in blocks for c, _ in row), *(m for row in blocks for _, ms in row for m in ms)]:
            if layer:
                doc.move(layer, section)

    for section, name, _ in MASTER_SECTIONS:
        doc[section]["name"] = name
        if section != ICONS:
            layout_masters(doc, section, name, rows[section])

    # Looked at only now: a new master directly on the page has gone to its section.
    known = {section for section, _, _ in MASTER_SECTIONS}
    unknown = [c for c in doc.children(page) if c not in known and c not in EMPTIED_SECTIONS]
    y = 0.0
    for section in [s for s, _, _ in MASTER_SECTIONS] + unknown:
        if section in unknown:
            doc.report.append(f"unknown layer {section} « {doc[section]['name']} » on Components is kept, under the others")
        doc.move(section, page)
        doc.place(section, 0, y)
        y += doc[section]["height"] + SECTION_GAP

    for section, title in EMPTIED_SECTIONS.items():
        left = [c for c in doc.children(section) if c != title]
        if left:
            die(f"section {section} « {doc[section]['name']} » still holds layers this script does not know: {left}")
        doc[page]["children"].remove(section)
        del doc.nodes[str(section)], doc.nodes[str(title)]


def layout_masters(doc, section, name, rows):
    title, notes = HEADERS[section]
    placed = set()
    if title is None:
        title = doc.add_text(section, "title", name, (20, 24), 0, 0, text_width(name, 20), height=24)
        notes = [doc.add_text(section, "note", APP_ICON_NOTE, (13, 18), 0, 0, 920, colour=7)]
        doc[notes[0]]["style"]["font_style"] = "Regular"
    else:
        doc.set_text(title, name)
    for note in notes:
        for old, new in NOTE_EDITS.get(note, []):
            characters = doc[note]["characters"]
            if old in characters:
                doc.set_text(note, characters.replace(old, new))
            else:
                doc.report.append(f"note {note} no longer says « {old} »: not edited")
    y = 32.0
    for layer in [title, *notes]:
        doc.place(layer, MASTER_X, y)
        y += doc[layer]["height"] + 8
        placed.add(layer)
    y += 32

    right = MASTER_WIDTH - MASTER_X
    for row in rows:
        x, row_bottom = MASTER_X, y
        for caption, masters in row:
            if caption is None:
                label = doc[masters[0]]["name"]
                caption = doc.add_text(section, "caption", label, "S:6", 0, 0, text_width(label, 14), colour=7, height=14)
                doc[caption]["style"] = copy.deepcopy(doc[60960]["style"])  # as the captions that exist
            block = max(doc[caption]["width"], sum(doc[m]["width"] for m in masters) + BLOCK_GAP * (len(masters) - 1))
            if x > MASTER_X and x + block > MASTER_WIDTH - MASTER_X:
                x, y = MASTER_X, row_bottom + ROW_GAP
            doc.place(caption, x, y)
            top, mx = y + doc[caption]["height"] + CAPTION_GAP, x
            for master in masters:
                doc.place(master, mx, top)
                mx += doc[master]["width"] + BLOCK_GAP
                row_bottom = max(row_bottom, top + doc[master]["height"])
            placed.update([caption, *masters])
            right = max(right, x + block)
            x += block + BLOCK_GAP
        y = row_bottom + ROW_GAP

    for layer in doc.children(section):
        if layer not in placed:
            doc.report.append(f"unknown layer {layer} « {doc[layer]['name']} » is kept, at the bottom of « {name} »")
            doc.place(layer, MASTER_X, y)
            y += doc[layer]["height"] + ROW_GAP
    doc[section]["width"], doc[section]["height"] = right + MASTER_X, y - ROW_GAP + 48


# --- Read me ---------------------------------------------------------------------------------------------------------


def write_readme(doc, ids):
    frame = doc.add({
        "name": "Read me", "type": "frame", "width": 1440.0, "height": 0.0, "clip": True,
        "fills": copy.deepcopy(doc[1022]["fills"]), "corners": copy.deepcopy(doc[1022]["corners"]),
        "bound": {"cornerRadius": "VariableID:23", "fill": "VariableID:1"},
    }, ids["README"])

    def text(characters, style, x, y, width, colour=6, name="text"):
        layer = doc.add_text(frame, name, characters, style, x, y, width, colour)
        return y + doc[layer]["height"]

    y = text("Harvey · design file", "S:1", 80, 72, 1280, name="title")
    top = text("Find a screen by its place in the product. The full rules are in docs/design-file.md, in the repository.",
               "S:4", 80, y + 12, 1280, 7, "intro") + 56

    y = text("Pages", "S:2", 80, top, 560, name="heading") + 24
    for group, pages in PAGES:
        if not group:
            continue
        y = text(group, "S:5", 80, y, 560, 8, "group") + 8
        for _, _, name, what in pages:
            text(name, "S:4", 80, y, 232, name="page")
            y = text(what, "S:4", 328, y, 392, 7, "description") + 6
        y += 22
    left = y

    y = text("Rules", "S:2", 800, top, 560, name="heading") + 24
    for i, rule in enumerate(RULES, 1):
        text(f"{i}", "S:5", 800, y, 24, 8, "number")
        y = text(rule, "S:4", 832, y, 528, name="rule") + 16
    doc[frame]["height"] = max(left, y) + 56


# --- File ------------------------------------------------------------------------------------------------------------


def reorganise(data):
    if data.get("format") != "figcraft" or data.get("version") != 1:
        die("not a version 1 .figcraft document")
    doc = Document(data)
    if doc.data["comments"] or any(doc[p]["flows"] for p in doc.data["pages"]):
        doc.report.append("the file has comments or prototype flows: check that they followed their frames")
    ids = arrange_pages(doc)
    for frame, name in FRAME_NAMES.items():
        doc[frame]["name"] = name
    arrange_components(doc, ids["COMPONENTS"])
    arrange_screens(doc, ids)
    write_readme(doc, ids)
    return doc


def main():
    if len(sys.argv) != 3:
        die("usage: reorganise.py <in.figcraft> <out.figcraft>")
    source, target = sys.argv[1:]
    if os.path.exists(target) and os.path.samefile(source, target):
        die("write to a copy, not over the input")
    with zipfile.ZipFile(source) as archive:
        entries = [(info, archive.read(info)) for info in archive.infolist()]
    doc = reorganise(json.loads(dict((i.filename, b) for i, b in entries)["document.json"]))
    payload = json.dumps(doc.data, ensure_ascii=False, separators=(",", ":")).encode()
    with zipfile.ZipFile(target, "w") as archive:
        for info, body in entries:
            archive.writestr(info, payload if info.filename == "document.json" else body)
    for line in doc.report:
        print(f"note: {line}")
    print(f"{len(doc.nodes)} layers, {len(doc.data['pages'])} pages, {doc.moved_page} frames moved to another page")


if __name__ == "__main__":
    main()
