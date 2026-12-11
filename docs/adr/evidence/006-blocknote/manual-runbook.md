# ADR-006 : session manuelle BlockNote dans WKWebView (≈ 1 h)

À faire une fois, sur votre Mac, devant un vrai clavier. Les agents ne savent pas taper avec un IME, coller depuis
Word, ni glisser un fichier depuis le Finder : c'est ce que cette session ajoute aux vérifications automatiques de
l'ADR-006 ([`../../006-blocknote-wkwebview.md`](../../006-blocknote-wkwebview.md)).

Règles : **contenu fictif uniquement** (pas de nom, de dossier ou de texte réel dans les documents de test, les
captures ou les fichiers que vous renvoyez) ; aucune capture d'écran montrant autre chose que la fenêtre « Harvey
Spike ».

Durée prévue : préparation 10 min, vérifications automatiques 5 min, collages 15 min, saisie et IME 15 min, glisser-
déposer et raccourcis 10 min, latence 5 min.

## 0. Préparation (10 min)

### Applications à avoir sous la main

Word pour Mac, Pages, Safari, Chrome, Google Docs (dans Chrome ou Safari), Notes, TextEdit. Pour chacune, préparez un
**nouveau** document fictif **court** (une dizaine de lignes au plus) contenant : un titre, un paragraphe avec du **gras**, de l'*italique* et un lien
`https://exemple.fr`, une liste à puces imbriquée sur deux niveaux, une liste numérotée, un tableau de 2 × 3, **une seule petite
image** (une icône ou une capture de quelques centaines de pixels, libre de droits) et un lien `http://exemple.fr`.
N'ouvrez pas un document existant pour le modifier : partez d'un document vide. Dans Pages et Word, ajoutez aussi une
liste de cases à cocher si l'application le permet.

Pour TextEdit, créez le document en texte enrichi (Format › Convertir au format texte enrichi, `⇧⌘T`). Pour
« l'éditeur de texte brut », prenez TextEdit en texte brut (Format › Convertir au format Texte) ou n'importe quel
éditeur de code.

### Méthodes de saisie à activer

Réglages Système › Clavier › Méthodes de saisie › Modifier… › Ajouter :

1. **Français** (ou « Français – AZERTY » si c'est votre clavier habituel) ;
2. **Japonais** › **Kana** et **Romaji** ;
3. **Chinois, simplifié** › **Pinyin – simplifié**.

Cochez aussi « Afficher le menu de saisie dans la barre des menus » : il sert à changer de méthode pendant la
session. Dictée : Réglages Système › Clavier › Dictée activée (la première activation peut demander de télécharger
des données). Vérifiez aussi que la correction orthographique est activée (Réglages Système › Clavier › Saisie de
texte : « Corriger l'orthographe automatiquement » et « Orthographe : Automatique selon la langue »).

### Lancer l'application

Depuis la racine du dépôt, dans un terminal (le premier lancement compile tout : plusieurs minutes) :

```sh
bun install --frozen-lockfile
bun run spike:app
```

La fenêtre « Harvey Spike » s'ouvre sur l'écran du spike (production CSP, identifiant `com.harvey.spike.dev`).
Laissez le terminal visible : un message d'erreur Rust s'y afficherait. Pour quitter : `⌘Q`. L'application est le
binaire de débogage, sans bundle `.app` (voir `tauri.md` §4) : si la dictée ou un IME se comporte bizarrement, notez-le
dans le tableau, c'est une information.

### Avant les mesures

Les mesures de latence suivent la cadence de l'écran : un Mac bridé à 30 images par seconde double tous les chiffres.

1. **Branchez le Mac sur le secteur.**
2. **Désactivez le mode Économie d'énergie** : Réglages Système › Batterie › Mode Économie d'énergie : « Jamais » (ou
   « Uniquement sur batterie », Mac branché). Vérifiez que l'icône de batterie n'est pas jaune.
3. Fermez les applications lourdes inutiles (machines virtuelles, compilations, vidéo).
4. Notez :
   - la version de macOS (menu  › À propos de ce Mac) : _______________
   - le modèle du Mac et sa mémoire : _______________ (référence NFR-04 : MacBook Air M1, 8 Go)
   - l'écran utilisé et sa fréquence de rafraîchissement (Réglages Système › Moniteurs › Taux de rafraîchissement,
     par exemple 60 Hz ou ProMotion 120 Hz) : _______________

## 1. Vérifications automatiques (5 min)

1. Cliquez sur **Lancer les vérifications automatiques** et attendez la ligne d'état « Vérifications terminées… »
   (une à deux minutes : collages, chargement du document de 50 pages, latence programmatique).
2. Cliquez sur **Copier le rapport**. Si la copie est refusée, sélectionnez le texte du rapport (zone « Rapport JSON »
   du panneau de droite) et copiez-le avec `⌘C`.
3. Enregistrez le rapport dans un fichier au nom de votre version de macOS, depuis la racine du dépôt (remplacez
   `26.0` par la vôtre) :

   ```sh
   pbpaste > docs/adr/evidence/006-blocknote/self-test-report-macos26.0-run2.json
   ```

   Si ce fichier existe déjà, prenez le numéro suivant (`-run3`, …) : ne remplacez pas un rapport déjà envoyé.

4. Renvoyez-moi ce fichier (ou collez son contenu dans la conversation). Il ne contient que des mesures et des
   résultats de collage sur des fixtures fictives.

Attendu : `csp.violations` vide, tous les collages `pass: true`, `latency[].paint.p95` < 50 ms. Regardez aussi
`display` : `empty.medianMs` et `fixture.medianMs` proches de 16,7 (60 Hz) ou de 8,3 (120 Hz). Une médiane au-dessus
de 20 ms (par exemple 33,3) veut dire que l'affichage est bridé à 30 images par seconde ou que chaque image est lente :
le panneau l'affiche en rouge sous le tableau de latence. Vérifiez alors le mode Économie d'énergie et relancez.

## 2. Collages depuis d'autres applications (15 min)

**Avant de commencer, cliquez sur « Document vide ».** Le document de 50 pages chargé au § 1 ralentit chaque collage
et fausse leur mesure.

**N'utilisez que les documents de test fictifs et courts préparés au § 0.** Ne collez jamais un vrai document, un
CV, un courrier ou un dossier, même « juste pour essayer » : le contenu du presse-papiers s'affiche dans le panneau et
peut finir dans une fixture du dépôt.

Pour chaque source du tableau ci-dessous :

1. Dans la source, sélectionnez votre document de test entier et copiez-le (`⌘C`).
2. Dans le spike, cliquez dans l'éditeur vide et collez avec `⌘V`. Faites aussi un collage via Édition › Coller.
3. Vérifiez à l'œil, puis cliquez sur **Afficher le presse-papiers** pour voir les types reçus et leur taille.
4. Relevez la ligne d'état « Collage : N blocs en X ms (filtre Y ms) » : X va du début du collage à l'affichage, Y
   est la part du filtre HTML. Pour un document de quelques lignes, X doit rester sous 100 ms ; s'il dépasse 500 ms,
   notez-le avec les tailles « HTML brut → filtré » du panneau.
5. Cliquez sur **Document vide** avant la source suivante.

Attendu pour **chaque** source : la structure est gardée (titre, gras, italique, listes imbriquées, liste numérotée,
tableau) ; **aucune image** n'apparaît ; le lien `https://exemple.fr` est gardé ; le lien `http://exemple.fr` perd son
lien mais garde son texte (la barre d'état peut afficher « Lien refusé ») ; rien n'est chargé depuis le réseau (la
colonne « Liens refusés » du diagnostic liste ce qui a été retiré).

| Source | Particularité à regarder |
| --- | --- |
| Word pour Mac | listes imbriquées, tableau, titres de styles. WebKit convertit le presse-papiers de Word (RTF) en HTML à styles en ligne, sans `mso-list` : **regardez surtout si les listes arrivent en listes** (forme encore inconnue), et l'image, retirée |
| Pages | gras et italique (Pages les exprime par la police `Helvetica-Bold`), listes |
| Safari | une page web fictive ou un fichier HTML local avec titres, liens, tableau |
| Chrome | idem, depuis un fichier HTML local |
| Excel, Numbers | un tableau de quelques cellules (fictives) : doit arriver comme tableau. Ces apps mettent aussi une image des cellules sur le presse-papiers (type « Files ») : elle est ignorée, le tableau est quand même collé |
| Google Docs | gras global (balise `<b style="font-weight:normal">`), listes à cases, tableau |
| Notes | liste de cases, titres, tableau (Notes → Format › Tableau) |
| TextEdit (enrichi) | gras, italique, liste |
| Texte brut (TextEdit brut, éditeur de code) | doit arriver en paragraphes, sans interprétation Markdown (`# Titre` reste `# Titre`) |

### Capturer le vrai presse-papiers (facultatif, 5 min)

Si une source colle mal, remplacez la fixture du dépôt par une capture réelle :

1. Collez dans le spike un document **fictif et court** de cette source (§ 0), puis cliquez sur **Afficher le
   presse-papiers**. Le panneau n'affiche qu'un aperçu tronqué : ne copiez pas depuis l'aperçu.
2. Cliquez sur **Copier text/html** (le texte complet, images `data:` remplacées par `data:… (N o)`), puis dans un
   terminal :

   ```sh
   pbpaste > ui/spike/fixtures/paste/word-mac-webkit.html   # ou pages, excel, safari, chrome, google-docs, notes, textedit
   ```

   Pour le texte brut, cliquez sur **Copier text/plain** et enregistrez-le de la même façon (`… .txt`).
3. Relisez le fichier : il ne doit contenir **aucun** nom, chemin, adresse ou texte réel. Sinon, ne le gardez pas.
4. Dites-moi que vous l'avez remplacé ; je relance les tests de collage dessus.

## 3. Saisie, IME, dictée (15 min)

Placez le curseur dans un paragraphe, tapez quelques mots, **et gardez le diagnostic ouvert** : la section « Sauvegarde
automatique simulée » doit montrer le compteur de sauvegardes augmenter pendant que vous écrivez (c'est ce qui teste
l'IME *pendant* la sauvegarde automatique, toutes les 800 ms).

Pour chaque ligne, la vérification se fait dans l'éditeur ; l'attendu est le même : le texte apparaît tel que tapé,
sans caractère doublé, perdu ou déplacé, le curseur reste à sa place, la composition (soulignement) n'est pas
interrompue par la sauvegarde automatique.

| # | Vérification | Étapes | Attendu |
| --- | --- | --- | --- |
| 1 | Touches mortes françaises | Taper `^` puis `e` (ê), `¨` puis `o` (ö), `` ` `` puis `a` (à), `~` puis `n` (ñ) | Un seul caractère accentué à chaque fois |
| 2 | Accents par appui long | Maintenir `e` : le menu d'accents s'ouvre, choisir `é` avec le chiffre ou la souris | Le `e` est remplacé par `é`, pas `eé` |
| 3 | Combinaisons `Option` | `⌥ + e` puis `e` ; `⌥ + 5` (∞) ; `⌥ + ;` (…) ; `⇧⌥ + 2` (€ sur clavier français) | Caractères corrects |
| 4 | Japonais, Romaji | Passer en Japonais › Romaji, taper `konnichiha`, `Espace`, `Entrée`. Faire une pause de 2 s *pendant* la composition (autosave) | « こんにちは » ou la conversion choisie ; la composition survit à la pause |
| 5 | Japonais, Kana | Passer en Kana, taper quelques touches, `Entrée` | Kana corrects |
| 6 | Chinois, Pinyin | Passer en Pinyin, taper `nihao`, choisir un candidat avec `1`, puis `Entrée`. Pause de 2 s pendant la composition | « 你好 » ; la composition survit à la pause |
| 7 | IME dans un cas difficile | Refaire 4 ou 6 dans une **cellule de tableau**, dans un **titre**, dans un **bloc de code**, à la fin d'un **mention** (`@`) | Pas de texte perdu ni dupliqué ; le bloc de code accepte la composition |
| 8 | Dictée | Appuyer deux fois sur `fn` (ou la touche Dictée), dire une phrase en français, ré-appuyer | Le texte dicté s'insère, la ponctuation dite (« virgule ») fonctionne, pas de doublon |
| 9 | Correction automatique | Taper `Bonjour  a tous` (double espace), `ca va` ; l'autocorrect de macOS | Le comportement est celui de macOS (souligné rouge, remplacements) et ne casse pas l'éditeur |
| 10 | Vérification orthographique | Taper `bonjoure` ; clic droit (ou `⌃`-clic) sur le mot | Le mot est souligné, le menu contextuel propose des corrections et applique l'une d'elles |
| 11 | Sélecteur d'emojis | `⌃⌘Espace`, choisir un emoji | L'emoji s'insère une fois |

## 4. Glisser-déposer (10 min)

**Réglage testé : gestionnaire natif de Tauri désactivé.** Le dépôt règle `dragDropEnabled` à `false` sur la fenêtre du
spike (`crates/harvey-app/tauri.spike.conf.json`) : WebKit voit les glissements et la page les reçoit. Le run 2 a testé
l'autre réglage (natif **activé**, la valeur par défaut de Tauri) : le glissement d'un bloc démarrait
(« Glissements commencés » comptait) mais le dépôt ne déplaçait jamais le bloc. Ce résultat est dans le tableau du § 7
(« natif activé (run 2) ») ; **il n'y a pas à le refaire**.

Gardez la section « Glisser-déposer » du diagnostic visible. Elle compte les glissements commencés, les dépôts reçus
par la page (partout dans la fenêtre) et les dépôts de fichiers bloqués ; elle montre les types du dernier dépôt
(`Files`, `text/uri-list`, `text/html`…) et ceux du dernier fichier bloqué, avec le nombre de fichiers (jamais un nom ni
un chemin) ; et elle dit « Bloc déplacé : oui / non » pour le dernier glissement lancé depuis une poignée `⋮⋮`.
« Dépôts reçus » qui reste à 0 après un glissement veut dire que le glissement a échoué avant la page.

| # | Vérification | Étapes | Attendu |
| --- | --- | --- | --- |
| 12 | (a) Glisser un bloc | Passer la souris sur un paragraphe, attraper la poignée `⋮⋮` à gauche, déposer le bloc plus bas | Le bloc se déplace ; « Bloc déplacé » passe à **oui** ; « Glissements commencés » et « Dépôts reçus » ont chacun augmenté de 1 |
| 13 | (b) Glisser du texte dans l'éditeur | Sélectionner un mot, le glisser dans un autre paragraphe | Le texte est déplacé (pas copié). Si le texte commence par `file://`, il est déplacé quand même (pas bloqué) |
| 14 | (c) Déposer un fichier du Finder | Glisser un fichier d'exemple fictif (image, PDF) depuis le Finder, d'abord sur l'éditeur, puis sur l'en-tête, la ligne d'état et le panneau de diagnostic | La fenêtre ne navigue pas, aucun lien `file://`, aucun chemin, aucun bloc n'est créé. « Dépôts de fichiers bloqués » augmente de 1 à chaque dépôt. **Notez les types** de « Types du dernier fichier bloqué » : `Files` seul, ou aussi `text/uri-list` / `text/plain` |
| 14b | (d) Glisser du texte depuis Safari | Sélectionner un paragraphe fictif d'une page ou d'un fichier HTML local ouvert dans Safari (avec un lien et une image), le glisser dans l'éditeur | Le texte arrive filtré : le lien `https` est gardé, **aucune image**. Notez les « Types du dernier dépôt » (`text/html`, `text/plain`, `text/uri-list`…) |

(La ligne 14b ne décale pas les numéros 15 à 28 du § 5.)

**Si la ligne 12 échoue** (« Bloc déplacé : non », ou « Dépôts reçus » à 0) : notez les compteurs et les types du
dernier dépôt. La cause probable n'est plus le gestionnaire natif.

### Revoir l'autre réglage (facultatif)

Le réglage natif **activé** n'a pas besoin d'être refait : le run 2 en est le résultat. Pour le revoir quand même, copiez
le réglage du dépôt en le passant à `true` :

1. Copiez `crates/harvey-app/tauri.spike.conf.json` vers `$TMPDIR/spike-drop-on.json` et mettez
   `"dragDropEnabled": true` dans l'objet de la fenêtre `main` (le tableau `windows` est remplacé en entier : gardez tous
   ses champs).
2. Lancez, depuis la racine du dépôt :

   ```sh
   bun run --cwd ui build --mode spike
   bunx tauri build --debug --no-bundle --config crates/harvey-app/tauri.spike.conf.json --config "$TMPDIR/spike-drop-on.json"
   target/debug/harvey-app
   ```

3. Refaites les lignes 12 à 14 : avec le natif activé, « Dépôts reçus » reste à 0, et un fichier déposé arrive à Rust
   (`tauri://drag-drop`), pas à la page.

## 5. Raccourcis clavier (10 min)

Document vide, curseur dans un paragraphe. « Menu natif » = menu Édition de Tauri par défaut.

| # | Raccourci / saisie | Étapes | Attendu |
| --- | --- | --- | --- |
| 15 | `⌘Z` | Taper un mot, `⌘Z` | Le mot disparaît. Si rien ne se passe ou si le texte change de façon incohérente, c'est le défaut attendu de l'annulation native (`tauri.md` §2) |
| 16 | `⇧⌘Z` | Après 15, `⇧⌘Z` | Le mot revient |
| 17 | `⌘B` | Sélectionner un mot, `⌘B` | Gras (sans menu Format, la page reçoit la touche) |
| 18 | `⌘I` | idem | Italique |
| 19 | `⌘U` | idem | Souligné |
| 20 | `⌘K` | Sélectionner un mot, `⌘K` | La fenêtre de lien de BlockNote s'ouvre : saisir `https://exemple.fr` puis `Entrée` donne un lien ; saisir `javascript:alert(1)` est refusé (barre d'état « Lien refusé ») |
| 21 | Menu `/` | Taper `/` dans un paragraphe vide | Menu en français, sans image, vidéo, audio ni fichier, avec « Encadré » |
| 22 | `#` + espace | Début de ligne | Titre 1 |
| 23 | `-` + espace | Début de ligne | Liste à puces |
| 24 | `1.` + espace | Début de ligne | Liste numérotée |
| 25 | `[]` + espace | Début de ligne | Liste de cases à cocher |
| 26 | `>` + espace | Début de ligne | Citation |
| 27 | ```` ``` ```` + espace ou `Entrée` | Début de ligne | Bloc de code |
| 28 | Collisions applicatives | `⌘T`, `⌘N`, `⌘,`, `⌘K` : que reçoit la page ? | Noter pour chacune : rien, la page reçoit la touche, ou un menu macOS réagit (le spike n'a pas de raccourci applicatif, donc rien ne doit se produire dans l'éditeur) |

Cochez aussi : `@` ouvre la liste des mentions fictives ; `@date`, `@aujourd'hui`, `@demain` insèrent une date
`jj/mm/aaaa` ; Retour arrière à côté d'une mention ou d'une date la supprime d'un coup.

## 6. Latence de frappe réelle (5 min)

1. Cliquez sur **Charger le document de 50 pages** et attendez la ligne d'état « Document de 50 pages : … ».
2. Cliquez sur **Réinitialiser** dans la section « Latence de frappe ».
3. Pour chaque position, cliquez à l'endroit indiqué et tapez normalement (pas en rafale) pendant environ 30 s :
   - **Début** : dans le premier tiers du document ;
   - **Milieu** : dans le deuxième tiers (descendre avec la barre de défilement) ;
   - **Fin** : dans le dernier tiers (`⌘↓`) ;
   - **Tableau** : dans une cellule d'un des tableaux du document.
4. Relevez n, « trait. p95 », « aff. p50 », « aff. p95 » et « aff. max » de chaque ligne du tableau « Latence de
   frappe » (cible : aff. p95 < 50 ms ; un p95 en rouge dépasse la cible). « trait. » est le temps de l'éditeur seul,
   « aff. » va jusqu'à l'affichage de l'image suivante. Ne cliquez pas sur **Réinitialiser** entre deux positions :
   chaque ligne s'accumule séparément.
5. Cliquez sur **Mesurer la cadence d'affichage** sans toucher au clavier ni à la souris, et relevez la ligne
   « Cadence d'affichage au repos » (médiane et p95). En rouge : affichage bridé ou lent, à noter avec les latences.

## 7. Tableau des résultats

Résultats de la session du 2026-12-11 (run 3, sauf mention), macOS 26.0, MacBook Pro M3, 8 Go. Une colonne par version
de macOS testée ; macOS 14 n'a pas été testé (« — »). Valeurs : **OK**, **KO** (avec une note), **contournement**
(avec une note), **—** (non testé).

| Vérification | macOS 26.0 | macOS 14 | Notes |
| --- | --- | --- | --- |
| Auto : violations CSP (0 attendu) | OK | — | 0 |
| Mac (modèle, mémoire), écran (Hz), secteur, mode Économie d'énergie désactivé | MacBook Pro M3, 8 Go | — | Écran, secteur et mode Économie d'énergie : non notés |
| Auto : collages de fixtures | OK | — | 11 / 11 au run 3 (la fixture `wordcraft` est ajoutée après : 12 collages dans l'auto-test désormais) |
| Auto : p95 programmatique « paint » (début / milieu / fin / tableau, ms) | OK | — | 33 / 33 / 33 / 33 ; traitement p95 9 à 10 ms ; max 42 ms |
| Auto : cadence d'affichage au repos, `display.empty` / `display.fixture` (médiane, ms) | 33 / 33 | — | Fenêtre à 30 images/s aux trois runs ; cause non établie (ADR-006, question ouverte 4) |
| Collage Word pour Mac | — | — | Pas de Microsoft Word : non testé. WordCraft : **contournement**, ses listes arrivent en paragraphes (le HTML n'a aucune balise de liste) |
| Collage Pages | OK | — | |
| Collage Safari | OK | — | |
| Collage Chrome | OK | — | |
| Collage Google Docs | OK | — | |
| Collage Notes | OK | — | |
| Collage TextEdit enrichi | OK | — | |
| Collage texte brut | OK | — | |
| 1 Touches mortes | OK | — | |
| 2 Accents par appui long | OK | — | |
| 3 Combinaisons `Option` | OK | — | |
| 4 Japonais Romaji (+ autosave) | OK | — | |
| 5 Japonais Kana | OK | — | |
| 6 Chinois Pinyin (+ autosave) | OK | — | |
| 7 IME en tableau, titre, code, mention | — | — | Non précisé dans le retour de la session (le retour dit : IME, japonais et pinyin, y compris pendant l'autosave, OK) |
| 8 Dictée | OK | — | |
| 9 Correction automatique | OK | — | |
| 10 Vérification orthographique | OK | — | |
| 11 Sélecteur d'emojis | OK | — | |
| 12 Glisser un bloc, natif activé (run 2) | **KO** | — | `dragstart` compté, le dépôt ne déplace jamais le bloc ; rien à refaire |
| 12 Glisser un bloc, natif désactivé (a) | OK | — | « Bloc déplacé : oui » |
| 13 Glisser du texte dans l'éditeur, natif désactivé (b) | OK | — | |
| 14 Dépôt de fichier du Finder, natif désactivé (c) | OK | — | Annulé et compté ; pas de navigation ; types : `Files` seul |
| 14b Glisser du texte depuis Safari, natif désactivé (d) | OK | — | |
| 15 `⌘Z` | OK | — | Contredit la prédiction de `tauri.md` § 2 : l'annulation fonctionne avec le menu par défaut |
| 16 `⇧⌘Z` | OK | — | Idem |
| 17 à 19 `⌘B` `⌘I` `⌘U` | OK | — | |
| 20 `⌘K` (lien + refus de `javascript:`) | OK | — | |
| 21 Menu `/` | OK | — | |
| 22 à 27 Raccourcis Markdown | OK | — | |
| 28 Collisions `⌘T` `⌘N` `⌘,` `⌘K` | — | — | Non précisé dans le retour de la session |
| Mentions et dates (`@`) | — | — | Non précisé dans le retour de la session (couvert par Vitest) |
| Latence réelle (frappe au clavier : début, milieu, fin, tableau) | OK | — | « Correcte » ; aucun chiffre relevé (le panneau donne le p95 programmatique ci-dessus) |
| Cadence d'affichage au repos, document de 50 pages (médiane / p95, ms) | 33 / 35 | — | Voir plus haut |

Ces résultats sont reportés dans l'ADR-006, qui passe à **Accepted** (décision GO).
