# Éditeur BlockNote : checklist manuelle sur le build de production (≈ 45 min)

À faire sur votre Mac, devant un vrai clavier, sur le **build de production** (`bun run build` puis l'app Harvey
empaquetée, pas `tauri dev`). Elle complète les tests automatiques du composant (spec §3.13, ADR-006
[`../../006-blocknote-wkwebview.md`](../../006-blocknote-wkwebview.md)) pour ce que les agents ne savent pas faire : coller
depuis Word, taper avec un IME, glisser un fichier depuis le Finder.

**Quand l'exécuter.** Aucun écran de production n'héberge encore l'éditeur : cette checklist s'exécute une fois, quand
le premier écran consommateur arrive. Tant qu'il n'existe pas, ne la lancez pas. Pas de spec e2e : ces gestes natifs ne
sont pas pilotables par WebDriver.

Règles : **contenu fictif uniquement** (aucun nom, dossier ou texte réel dans les documents de test, les captures ou
les fichiers renvoyés). Notez le résultat de chaque ligne dans la colonne « Résultat » (✅ ou ❌ et une remarque).

## 0. Préparation

1. Documents de test **courts et fictifs** dans Word pour Mac, Pages, Safari (page HTML locale) et Google Docs :
   un titre, un paragraphe avec du **gras**, de l'*italique*, un lien `https://exemple.fr`, un lien
   `http://exemple.fr`, un lien `javascript:void(0)` (HTML local), une liste imbriquée sur deux niveaux, un tableau
   2 × 3 et **une petite image**.
2. Méthodes de saisie : Réglages Système › Clavier › Méthodes de saisie : Français, Japonais (Romaji), Chinois simplifié
   (Pinyin). Dictée activée.
3. Un fichier d'exemple fictif (image ou PDF) sur le Bureau.
4. Notez la version de macOS : _______________

## 1. Collage

Dans l'écran consommateur, éditeur vide, collez avec `⌘V` depuis chaque source.

| # | Source | Attendu | Résultat |
| --- | --- | --- | --- |
| 1 | Word pour Mac | Titre, gras, italique, listes (nombre de niveaux gardé) et tableau conservés ; **aucune image** ; l'avis « images retirées » s'affiche | |
| 2 | Pages | Même structure ; gras et italique gardés ; aucune image ; avis affiché | |
| 3 | Safari | Même structure ; aucune image ; avis affiché | |
| 4 | Google Docs | Même structure (le gras global ne met pas tout en gras) ; aucune image ; avis affiché | |
| 5 | Liens, toutes sources | `https://exemple.fr` reste un lien ; `http://exemple.fr` et `javascript:…` deviennent du **texte simple** (le texte reste, le lien disparaît) | |
| 6 | Texte brut (TextEdit) | Paragraphes ; `# Titre` reste `# Titre` (pas d'interprétation Markdown) | |
| 7 | Aucune requête réseau | Aucune image distante n'est chargée pendant le collage (Moniteur d'activité ou Little Snitch, si disponible) | |

## 2. IME et saisie

Tapez dans un paragraphe, puis refaites 9 dans une cellule de tableau et dans un titre.

| # | Vérification | Étapes | Attendu | Résultat |
| --- | --- | --- | --- | --- |
| 8 | Touches mortes | `^` puis `e` ; `¨` puis `o` ; `` ` `` puis `a` | ê, ö, à : un seul caractère à chaque fois | |
| 9 | Japonais (Romaji) | `konnichiha`, `Espace`, `Entrée`, avec une pause de 2 s pendant la composition | « こんにちは » ; la composition survit à la pause ; rien de doublé | |
| 10 | Chinois (Pinyin) | `nihao`, candidat `1`, `Entrée` | « 你好 » ; pas de texte perdu ni dupliqué | |
| 11 | Dictée | `fn` deux fois, dire une phrase, ré-appuyer | Le texte s'insère une fois, sans doublon | |
| 12 | Menu `/` pendant une composition | Commencer une composition japonaise puis taper `/` | Le menu `/` ne s'ouvre pas au milieu de la composition | |

## 3. Glisser-déposer

La fenêtre a `dragDropEnabled: false` (test `tests/window_config.rs`) : WebKit voit les glissements.

| # | Vérification | Étapes | Attendu | Résultat |
| --- | --- | --- | --- | --- |
| 13 | Glisser un bloc | Attraper la poignée à gauche d'un paragraphe, déposer plus bas | Le bloc se déplace (pas de copie) | |
| 14 | Déposer un fichier du Finder sur l'éditeur | Glisser le fichier d'exemple dans l'éditeur | **Rien n'est inséré** (pas de lien, pas de chemin, pas de bloc) ; la fenêtre ne navigue pas | |
| 15 | Déposer un fichier hors de l'éditeur | Même geste sur l'en-tête, la barre latérale et la barre d'état | La fenêtre ne navigue pas vers le fichier ; l'application reste affichée | |
| 15b | Contenu d'éditeur venu d'ailleurs | Depuis une autre application (ou une page web qui pose le type `blocknote/html` sur le glissement), déposer sur l'éditeur ; puis, dans l'éditeur, glisser un bloc par sa poignée | Le dépôt venu d'ailleurs est **annulé** (rien d'inséré) ; le glissement d'un vrai bloc fonctionne toujours. L'annulation repose sur `view.dragging` (BlockNote le renseigne pendant un glissement de bloc) : si le bloc ne se déplace plus, c'est ce test qui l'a cassé | |

## 4. Raccourcis et liens

| # | Vérification | Étapes | Attendu | Résultat |
| --- | --- | --- | --- | --- |
| 16 | `⌘K` | Sélectionner un mot dans l'éditeur, `⌘K` | Le popover de lien s'ouvre, **pas** la recherche de l'application | |
| 17 | `⌘K` hors éditeur | Cliquer hors de l'éditeur, `⌘K` | La recherche de l'application s'ouvre | |
| 18 | Annuler / rétablir | Taper deux phrases, `⌘Z` puis `⇧⌘Z` | Annule puis rétablit par blocs de saisie ; pas d'annulation hors de l'éditeur | |
| 19 | Clic sur un lien | Clic simple sur un lien `https://exemple.fr` dans l'éditeur, puis `⌘`-clic | Le clic simple place le curseur et affiche le popover de lien (« Ouvrir ») ; le `⌘`-clic (ou « Ouvrir ») ouvre le navigateur par défaut (via `openLink`) ; **la fenêtre de l'app ne navigue pas** et le document reste affiché | |
| 20 | Lien en lecture seule | Clic simple sur le même lien avec l'éditeur en lecture seule | Le navigateur par défaut s'ouvre ; même résultat pour la fenêtre | |

## 5. Fin

Si une ligne est ❌, ouvrez un ticket avec le numéro de ligne, la version de macOS et ce qui s'est produit (jamais le
contenu réel du presse-papiers). Quand toutes les lignes sont ✅, ajoutez la date et la version de macOS en tête de ce
fichier.
