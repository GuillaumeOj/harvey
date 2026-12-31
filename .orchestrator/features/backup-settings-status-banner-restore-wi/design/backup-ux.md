# Backup screens: UX spec (#66)

Input to `ui` (frames, §12) and `front` (behaviour). Sources: `../ux-brief.md`, `../spec.md`, `../api-contract.md` and the
contracts of #62 to #65; the designs of #42 (`settings-ux.md`), #46 (`onboarding-ux.md`), #45 (`dashboard-ux.md`), #67
(`export-ux.md`), #41 (`kit-ux.md`) and #40 (`shell-ux.md`). What is not said here follows those documents. Sizes marked
*proposal* may be adjusted by `ui`.

Typography, as in the catalog: U+00A0 before `:` `?` `;` and inside « »; `’` U+2019; `…` U+2026. The tables show normal
spaces. Keys are flat in `fr.json`. `backup.*` = strings that both windows use; `settings.backup.*` = settings window only.
*(existing)* = already in the catalog, unchanged.

## 1. Decisions

| # | Question | Decision | Reason |
| --- | --- | --- | --- |
| D1 | Order of the groups | État, Dossier, Clé de secours, Sauvegardes, Planification, Conservation, Exporter toutes les données | What must be done comes first, what is used in trouble next, what is rarely changed last. |
| D2 | Several problems at once | The most serious one is the headline of the status card; the others are one line each under it (§2.2) | One thing to do first, nothing hidden. |
| D3 | Where progress shows | In the footer of the status card, never in the headline | A background backup every 4 h must not make the card change its message. |
| D4 | Section-level « Restaurer… » | In the footer of the status card | Visible without scrolling, with or without a folder: it is what a user with a new Mac looks for. |
| D5 | Long list | The 5 newest in the section; « Voir les {count} sauvegardes… » opens the wizard at its list | Only one long list to build, and the groups below stay reachable. |
| D6 | Control for interval and retention | A short number field with its unit | Every whole number of the range is valid; a select would hide most of them. |
| D7 | When these fields save | On blur or `↩` only, no 600 ms debounce | Typing « 4 » of « 48 » must not be read as a lowered value. |
| D8 | « Changer… » the folder | A menu with the two locations | `backup_pick_folder` needs one, and both keep the same weight. |
| D9 | « This is the only time » | A sentence just above the checkbox, not a warning at the top | True only after confirmation, so it belongs next to the act that causes it. |
| D10 | Checkbox before printing or saving | Active from the start | The user may copy the key by hand; Harvey cannot know, and must not pretend to. |
| D11 | Leaving the key flow | Allowed, no question asked | Nothing is lost: the same key shows again until it is confirmed. |
| D12 | Copy button for the key | None; the text can be selected | macOS shares the clipboard with other devices, so copying is possible but not encouraged. |
| D13 | « Continuer » without a folder or a tick | It stays active and says what is missing | A disabled button explains nothing. |
| D14 | Warnings while a backup runs, asked for or scheduled | Strip, headline and chip keep what they said until the attempt ends (§2.3) | Nothing is solved before the backup ends: a warning that vanishes and comes back would say that all is well meanwhile. |
| D15 | « Chiffré » in the chip | In its label: « Sauvegarde chiffrée » | Always there, and the value stays short. |
| D16 | Confirm step | A screen of its own | The preview can be long; the consequence must never sit under a list. |
| D17 | « Annuler » in the wizard | Closes it, at every step where it exists. « Choisir une autre sauvegarde » goes back to the list | One meaning per button. |
| D18 | Invoices that will disappear | Listed in the preview **and** on the done screen | The user re-enters them after the restore, when the preview is gone. |
| D19 | Interval above 48 h | Allowed, with a note under the field that announces the alert | The range is approved and the 48 h alert stays (FR-139): an alert the user was told about is not a false alarm. |
| D20 | Maintenance that cannot be ended (`restart_required`) | Both windows say at once to quit and reopen Harvey | Rust knows it immediately, and only a restart helps. |

New patterns, because nothing in the kit does it:

- **Number field with a unit** (D6): the kit has the money field's fixed suffix, but no plain number.
- **Option card** (§3.1): two equal choices which each open a panel. A radio group would need a third button.
- **Toast with an action** (§7.2): the kit only has « Annuler ».
- **Alert strip** (§6): the shell has no place for a message that shows on every page.
- **Wizard dialog** (§8): a modal with changing steps, a scrolling body and a fixed footer.
- **Indeterminate bar**: the #67 bar, without a known percentage.

## 2. Réglages › Sauvegarde: status and backups

Column 536 px at 760 × 540, 392 px at 640 × 460. Groups, rows, « Enregistré », errors and maintenance are those of #42.

### 2.1 Status card

```
 État
 ┌─────────────────────────────────────────────────────────┐
 │ (check) Vos données sont sauvegardées                   │  headline, corps-fort
 │         La dernière copie est complète.                 │  body, corps
 ├─────────────────────────────────────────────────────────┤
 │ (!) Clé de secours non confirmée   [Afficher la clé…]   │  other problems, one row each
 ├─────────────────────────────────────────────────────────┤
 │ Dernière sauvegarde              aujourd’hui à 08:12    │  facts
 │ Prochaine sauvegarde             aujourd’hui à 12:12    │
 │ Protection                       (lock) Chiffré         │
 ├─────────────────────────────────────────────────────────┤
 │ [ Restaurer… ]                [ Sauvegarder maintenant ]│  footer
 └─────────────────────────────────────────────────────────┘
```

The headline row is tinted for a problem (`Notice` colours: attention, or `--statut-erreur-fond` with `--statut-erreur` for
the integrity check) and plain otherwise. Facts are always there, « — » is never used: an unknown date is said in words.

### 2.2 Headline, in order of priority

| # | When | Icon | Title | Body |
| --- | --- | --- | --- | --- |
| 1 | `alert: integrity_failed` | `shield-alert`, error | Vos données semblent endommagées | Harvey ne supprime plus aucune ancienne sauvegarde. Exportez d’abord vos données, en bas de cette page, puis restaurez une sauvegarde antérieure au problème. |
| 2 | `folder_not_set` | `triangle-alert` | Vos données ne sont pas sauvegardées | Choisissez un dossier : Harvey y enregistrera des copies chiffrées. |
| 3 | `folder_unreachable` | `triangle-alert` | Le dossier de sauvegarde est inaccessible | `backup.failure.folder_unreachable.action` (§9.1) |
| 4 | `stale`, `covered_at` set | `triangle-alert` | Aucune sauvegarde depuis {count} jours | failure sentences (§9.1) if the last attempt failed, else: Sauvegardez maintenant, ou laissez Harvey ouvert : la prochaine sauvegarde se fera toute seule. |
| 5 | `stale`, `covered_at` and `last_success_at` null | `triangle-alert` | Aucune sauvegarde n’a encore réussi | failure sentences |
| 6 | last attempt failed, no `alert`; or `stale`, `covered_at` null and `last_success_at` set | `triangle-alert` | La dernière sauvegarde a échoué | failure sentences |
| 7 | key not confirmed | `key-round`, attention | Clé de secours non confirmée | Sans elle, vos sauvegardes seraient illisibles sur un autre Mac. |
| 8 | no attempt yet | `clock`, secondary | Première sauvegarde à venir | Harvey va enregistrer une première copie chiffrée dans votre dossier. |
| 9 | healthy | `check`, success | Vos données sont sauvegardées | La dernière copie est complète. / after `skipped_no_change`: Rien n’a changé depuis la dernière copie : elle est toujours complète. |

- `{count}`: whole days since `covered_at`, the instant that `alert` uses. Always 2 or more.
- **`covered_at` null, `last_success_at` set**: every success is dated in the future, because the clock was set back. There is
  no count to give, and « n’a encore réussi » would be false. The strip (§6) then says « La dernière sauvegarde a échoué. »
  and the cause, and the chip (§7.1) « dernier essai échoué ».
- **Other problems**: every other line of 1 to 7 that is also true, title only. A failure that says the same as the
  headline is left out: `folder_unreachable` under 3, `integrity_failed` under 1, any failure under 4 or 5.
- Key not confirmed carries « Afficher la clé… », as headline or as a row. With no folder, it is not shown: one thing at a
  time, and the folder comes first.
- **Stuck write** (`in_progress` and `folder_state: unreachable`): headline 3, no progress, and no « Sauvegarder
  maintenant », which would answer `Conflict`.
- **Read-only folder**: Rust answers `unreachable` for it too, and « Rebranchez le disque… » would not help. When the last
  attempt failed with `folder_not_writable`, headline 3 keeps its title and shows the cause and the action of that failure
  (§9.1); that failure is then not repeated under « Other problems ». The strip (§6) shows its cause only.

Facts: « Dernière sauvegarde » (`last_success_at`, else « Aucune pour le moment »), « Prochaine sauvegarde »
(`next_scheduled_at`; a past one reads « Dans un instant »; the row is absent without a folder), « Protection : Chiffré ».

### 2.3 Footer and progress

- « Restaurer… » (secondary, left) opens the wizard at its list. « Sauvegarder maintenant » (primary, right) is absent with
  no folder and in a stuck write. When it is absent, « Restaurer… » stays on the left.
- **In progress**: after 400 ms, `loader-circle` and « Sauvegarde en cours… » (`legende`) show left of the button, which gets
  `aria-disabled` and keeps the focus. Same thing for a backup that the schedule started.
- **`stale` stays during an attempt** (D14): `alert` does not depend on `in_progress`, so the headline, the strip (§6) and the
  chip (§7.1) keep their variant, count and cause until the attempt ends. Nothing to hold in the UI.
- **End of a backup the user started**: « Sauvegarde terminée » with a check for 4 s in the same place. A failure changes the
  headline; the card scrolls into view (`block: "nearest"`).
- `Conflict { backup.in_progress }`: treated as « in progress », no message.
- VoiceOver, through the window live region, for a backup the user started only: « Sauvegarde en cours… » once, then
  « Sauvegarde terminée » or `backup.toast.failed` (§7.2). Scheduled ones are silent.

### 2.4 Sauvegardes (list)

```
 Sauvegardes
 ┌─────────────────────────────────────────────────────────┐
 │ 31/12/2026 à 08:12                       [ Restaurer… ] │  corps-fort, tabular figures
 │ 12,4 Mo · Vérifiée                                      │  legende, secondary
 ├─────────────────────────────────────────────────────────┤
 │ 30/12/2026 à 18:40                       [ Restaurer… ] │
 │ 12,4 Mo · Non vérifiée par ce Mac · (cloud) Dans iCloud │
 ├─────────────────────────────────────────────────────────┤
 │ Voir les 70 sauvegardes…                                │  link button, only above 5
 └─────────────────────────────────────────────────────────┘
```

| State | What shows |
| --- | --- |
| Verified / not | « Vérifiée » with `check` / « Non vérifiée par ce Mac », no icon and no warning: it may simply come from another Mac |
| `evicted` / `downloading` | `cloud` « Dans iCloud, à télécharger » / `cloud-download` « Téléchargement en cours » |
| Loading | 3 skeleton rows |
| No folder | the group is absent |
| Empty | Aucune sauvegarde dans ce dossier pour le moment. |
| Unreachable | La liste ne peut pas s’afficher : le dossier de sauvegarde est inaccessible. + « Réessayer » |
| Other read error | `settings.error.read_storage` / `read_internal` *(existing)* + « Réessayer » |

- A row button's accessible name: « Restaurer la sauvegarde du 31/12/2026 à 08:12 ». It opens the wizard at « prepare ».
- The list is a `ul`. A refetch keeps the focus on the same backup; if its file was deleted, focus goes to the group's `h2`.

### 2.5 Keyboard, focus, maintenance

`Tab` follows the screen: status row button, « Restaurer… », « Sauvegarder maintenant », folder, key, list, interval,
retention, export. Nothing takes the focus on arrival. During maintenance every button and field is natively `disabled`,
except « Réessayer »; the texts stay at full contrast. If the status cannot be read, the status, folder and key groups give
way to one #42 read error with « Réessayer »; the other groups still work.

**Restart needed**: while `restart_required` is true, also when the window is opened again, the maintenance banner says
`backup.restart.title` / `.body` (§8.9) instead of « Maintenance en cours », and never turns to its success look.

### 2.6 Strings

| Key | French |
| --- | --- |
| `settings.backup.status.title` | État |
| `backup.status.integrity.title` / `.body` | §2.2, line 1 |
| `backup.status.no_folder.title` / `.body` | §2.2, line 2 |
| `backup.status.unreachable.title` | §2.2, line 3; its body is the action of §9.1 |
| `backup.status.stale.title` | Aucune sauvegarde depuis {count} jours |
| `backup.status.stale.body` | §2.2, line 4 |
| `backup.status.never.title` | Aucune sauvegarde n’a encore réussi |
| `backup.status.failed.title` | La dernière sauvegarde a échoué |
| `backup.status.key.title` / `.body` | §2.2, line 7 |
| `backup.status.first.title` / `.body` | §2.2, line 8 |
| `backup.status.ok.title` / `.body` / `.unchanged` | §2.2, line 9 |
| `settings.backup.fact.last` / `.none` | Dernière sauvegarde / Aucune pour le moment |
| `settings.backup.fact.next` / `.soon` | Prochaine sauvegarde / Dans un instant |
| `settings.backup.fact.protection` | Protection |
| `backup.encrypted` | Chiffré |
| `backup.when.today` / `.yesterday` / `.tomorrow` / `.date` | aujourd’hui à {time} / hier à {time} / demain à {time} / {date} à {time} |
| `backup.now` | Sauvegarder maintenant |
| `backup.running` | Sauvegarde en cours… |
| `backup.done` | Sauvegarde terminée |
| `settings.backup.restore.open` | Restaurer… |
| `settings.backup.restore.open_label` | Restaurer la sauvegarde du {when} |
| `settings.backup.list.title` | Sauvegardes |
| `settings.backup.list.verified` / `.unverified` | Vérifiée / Non vérifiée par ce Mac |
| `settings.backup.list.evicted` / `.downloading` | Dans iCloud, à télécharger / Téléchargement en cours |
| `settings.backup.list.all` | Voir les {count} sauvegardes… |
| `settings.backup.list.empty` | Aucune sauvegarde dans ce dossier pour le moment. |
| `settings.backup.list.unreachable` | La liste ne peut pas s’afficher : le dossier de sauvegarde est inaccessible. |
| `settings.error.retry` *(existing)* | Réessayer |

After « du » (`settings.backup.restore.open_label`, `preview.title`, `done.body`, §8.6), `{when}` is always the
`backup.when.date` form, « 31/12/2026 à 08:12 »: « du aujourd’hui à 08:12 » is not French. The list rows use it too.

Sizes: « 12,4 Mo », decimal units, one digit, U+00A0 before the unit. `front` adds the formatter to `lib/format.ts`.

## 3. Folder, schedule, retention

### 3.1 Dossier

**Not set**: two option cards, side by side (stacked under 25.5 rem). Same size, same button style (secondary), neither
preselected nor recommended.

| | iCloud Drive | Another folder |
| --- | --- | --- |
| Icon | `cloud` | `hard-drive` |
| Title | iCloud Drive | Un autre dossier |
| Text | Vos copies vous suivent si ce Mac est perdu. Elles sont chiffrées avant d’y être déposées. | Sur un disque externe ou sur ce Mac. Vous gérez vous-même l’emplacement. |
| Button | Choisir dans iCloud Drive… | Choisir un dossier… |
| Hint | macOS peut vous demander d’autoriser l’accès à iCloud Drive. | none |

iCloud not available: its button is `aria-disabled`, and the hint becomes « iCloud Drive n’est pas activé sur ce Mac. Vous
pouvez l’activer dans les Réglages Système. » The card keeps its size and its text keeps full contrast.

**Set**: one row. `folder` icon, the folder's name (`corps-fort`), its type (`legende`), and « Changer… » (secondary), a menu
with « Dans iCloud Drive… » and « Dans un autre dossier… ». Without iCloud, the first entry is disabled and followed by the
hint. Under the row, when they apply:

- `kind: local`: `info` « Ce dossier est sur le disque de ce Mac. Si le Mac est perdu ou en panne, vos sauvegardes le seront
  aussi. Un disque externe ou iCloud Drive évite ce risque. » A fact, not an alert: no tint.
- after a change, until the section is left: « Les sauvegardes précédentes sont restées dans l’ancien dossier. »

Behaviour: while the panel is open the buttons are `aria-disabled`, with no spinner. Cancel is silent. After a choice the
first backup starts by itself (`backup_now`) and shows in the status card. If it answers `Conflict { backup.in_progress }`,
the running attempt still writes to the previous folder: call `backup_now` again at the next `backup_finished`, and count only
that second attempt as the first backup of the new folder (§2.3, §5.3). Focus returns to the button that opened the
panel, or to « Changer… » once the cards are gone. An error (§9.2) shows under the cards or the row, `role="alert"`; the
previous folder stays. VoiceOver after a choice: « Dossier de sauvegarde : {name}, {kind} ».

### 3.2 Planification

One row: « Sauvegarder toutes les » [ 4 ] « heures ». Help: « De {min} à {max} heures. Harvey sauvegarde aussi quand vous le
quittez, et seulement si vos données ont changé. »

Number field: 72 px *(proposal)*, right-aligned, tabular figures, `inputmode="numeric"`, unit outside the field on its right.
The accessible name holds the unit: « Sauvegarder toutes les, en heures ». `Échap` restores the saved value. Invalid (empty,
not a whole number, out of range): the field keeps what was typed, nothing is saved, the message shows under it, and the
next valid entry clears it. This differs from #42, which rolls back at once: here the user needs to see what to correct.
Once the interval is saved, `backup_status` is read again: « Prochaine sauvegarde » depends on it, and no event says so.

**Above 48 hours**: `info` and « Au-delà de 48 heures, Harvey affichera une alerte entre deux sauvegardes, même si tout va
bien. » under the help. It shows as soon as the typed value is valid and above 48, stays while the saved value is, and is
part of the field's `aria-describedby`. It asks for no confirmation and blocks nothing. The strip and the status card keep
their text: it stays true.

### 3.3 Conservation

`{min}` and `{max}` in the help strings are the range of the setting, formatted `fr-FR` (« 8 760 »).

Intro: « Après chaque sauvegarde réussie, Harvey supprime les copies devenues inutiles. »

| Row | Label | Help | Unit | Range |
| --- | --- | --- | --- | --- |
| `all_hours` | Tout garder pendant | Toutes les sauvegardes récentes. De {min} à {max} heures. | heures | 1 to 8760 |
| `daily_days` | Puis une par jour pendant | La dernière de chaque journée. De {min} à {max} jours. | jours | 1 to 3650 |
| `monthly_months` | Puis une par mois pendant | La dernière de chaque mois. De {min} à {max} mois. | mois | 1 to 120 |

**Lowering a value** opens the kit `ConfirmDialog` (destructive, focus on « Annuler ») before anything is written: title
« Garder moins de sauvegardes ? », text « La prochaine sauvegarde pourra supprimer d’un coup plusieurs anciennes copies.
Elles ne pourront pas être récupérées. », buttons « Annuler » and « Garder moins de sauvegardes ». Cancel puts the saved value
back. In both cases focus returns to the field. Raising a value asks nothing.

### 3.4 Strings

| Key | French |
| --- | --- |
| `settings.backup.folder.title` | Dossier |
| `backup.folder.icloud.title` / `.body` / `.button` / `.hint` / `.unavailable` | §3.1 |
| `backup.folder.other.title` / `.body` / `.button` | §3.1 |
| `backup.folder.change` | Changer… |
| `backup.folder.change.icloud` / `.other` | Dans iCloud Drive… / Dans un autre dossier… |
| `backup.folder.kind.icloud_drive` / `.local` / `.external` | iCloud Drive / Disque local / Disque externe |
| `backup.folder.local_note` | §3.1 |
| `backup.folder.moved_note` | Les sauvegardes précédentes sont restées dans l’ancien dossier. |
| `backup.folder.announce` | Dossier de sauvegarde : {name}, {kind} |
| `settings.backup.schedule.title` | Planification |
| `settings.backup.schedule.label` / `.help` | Sauvegarder toutes les / §3.2 |
| `settings.backup.schedule.above_48` | Au-delà de 48 heures, Harvey affichera une alerte entre deux sauvegardes, même si tout va bien. |
| `settings.backup.retention.title` / `.intro` | Conservation / §3.3 |
| `settings.backup.retention.all.label` / `.help` | §3.3 |
| `settings.backup.retention.daily.label` / `.help` | §3.3 |
| `settings.backup.retention.monthly.label` / `.help` | §3.3 |
| `settings.backup.unit.hours.one` / `.other` | heure / heures |
| `settings.backup.unit.days.one` / `.other` | jour / jours |
| `settings.backup.unit.months` | mois |
| `settings.backup.number.label` | {label}, en {unit} |
| `settings.backup.number.range` | Saisissez un nombre entier entre {min} et {max}. |
| `settings.backup.retention.confirm.title` / `.body` / `.action` | §3.3 |
| `confirm.cancel` *(existing)* | Annuler |

The unit agrees with the number (« 1 heure », « 4 heures »); « mois » does not change.

## 4. Recovery key

### 4.1 The key group in Réglages

| State | Row | Actions |
| --- | --- | --- |
| Confirmed | `check` « Clé conservée le {date} » / Elle permet de lire vos sauvegardes sur un autre Mac. | « Enregistrer dans un fichier… » |
| Not confirmed | `triangle-alert` « Clé de secours non confirmée » / Sans elle, vos sauvegardes seraient illisibles sur un autre Mac. | « Afficher la clé… » |
| Not available: last failure `key_unavailable`, or `permission_denied { backup_key }` from a key command | `triangle-alert` « Clé introuvable ou inaccessible » / Harvey ne peut plus chiffrer vos sauvegardes. Saisissez votre clé de secours. Si vous ne l’avez plus, créez une nouvelle clé. | « Saisir ma clé… » (primary), « Créer une nouvelle clé… » (secondary) |
| Refused, after « Créer une nouvelle clé… » answered `permission_denied` | same title / Le Trousseau de macOS refuse l’accès à Harvey. Déverrouillez votre session, rouvrez Harvey et acceptez la demande d’accès. | « Réessayer » (runs the same creation again) |

The third state cannot tell « missing » from « refused »: only `backup_key_replace` does, hence the fourth. Both win over
« Not confirmed ». They end as soon as an import or a creation succeeds, or answers `backup.key_present`, without waiting for
the next attempt: until then `last_attempt` still says `key_unavailable`. That is why each of the three starts a backup
(`backup_now`) when a folder is set.

**« Saisir ma clé… »**: a dialog with the title, the field and the « Continuer » button of §8.4, and « Annuler ». `active: true` → it closes, « Clé de secours enregistrée. » is
announced, and a backup starts. `active: false` → the same, with « Cette clé servira à lire vos anciennes sauvegardes. »
under the row.

**« Créer une nouvelle clé… »**: `ConfirmDialog`, destructive, focus on « Annuler ». Title « Créer une nouvelle clé ? », text
« Vos sauvegardes existantes ne pourront être lues qu’avec votre ancienne clé de secours. Si vous l’avez encore, saisissez-la
plutôt. », button « Créer une nouvelle clé ». Then a backup starts and the flow of §4.2 opens with the new key.
`Conflict { backup.key_present }` closes the dialog, shows its message in the group and starts a backup.

### 4.2 The flow

One body, two hosts: a dialog in Réglages (30 rem), the second screen of the step in onboarding.

```
 Votre clé de secours                                        title
 Vos sauvegardes sont chiffrées. Si vous perdez ce Mac,      two sentences
 cette clé est le seul moyen de les lire…

 ┌───────────────────────────────────────────────┐
 │ AGE-SECRET-KEY-1                              │           font-mono, never reflowed
 │ XXXX XXXX XXXX XXXX XXXX                      │
 │ XXXX XXXX XXXX XXXX XXXX                      │
 │ XXXX XXXX XXXX XXXX XX                        │
 └───────────────────────────────────────────────┘
 [ Imprimer… ]  [ Enregistrer dans un fichier… ]             two secondary buttons, same weight
 Gardez-la en lieu sûr, loin de ce Mac et du dossier de sauvegarde.

 Après confirmation, Harvey n’affichera plus cette clé.      corps-fort
 [ ] J’ai conservé ma clé de secours

                              [ Plus tard ] [ Confirmer ]    dialog only
```

Frames use an obviously fake key (`XXXX` groups), never a real one.

| Moment | Behaviour |
| --- | --- |
| Loading | A skeleton of the block's exact size; buttons and checkbox `aria-disabled`. Nothing before 300 ms |
| Printing | Both buttons `aria-disabled` until the command answers. No « printed » message: Harvey cannot know. |
| Saved to a file | `check` « Clé enregistrée dans le fichier. » under the buttons, announced. Cancel is silent. |
| « Confirmer », not ticked | The dialog stays; « Cochez la case une fois votre clé conservée. » under the checkbox, `role="alert"`, focus on the checkbox |
| « Confirmer », ticked | `confirm_saved`; the dialog closes, focus goes to « Enregistrer dans un fichier… » of the group, « Clé de secours confirmée. » is announced |
| « Plus tard », `Échap`, scrim | Closes; the key leaves the DOM; the state stays « non confirmée » |
| Coming back | Same key, checkbox cleared |
| The key changes meanwhile (imported or replaced in the other window) | On `backup_changed`, the flow asks for the key again. Same text: nothing moves. Another key: it takes the place of the old one, checkbox cleared, « saved » line gone. `recovery_key_already_saved`: the dialog closes; in onboarding, the block gives way to « Clé de secours confirmée. » and « Continuer » sends `complete` |

Errors show under the buttons (§9.3), `role="alert"`; focus stays on the button used. If the key cannot be read, the error
takes the place of the block, print, file and checkbox are absent, and the dialog keeps « Fermer ».

Focus on opening: the title (`tabindex="-1"`). `Tab`: print, file, checkbox, « Plus tard », « Confirmer ». VoiceOver: the block
is a group named « Clé de secours », read line by line on demand, never announced by itself. At 200 % the block keeps its
lines (24 characters wide): it fits both hosts at the minimum window; the buttons stack and the body scrolls.

### 4.3 Printed sheet

A4, black on white whatever the theme, margins 20 mm, Inter for text and the mono font for the key (14 pt). No colour, no
logo needed, no client or firm data. Print CSS shows only this sheet.

1. **Clé de secours Harvey** (title)
2. Cette clé permet de lire vos sauvegardes Harvey sur un autre Mac. Sans elle, personne ne peut les ouvrir, pas même
   Harvey.
3. The key, in a frame, same lines as on screen
4. Imprimée le {date}
5. **Utiliser cette clé sur un autre Mac**: 1. Installez Harvey. 2. Ouvrez Réglages › Sauvegarde, puis « Restaurer… ».
   3. Choisissez votre sauvegarde. 4. Saisissez la clé en entier, première ligne comprise.
6. **Où la conserver**: Dans un coffre ou un dossier fermé à clé, loin de votre Mac. Ne la rangez pas avec vos sauvegardes :
   toute personne qui a les deux peut lire vos données.

### 4.4 Strings

| Key | French |
| --- | --- |
| `settings.backup.key.title` | Clé de secours |
| `settings.backup.key.confirmed.title` / `.body` | Clé conservée le {date} / §4.1 |
| `backup.status.key.title` / `.body` | §2.2, reused |
| `settings.backup.key.unavailable.title` / `.body` | §4.1 |
| `settings.backup.key.refused.body` | §4.1 |
| `backup.key.show` | Afficher la clé… |
| `settings.backup.key.enter` | Saisir ma clé… |
| `settings.backup.key.replace` | Créer une nouvelle clé… |
| `settings.backup.key.replace.title` / `.body` / `.action` | §4.1 |
| `settings.backup.key.imported` | Clé de secours enregistrée. |
| `settings.backup.key.imported_old` | Cette clé servira à lire vos anciennes sauvegardes. |
| `backup.key.title` | Votre clé de secours |
| `backup.key.intro` | Vos sauvegardes sont chiffrées. Si vous perdez ce Mac, cette clé est le seul moyen de les lire : sans elle, elles sont définitivement perdues. |
| `backup.key.block_label` | Clé de secours |
| `backup.key.print` / `.file` | Imprimer… / Enregistrer dans un fichier… |
| `backup.key.file_done` | Clé enregistrée dans le fichier. |
| `backup.key.advice` | Gardez-la en lieu sûr, loin de ce Mac et du dossier de sauvegarde. |
| `backup.key.once` | Après confirmation, Harvey n’affichera plus cette clé. |
| `backup.key.checkbox` | J’ai conservé ma clé de secours |
| `backup.key.checkbox_missing` | Cochez la case une fois votre clé conservée. |
| `backup.key.later` / `.confirm` | Plus tard / Confirmer |
| `backup.key.confirmed` | Clé de secours confirmée. |
| `a11y.close` *(existing)* | Fermer |
| `backup.sheet.title` / `.intro` / `.date` | §4.3, items 1, 2, 4 |
| `backup.sheet.use.title` / `.1` / `.2` / `.3` / `.4` | §4.3, item 5 |
| `backup.sheet.keep.title` / `.body` | §4.3, item 6 |

The exported file keeps its name, « Harvey-cle-de-recuperation.txt » (brief, « Words »).

## 5. Onboarding step « Sauvegarde »

Two screens of one step in the #46 container. « Étape 3 sur 4 » and the circles do not move between them; the `h1` changes,
takes the focus, and the body goes back to the top.

### 5.1 Screen 1: the folder

`h1` « Où enregistrer vos sauvegardes ? ». Intro: « Harvey copie régulièrement vos données, chiffrées, dans le dossier de votre
choix. » Then the option cards of §3.1, or the folder row once chosen, with its notes and the first-backup line (§5.3). Last,
a link button: « J’ai déjà des sauvegardes Harvey », with « Ouvre Réglages › Sauvegarde, pour les restaurer. » under it.

| Action | No folder | Folder set |
| --- | --- | --- |
| Continuer | stays; « Choisissez un dossier, ou passez cette étape. » under the cards, `role="alert"`, focus on the first active card button | screen 2; or `complete` if the key is already confirmed |
| Retour | previous step | previous step, the folder stays |
| Passer cette étape | `skip`, next step | `skip`, next step: the folder stays and backups run |

### 5.2 Screen 2: the key

`h1` « Votre clé de secours » and the body of §4.2, without its footer. One more sentence under the checkbox: « Vous pouvez le
faire plus tard, dans Réglages › Sauvegarde. »

| Action | Effect |
| --- | --- |
| Continuer, ticked | `confirm_saved`, then `complete`. A failure shows in the container's message slot, and « Continuer » retries |
| Continuer, not ticked | the message and focus of §4.2 |
| Retour | screen 1 |
| Passer cette étape | `skip`: the key stays not confirmed, the reminder lists it |

If the key cannot be read, « Continuer » shows the error of §9.3 again and « Passer cette étape » is the way out. `⌘↩` and `⌘[`
do what the buttons do. `↩` is inert (#46 D10).

### 5.3 First backup

One line at the end of the body on both screens, `role="status"`: « Première sauvegarde en cours… » (after 400 ms), then
`check` « Première sauvegarde enregistrée. ». On failure, an attention `Notice`: « La première sauvegarde a échoué », the
sentences of §9.1, and « Réessayer ». For `key_unavailable`, `integrity_failed` and `too_large`, the cause only: their action
names parts of Réglages that are not on this screen. It never blocks « Continuer ». If the failure is about the folder,
screen 1 is one « Retour » away.

### 5.4 Around the step

- **Done, step skipped**: the #46 variant « Presque terminé », row « Sauvegarde », « Réglages › Sauvegarde », « Ouvrir ».
  Nothing new: the main-window banner takes over as soon as the app shows.
- **New-steps prompt**: icon `hard-drive`; the last button of the second screen is « Terminer ».
- **Reminder**: it now shows only when a folder is set and the key is not confirmed, so its current text (« Choisir un dossier
  de sauvegarde ») would be wrong. It changes, see below.
- **Fresh state**: the folder and the key are not in the database, so no `entity_changed` announces them. `backup_changed`
  also refreshes `onboarding_state`, or the reminder would stay after the key is confirmed in Réglages.
- **Restore started from here**: the screen of §8.9 covers the onboarding too. After a success, the onboarding closes, what was
  typed in it is dropped, and the restored `onboarding_state` decides again what opens: the dashboard, the new-steps prompt,
  or the first run.

| Key | French |
| --- | --- |
| `onboarding.backup.folder.title` / `.intro` | §5.1 |
| `onboarding.backup.folder.missing` | Choisissez un dossier, ou passez cette étape. |
| `onboarding.backup.existing` / `.existing_help` | §5.1 |
| `onboarding.backup.key.later` | Vous pouvez le faire plus tard, dans Réglages › Sauvegarde. |
| `onboarding.backup.first.running` / `.done` / `.failed` | §5.3 |
| `onboarding.reminder.step.backup` **(changed)** | Conserver votre clé de secours |
| `onboarding.step.backup.summary` **(changed)** | Choisissez un dossier où Harvey enregistre une copie chiffrée de vos données, puis conservez votre clé de secours. |

## 6. Main-window banner

A full-width strip between the toolbar and the page, outside the scroll, so it stays in view and is not rebuilt on
navigation. Padding 8 × 24 px, bottom hairline, icon 16 px, title in `corps-fort` followed by the body in `corps`, small buttons (28 px)
on the right. No close button.

| `alert` | Tone, icon | Title | Body | Actions |
| --- | --- | --- | --- | --- |
| `integrity_failed` | error, `shield-alert` | Vos données semblent endommagées. | Harvey garde toutes vos anciennes sauvegardes chiffrées. | Ouvrir les réglages |
| `folder_not_set` | attention, `triangle-alert` | Vos données ne sont pas sauvegardées. | Choisissez un dossier pour vos copies chiffrées. | Ouvrir les réglages |
| `folder_unreachable` | attention, `triangle-alert` | Le dossier de sauvegarde est inaccessible. | Rebranchez le disque, puis sauvegardez. / iCloud or local: Vérifiez qu’il existe toujours. | Sauvegarder maintenant, Ouvrir les réglages |
| `stale` | attention, `triangle-alert` | Aucune sauvegarde chiffrée depuis {count} jours. / Aucune sauvegarde chiffrée n’a encore réussi. | the cause (§9.1) if the last attempt failed, else none | Sauvegarder maintenant, Ouvrir les réglages |

- Backing up cannot repair damaged data, and needs a folder: no such button in the first two. It is absent in a stuck write.
- « Sauvegarder maintenant » is secondary, « Ouvrir les réglages » is a ghost button. Alone, the latter is secondary.
- **In progress** (D14): the title stays, the button is replaced by `loader-circle` « Sauvegarde en cours… ». Success: the
  strip turns to the success look for 4 s with « Sauvegarde terminée », then leaves (the #42 maintenance pattern). Failure:
  the strip comes back with the cause; no toast. A scheduled backup changes nothing in the strip until it ends; after a
  success, the strip just leaves.
- **Focus**: when the button is replaced, focus moves to « Ouvrir les réglages »; when the strip leaves while it holds the
  focus, to the page's `h1`. Tab order: toolbar, strip, page.
- **VoiceOver**: `role="region"` named « Alerte de sauvegarde ». A hidden polite live region says title and body when the
  variant changes, not on each page. The icon carries « Attention » (`dashboard.card.warning`, existing).
- **Narrow or large text**: the text wraps first, then the buttons go under it, left-aligned. Nothing truncates.
- **With the dashboard**: the welcome banner and the reminder stay in the page, 24 px below; they are part of the content and
  the strip is not. The no-folder strip and the reminder never speak of the backup together (spec decision 5).
- Hidden in onboarding, in focus mode and behind the restore screen. Nothing shows while the first status loads or if it
  cannot be read: a false alarm would be worse, and the chip says « impossible de charger ».

| Key | French |
| --- | --- |
| `backup.banner.label` | Alerte de sauvegarde |
| `backup.banner.integrity.title` / `.body` | table |
| `backup.banner.no_folder.title` / `.body` | table |
| `backup.banner.unreachable.title` / `.body_external` / `.body` | table |
| `backup.banner.stale.title` / `backup.banner.never.title` | table |
| `backup.banner.failed.title` | La dernière sauvegarde a échoué. |
| `backup.banner.settings` | Ouvrir les réglages |

`backup.now`, `backup.running` and `backup.done` are reused. `dashboard.welcome.settings` has the same text but belongs to the
welcome banner, hence a key of its own.

## 7. Dashboard chip and toasts

### 7.1 Chip

The #45 chip, a button that opens Réglages › Sauvegarde. First match wins:

| When | Tone, icon | Label · value |
| --- | --- | --- |
| `integrity_failed` | warning | Sauvegarde chiffrée · données endommagées |
| `folder_not_set` | warning | Sauvegarde · aucun dossier |
| `folder_unreachable` (shared status query) | warning | Sauvegarde chiffrée · dossier inaccessible |
| `stale`, chosen as in §2.2 | warning | Sauvegarde chiffrée · aucune depuis {count} jours / aucune réussie |
| `last_attempt_failed` | warning | Sauvegarde chiffrée · dernier essai échoué |
| key not confirmed | warning | Sauvegarde chiffrée · clé de secours à conserver |
| no success yet | neutral, `clock` | Sauvegarde chiffrée · première à venir |
| healthy | ok, `check` | Sauvegarde chiffrée · {when} |

`{count}` is that of §2.2, from the shared status query: the dashboard section has no date for a skipped backup, so its
`last_success_at` alone would give another number than the strip.

« Aucun dossier » is the one state without « chiffrée »: there is no backup to describe. Loading and error are those of #45.
`{when}` keeps the short #45 form, not `backup.when.*`: « aujourd’hui 08:12 », « hier 08:12 », « 12 déc. ».

A change is not announced; the strip already speaks. `backup_changed` and `backup_finished` refresh the dashboard section too,
not only the shared status: nothing else announces a confirmed key or a finished attempt.

| Key | French |
| --- | --- |
| `dashboard.backup.title` / `.title_encrypted` | Sauvegarde / Sauvegarde chiffrée |
| `dashboard.backup.integrity` | données endommagées |
| `dashboard.backup.no_folder` | aucun dossier |
| `dashboard.backup.unreachable` | dossier inaccessible |
| `dashboard.backup.stale` / `.never` | aucune depuis {count} jours / aucune réussie |
| `dashboard.backup.failed` | dernier essai échoué |
| `dashboard.backup.key` | clé de secours à conserver |
| `dashboard.backup.first` | première à venir |
| `dashboard.backup.when.today` / `.yesterday` | aujourd’hui {time} / hier {time} |

### 7.2 Toasts (main window)

- **Backup failed**: error toast, 8 s, « La sauvegarde a échoué. {cause} » and the text button « Voir les détails », which
  opens Réglages › Sauvegarde. Shown only when `alert` is `null` once the status was read again: otherwise the strip says it.
- **Restore complete**: success toast, 4 s, « Restauration terminée. », once the dashboard is shown.
- Position: 16 px under the strip while it shows, whatever its height (its text can wrap), so that a toast never covers
  its buttons. Without a visible strip, focus mode and onboarding included: 16 px under the toolbar, as today. A toast on
  screen moves with the strip.
- Action button: the style of « Annuler », under the message and aligned with its text, no countdown bar. « Annuler » does not move. `⌥⌘T` goes to it, as for « Annuler ». VoiceOver: « La
  sauvegarde a échoué. {cause} Voir les détails : ⌥⌘T. »

| Key | French |
| --- | --- |
| `backup.toast.failed` | La sauvegarde a échoué. {cause} |
| `backup.toast.details` | Voir les détails |
| `toast.action.announce` | {message} {action} : {chord}. |
| `backup.toast.restored` | Restauration terminée. |

## 8. Restore wizard

### 8.1 Shell

A modal dialog over Réglages: 34 rem wide *(proposal)*, never more than the window minus 2 rem on each axis. Title and footer
are fixed, the body scrolls (then it is a tab stop). It keeps one height per step, so a changing sentence does not move it.
No « step 2 of 5 »: some steps are often skipped, and the count would lie.

- Footer: « Choisir une autre sauvegarde » (ghost, left) where it applies; « Annuler », then the primary button, on the right.
- `Échap` = « Annuler ». A click on the scrim does nothing: a stray click must not drop a long download.
- « Annuler » calls `backup_restore_cancel` and closes at once. `backup.restore_cancelled` is silent. Focus returns to the
  button that opened the wizard.
- Each step change moves the focus to the title (`tabindex="-1"`), except the key step (its field) and the confirm step
  (« Annuler »). The title is thus read once; nothing else is announced unless said below.
- Closing the settings window cancels too, except while restoring.
- The wizard and its state live above the sections, as the export does (#67): `⌘⇧]` or a `settings_navigate` from the main
  window must not remove it without `backup_restore_cancel`, which deletes the prepared copy (it is not encrypted).

### 8.2 Choose

Title « Restaurer une sauvegarde ». Intro: « Choisissez la sauvegarde à restaurer. Rien ne change avant votre confirmation. »

The body is a radio group with every backup, newest first and preselected, same two lines as in §2.4. « Choisir un fichier… »
(secondary) sits under the list, in the fixed part, on the left of the footer. Primary: « Continuer ». `↑` `↓` select, `↩` is
« Continuer ».

| State | Body | Primary |
| --- | --- | --- |
| Loading | 3 skeleton rows | « Continuer », `aria-disabled` |
| No folder | Aucun dossier de sauvegarde n’est choisi sur ce Mac. Si vous avez un fichier de sauvegarde, choisissez-le. | « Choisir un fichier… » |
| Unreachable | Le dossier de sauvegarde est inaccessible. Rebranchez le disque et réessayez, ou choisissez un fichier. + « Réessayer » | « Choisir un fichier… » |
| Empty | Ce dossier ne contient aucune sauvegarde. Si vous en avez une ailleurs, choisissez son fichier. | « Choisir un fichier… » |

A picked file goes straight to « prepare ». Closing the panel changes nothing. « Restaurer… » on a row skips this step.

### 8.3 Prepare

Title « Préparation de la sauvegarde ». Under it, the date of the backup or the name of the picked file, then one sentence and a
bar. Only « Annuler ».

| Phase | Sentence |
| --- | --- |
| before the first event | Préparation… |
| `download` | Téléchargement depuis iCloud… (`formatPercentBp(pct × 100)` at the right end when known) |
| `decrypt` | Déchiffrement… |
| `check` | Vérification… |
| `migrate` | Mise à jour vers votre version de Harvey… |

- **No flash**: the previous step stays, with its button busy, for 400 ms. Once shown, the screen stays 600 ms at least, and
  a sentence too: a phase that ended meanwhile is skipped.
- The bar is determinate when `pct` is a number, else indeterminate; under reduced motion, a still, half-filled bar with the
  sentence. It never goes back within a phase.
- VoiceOver: a polite region says a phase only if it lasts over 2 s, once. Percentages are read on demand (`progressbar`).

### 8.4 Recovery key

Title « Saisissez votre clé de secours ». The reason depends on the answer of `prepare`:

- `permission_denied { backup_key }`: « Harvey ne trouve pas sur ce Mac la clé de cette sauvegarde. »
- `backup.wrong_key_or_damaged`: « Cette sauvegarde a été chiffrée avec une autre clé, sans doute sur un autre Mac. »

One field, three lines high, mono, label « Clé de secours » (`backup.key.block_label`), help « Recopiez-la en entier, première ligne comprise. Les espaces
et les retours à la ligne ne comptent pas. » Not masked: it must be checked against paper. No autocomplete, spelling or
capital correction. `↩` is « Continuer » (a pasted line break stays harmless). The text is dropped when the step is left.

| Error | Under the field |
| --- | --- |
| empty | `form.required` *(existing)* |
| `backup.recovery_key_invalid` | §9.3; the text stays, focus in the field |
| accepted, then `wrong_key_or_damaged` again | Cette clé n’ouvre pas cette sauvegarde. Vérifiez que c’est la bonne, ou choisissez une autre sauvegarde. Si la clé est la bonne, le fichier est endommagé. |
| accepted, then `permission_denied` again | the error screen « Trousseau » (§8.8): a second key would not help |

« Continuer » is busy during the import, then « prepare » starts again with the same source. Footer: « Choisir une autre
sauvegarde » on the left.

### 8.5 Preview

Title « Sauvegarde du {when} ». The body, in this order:

1. **Warnings**, one attention `Notice` each. Invoices: « {count} factures émises après cette sauvegarde vont disparaître »,
   « Notez-les : vous devrez les saisir à nouveau avec leur numéro d’origine. », then the list (reference, date, label), 5
   rows and « Afficher les {count} factures », which opens the rest in place. Calendar: « {count} éléments d’agenda créés
   après cette sauvegarde », « Ils resteront dans votre agenda, mais Harvey ne les reconnaîtra plus. », same list rule. With an
   empty `items`, only the sentences.
2. **Version**: « Créée avec Harvey {version}. » and, for `will_migrate`, « Elle sera mise à jour pour votre version. »
3. **Contents**, « Cette sauvegarde contient » and a list in this order: `client`, `person`, `company`, `contact_point`. A
   table shows if the catalog has `settings.backup.restore.count.<table>`; every other one is left out, and so is a zero. All
   zero: « Aucune fiche pour le moment. » Each new feature adds its own key.

Footer: « Choisir une autre sauvegarde », « Annuler », « Continuer ». After « Afficher les {count} factures », focus goes to the
first row that appeared.

### 8.6 Confirm

Title « Restaurer cette sauvegarde ? ». Body: « Restaurer remplacera les données actuelles. Une copie de sécurité sera
conservée. » Then « Sauvegarde du {when} », the title of each warning again, and « Le texte en cours de saisie dans la
fenêtre principale sera perdu. » Buttons: « Retour » (ghost, left, to the preview), « Annuler » (focus), « Restaurer »
(destructive). No typed confirmation: the safety copy makes it reversible.

### 8.7 Restoring and done

**Restoring**: title `backup.restoring.title`, indeterminate bar, « Ne quittez pas Harvey. » and, only once
`maintenance_changed { active: true }` has come, « Vous pouvez fermer la fenêtre des réglages. »: before that, the commit can
still be refused (`backup.in_progress` takes 10 s), and only the wizard says so (§11, note 7). No button; `Échap` does nothing,
`⌘W` closes the window. The title is announced once.

**Done**: `circle-check`, title « Restauration terminée », « Vos données sont celles du {when}. Celles d’avant sont conservées
dans une copie de sécurité sur ce Mac. » Then the invoice list again if there was one, under « Factures à saisir à nouveau »,
then the slot of #108 (nothing at all when empty, not even a gap). One primary button, « Fermer ». Focus after it: the
« Restaurer… » button of the status card.

**Restart needed** (very rare): shown as soon as `restart_required` is true, after a restore that succeeded or failed.
`triangle-alert`, title `backup.restart.title`, then the sentence that fits the answer of the commit:

- succeeded: « Vos données ont bien été restaurées, mais Harvey doit redémarrer. Quittez Harvey avec ⌘Q, puis ouvrez-le à
  nouveau. », and the invoice list if there was one: it will not show again;
- failed: « La restauration a échoué et vos données n’ont pas changé, mais Harvey doit redémarrer. Quittez Harvey avec ⌘Q, puis
  ouvrez-le à nouveau. » It replaces the error screen of §8.8: trying again cannot work before a restart.

No button but « Fermer »; focus on the title, read as an alert.

### 8.8 Errors

One screen: `circle-alert`, a title, a sentence, and one way out as the primary button, plus « Fermer » (`a11y.close`, secondary). It takes
the focus on its title and is read as an alert.

| Error | Title | Sentence | Way out |
| --- | --- | --- | --- |
| `not_found` | Sauvegarde introuvable | Le fichier a été déplacé ou supprimé. | Choisir une autre sauvegarde |
| `backup.folder_unreachable` | Dossier inaccessible | Le dossier de sauvegarde ne répond pas. Rebranchez le disque ou vérifiez votre connexion, puis réessayez. | Réessayer |
| `permission_denied`, prepare after a key, import or commit | Accès au Trousseau refusé | Déverrouillez votre session et acceptez la demande d’accès de macOS, puis réessayez. | Réessayer |
| `backup.damaged` | Sauvegarde inutilisable | Ce fichier est endommagé ou n’est pas une sauvegarde Harvey. | Choisir une autre sauvegarde |
| `schema_mismatch` | Harvey doit être mis à jour | Cette sauvegarde provient d’une version plus récente de Harvey. Mettez Harvey à jour, puis recommencez. | Choisir une autre sauvegarde |
| `backup.restore_in_progress` | Restauration déjà en cours | Une autre restauration ou un panneau de fichiers est ouvert. Terminez-le, puis réessayez. | Réessayer |
| `backup.restore_expired` | La préparation a expiré | Par sécurité, Harvey a supprimé la copie préparée. Préparez-la à nouveau. | Préparer à nouveau |
| `export.in_progress` | Un export est en cours | Attendez qu’il se termine, puis réessayez. Vos données n’ont pas changé. | Réessayer |
| `backup.in_progress` | Une sauvegarde est en cours | Attendez qu’elle se termine, puis réessayez. Vos données n’ont pas changé. | Réessayer |
| `backup.safety_copy_failed` | Copie de sécurité impossible | Harvey n’a pas pu conserver vos données actuelles : rien n’a été restauré. Libérez de l’espace sur ce Mac, puis réessayez. | Réessayer |
| `maintenance` | Harvey est en maintenance | Réessayez dans un instant. | Réessayer |
| `storage`, prepare | La préparation a échoué | Vérifiez l’espace libre de ce Mac et votre connexion à iCloud, puis réessayez. | Réessayer |
| `storage`, commit | La restauration a échoué | Vos données n’ont pas changé. Vérifiez l’espace libre de ce Mac, puis réessayez. | Réessayer |
| `internal`, `storage` from import, others | Une erreur est survenue | Vos données n’ont pas changé. Réessayez dans un instant. | Réessayer |

« Réessayer » repeats the call that failed: prepare with the same source, or commit with the same `prepared_id`. After a
failed import it goes back to the key step with an empty field, since the key was dropped (§8.4); `storage` and `internal`
then show « Une erreur est survenue ». « Fermer » and `Échap` call `backup_restore_cancel` like « Annuler »: a failed commit
keeps the prepared copy, which is not encrypted, for up to 30 minutes. « Choisir une autre sauvegarde » calls it too, here and
in the preview. The panel errors of « Choisir un fichier… » show under the list instead, and the step stays.

### 8.9 Main window: « Restauration en cours… »

The look of the opening screen (#40): window background, spinner, `h1` « Restauration en cours… », and « Harvey remplace vos
données par celles de la sauvegarde. Ne quittez pas l’application. » It covers everything, sidebar, toolbar and open dialogs included, which
all become inert. It shows at once and stays 600 ms at least. Open dialogs do not close: after a failure they are still there
with what was typed in them; after a success they go with the rest of the old page.

- Focus on the `h1`, read once. App shortcuts are swallowed, except `⌘,`, `⌘W` and `⌘Q`.
- **Success**: `backup_restored` comes, then `maintenance_changed { active: false }`. The screen leaves at the second, for the
  dashboard (from the onboarding: §5.4), focus on its `h1`, then the toast. No editor saves its pending text after
  `backup_restored`: it could go into the restored data (spec decision 24).
- **Failure**: the maintenance ends without `backup_restored` before it. The same page comes back untouched, focus where it
  was, or on the `h1`. An error toast says « La restauration a échoué. Vos données n’ont pas changé. », whether the settings
  window is open or not: the main window cannot tell, and the wizard may be gone.
- **Restart needed**, as soon as `restart_required` is true, from the event or from `main__maintenance_status` when the window
  opens: `triangle-alert` in place of the spinner, `h1` « Rouvrez Harvey pour terminer », « Harvey doit redémarrer avant de
  pouvoir afficher vos données. Quittez-le, puis ouvrez-le à nouveau. », and the button « Quitter » (`startup.quit`,
  existing). The sentence is true whether the restore succeeded or failed. Focus on the `h1`, `role="alert"`. No toast.
- **End events lost** (rare): `main__maintenance_status`, read every 2 s, says the maintenance is over but not how it
  ended. The app starts afresh on the dashboard, without a toast, and pending texts are dropped: they could go into the
  restored data.
- Reduced motion: a still spinner.

### 8.10 Strings

All under `settings.backup.restore.`, except the last lines, which start with `backup.`.

| Key | French |
| --- | --- |
| `choose.title` / `.intro` | §8.2 |
| `choose.file` | Choisir un fichier… |
| `choose.no_folder` / `.unreachable` / `.empty` | §8.2 |
| `choose.list_label` | Sauvegardes disponibles |
| `continue` | Continuer |
| `back` | Retour |
| `other` | Choisir une autre sauvegarde |
| `prepare.title` / `.start` / `.download` / `.decrypt` / `.check` / `.migrate` | §8.3 |
| `key.title` / `.missing` / `.other_mac` | §8.4 |
| `key.help` | §8.4 |
| `key.wrong` | §8.4 |
| `preview.title` | Sauvegarde du {when} |
| `preview.version` / `.migrate` | §8.5 |
| `preview.contents` / `.empty` | Cette sauvegarde contient / Aucune fiche pour le moment. |
| `count.client.one` / `.other` | {count} client ou prospect / {count} clients et prospects |
| `count.person.one` / `.other` | {count} personne / {count} personnes |
| `count.company.one` / `.other` | {count} société / {count} sociétés |
| `count.contact_point.one` / `.other` | {count} coordonnée / {count} coordonnées |
| `warning.invoices.title.one` | {count} facture émise après cette sauvegarde va disparaître |
| `warning.invoices.title.other` | {count} factures émises après cette sauvegarde vont disparaître |
| `warning.invoices.body` / `.all` | §8.5 / Afficher les {count} factures |
| `warning.calendar.title.one` | {count} élément d’agenda créé après cette sauvegarde |
| `warning.calendar.title.other` | {count} éléments d’agenda créés après cette sauvegarde |
| `warning.calendar.body` / `.all` | §8.5 / Afficher les {count} éléments |
| `confirm.title` / `.body` / `.typing` / `.action` | §8.6 / Restaurer |
| `running.body` | §8.7; the title is `backup.restoring.title` |
| `done.title` / `.body` / `.invoices` | §8.7 |
| `restart.body_done` / `.body_failed` | §8.7 |
| `error.<name>.title` / `.body` | §8.8; `<name>` is the error key without `backup.`, plus `storage_prepare`, `storage_commit`, `keychain`, `unknown` |
| `error.again` | Préparer à nouveau |
| `backup.restoring.title` / `.body` | §8.9 |
| `backup.restart.title` / `.body` | §8.9 |
| `backup.toast.restore_failed` | La restauration a échoué. Vos données n’ont pas changé. |

The `.one` form of the three `.all` links is not needed: they only show above 5.

## 9. Error keys

### 9.1 `BackupFailure`: `backup.failure.<key>.cause` and `.action`

The status card shows both sentences; the strip and the toast show the cause only, since they lead to the card.

| Key | Cause | Action |
| --- | --- | --- |
| `folder_unreachable` | Le dossier de sauvegarde est inaccessible. | Rebranchez le disque ou remettez le dossier à sa place. Sinon, choisissez un autre dossier. |
| `folder_not_writable` | Harvey n’a pas le droit d’écrire dans le dossier de sauvegarde. | Choisissez un autre dossier, ou autorisez l’accès dans les Réglages Système de macOS. |
| `disk_full` | Il n’y a plus assez de place dans le dossier de sauvegarde. | Libérez de l’espace ou choisissez un autre dossier, puis sauvegardez à nouveau. |
| `destination_busy` | Le dossier de sauvegarde est occupé par une autre application ou par iCloud. | Attendez quelques minutes, puis sauvegardez à nouveau. |
| `write_failed` | La copie n’a pas pu être écrite dans le dossier. | Vérifiez que le disque est bien branché, puis sauvegardez à nouveau. |
| `verification_failed` | La copie était incorrecte et Harvey l’a supprimée. | Sauvegardez à nouveau. Si le problème revient, choisissez un autre dossier : le disque est peut-être défaillant. |
| `key_unavailable` | Harvey n’a pas accès à la clé qui chiffre vos sauvegardes. | Rétablissez-la dans « Clé de secours », plus bas. |
| `integrity_failed` | Vos données semblent endommagées. | Exportez vos données, puis restaurez une sauvegarde antérieure au problème. |
| `too_large` | Vos données sont trop volumineuses pour être sauvegardées. | Exportez-les, en bas de cette page, pour en garder une copie. |
| `snapshot_failed` | Harvey n’a pas pu copier vos données sur ce Mac. | Vérifiez l’espace libre de ce Mac, puis sauvegardez à nouveau. |
| `interrupted` | Harvey s’est arrêté pendant la sauvegarde. | Sauvegardez à nouveau. |
| `failed` | Une erreur inattendue est survenue. | Sauvegardez à nouveau. Si le problème revient, redémarrez Harvey. |

### 9.2 Folder panel and « Sauvegarder maintenant »

| Catalog key | French | Way out |
| --- | --- | --- |
| `validation.backup.folder_in_container` | Ce dossier est réservé aux données de Harvey. Choisissez-en un autre. | folder buttons |
| `validation.backup.folder_in_trash` | Ce dossier est dans la Corbeille. Choisissez-en un autre. | folder buttons |
| `validation.backup.folder_not_writable` | Harvey ne peut pas écrire dans ce dossier. Choisissez-en un autre, ou autorisez l’accès dans les Réglages Système de macOS. | folder buttons |
| `validation.backup.folder_not_set` | Choisissez d’abord un dossier de sauvegarde. | folder buttons |
| `validation.backup.folder_unreachable` | Le dossier de sauvegarde est inaccessible. | « Réessayer » (§2.4, §8.2, §8.8) |
| `conflict.backup.save_panel_open` | Un panneau de fichiers est déjà ouvert dans Harvey. Fermez-le, puis réessayez. | same button |
| `conflict.backup.in_progress` | Une sauvegarde est déjà en cours. Attendez qu’elle se termine, puis réessayez. | same button |
| `backup.folder.error` (`storage`) | Le dossier n’a pas pu être enregistré. Réessayez. | same button |

### 9.3 Recovery key

| Catalog key | French | Way out |
| --- | --- | --- |
| `conflict.backup.recovery_key_already_saved` | Cette clé est déjà confirmée : Harvey ne l’affiche plus. Vous pouvez encore l’enregistrer dans un fichier. | « Enregistrer dans un fichier… »; the status is read again |
| `permission_denied.backup_key` | Harvey n’a pas accès à la clé dans le Trousseau de macOS. | Réglages: the third state of §4.1. Onboarding: « Passer cette étape » |
| `conflict.backup.key_present` | La clé de ce Mac est de nouveau accessible : il n’est pas nécessaire d’en créer une autre. | none needed; a backup starts (§4.1) |
| `validation.backup.recovery_key_invalid` | Cette clé n’est pas valide. Vérifiez qu’elle est complète et sans faute de frappe. | the field |
| `backup.key.file_error` (`storage`) | Le fichier n’a pas pu être enregistré. Choisissez un autre emplacement ou imprimez la clé. | both buttons |
| `backup.key.print_error` (`storage`) | L’impression n’a pas pu démarrer. Réessayez, ou enregistrez la clé dans un fichier. | both buttons |

`conflict.backup.save_panel_open` is that of §9.2.

### 9.4 Restore

`backup.wrong_key_or_damaged`: §8.4. `backup.restore_cancelled`: silent, the user asked for it. All others: §8.8. As
`Validation` or `Conflict` they are looked up in the wizard's own strings, not under `validation.*` / `conflict.*`, because they
need a title.

## 10. Every state: accessibility and variants

- **Never colour alone**: each state has its own icon shape and says itself in words. Icons are `aria-hidden`, except the
  strip's and the chip's « Attention ».
- **Keyboard**: all of it, with the visible `--ring`. No new shortcut.
- **Announcements**: a page section never speaks by itself; only the result of a user action, an error (`role="alert"`), a
  step title and the strip do.
- **Larger text**: at 150 % and 200 % the option cards stack, rows put their control under the label, footers wrap with the
  primary button last (the DOM and `Tab` order never change with the width), dialogs scroll their body. Nothing truncates but a folder or file name, on one line, in the middle,
  with its full text in a tooltip.
- **Minimum window** (640 × 460): the wizard's body keeps 12 rem at least at 100 %. At 200 % the title scrolls with the body.
- **Reduced motion**: spinners and bars are still, the strip and the steps change at once.
- **Dark**: tokens only. The printed sheet is always black on white.

## 11. Notes for `lead` and `front`

1. **Two existing strings change** (§5.4): the reminder entry and the step summary.
2. **Onboarding container**: a step must be able to handle « Continuer » and « Retour » itself (two screens, checks before
   `complete`). `StepProps` only has `setPayload` and `setDirty` today.
3. **Toast store**: needs an action other than undo (§7.2).
4. **`SettingRow`**: needs general options rather than a mode for these fields: save without the debounce, a `validate` that
   keeps the entry and shows the message, and an async `beforeSave` where retention asks its confirmation (§3.2, §3.3).
5. **Chip without « chiffrée »** when no folder is set (§7.1): a small exception to spec decision 8, accepted by `lead`.
6. The settings window has no anchor: « Voir les détails » and the onboarding link open the section at its top. This is why
   « Restaurer… » is in the first card.
7. **A commit refused before the maintenance starts** (`backup.in_progress` after 10 s, for example) reaches the wizard only. If
   the user closed the settings window meanwhile, nobody is told. §8.7 limits this by inviting them to close it only once
   the maintenance is on.
8. **Extend what exists**: `Notice` gets an `error` tone (§2.1); buttons on a tinted strip use `ON_TINT_SECONDARY_BUTTON`
   (§6); the progress bar private to `ResultArea.tsx` moves to the kit, with an optional value (§8.3); `LoadingScreen` and
   `ErrorScreen` take their strings, icon and focus target as props (§8.9).

## 12. Frames for `ui`

Where the frames depart from this document in layout or text size, [`README.md`](README.md) › « Departures » wins: `lead` accepted them.

Light and dark for each. Settings 760 × 540 and main window 1 200 unless noted. A « strip » is one frame that holds several
states of the same part.

### Part A: Réglages › Sauvegarde, key flow, printed sheet, onboarding

Page `Settings · Backup`:

1. Section, healthy, top of the page (État, Dossier, Clé)
2. Section, healthy, scrolled (Sauvegardes, Planification, Conservation, Export)
3. Section, no folder: headline and the two option cards
4. Strip: the nine headlines of §2.2, with `stale` with and without a failure, and healthy « unchanged »
5. Status card with two other problems under the headline (unreachable, key not confirmed)
6. Strip: footer at rest, in progress, just finished, stuck write, no folder
7. Strip: folder: option cards, iCloud not available, set (three types), local note, moved note, menu open, error
8. Strip: list: all row states, « Voir les 70 sauvegardes… », loading, empty, unreachable, read error
9. Strip: number field: rest, focus, « Enregistré », invalid, disabled, interval above 48 h
10. Dialog « Garder moins de sauvegardes ? »
11. Strip: key group, four states
12. Dialog « Saisir ma clé », rest and invalid
13. Dialog « Créer une nouvelle clé ? »
14. Key flow dialog, at rest
15. Key flow: strip: loading, saved to a file, ticked, checkbox missing, file error, print error, key not readable
16. Printed sheet, A4 (one frame, no dark version)
17. Section in maintenance
18. Section at 640 × 460, no folder and healthy
19. Section and key flow at 150 % and 200 %

Page `Onboarding`:

20. Screen 1, nothing chosen
21. Screen 1, iCloud not available, and « Continuer » pressed without a folder
22. Screen 1, folder chosen, first backup running
23. Screen 2, at rest, first backup saved
24. (none: the missing checkbox is in frame 15)
25. Screen 2, first backup failed
26. Screen 2, key not readable
27. Done, « Sauvegarde » skipped
28. New-steps prompt with « Sauvegarde »
29. Screens 1 and 2 at 640 px of content, 150 % and 200 %

### Part B: banner, chip, toasts, wizard, restore screen

Page `Dashboard`:

30. Banner, no folder, over the dashboard with the welcome banner
31. Banner, `stale`, with the reminder (key not confirmed)
32. Strip: every banner variant, in progress, success
33. Banner on another page (Clients), and in a 960 px window with wrapped text; 200 %
34. Strip: the eight chip states, focus ring
35. Toasts: backup failed with « Voir les détails », restore complete, restore failed
36. (none: the reminder is in frame 31)

Page `Settings · Backup`, wizard over the section:

37. Choose, list of 70, newest selected
38. Strip: choose: loading, no folder, unreachable, empty, panel error
39. Prepare, download with a percentage
40. Strip: prepare: unknown percentage, decrypt, check, update, reduced motion
41. Recovery key, backup from another Mac
42. Strip: recovery key: key missing, invalid, wrong key, busy
43. Preview, no warning (M1)
44. Preview, older backup
45. Preview, 3 invoices and 2 calendar items
46. Preview, 24 invoices, folded and unfolded
47. Confirm, without and with warnings
48. Restoring
49. Done (M1), done with the invoice list and the #108 slot outlined, and « Rouvrez Harvey pour terminer » after a success and a failure
50. Error screen (`schema_mismatch`), full frame
51. Strip: the other thirteen errors of §8.8
52. Choose, preview with warnings and confirm at 640 × 460
53. Choose, key and preview at 150 % and 200 %

Page `App shell`:

54. « Restauration en cours… », 1 200
55. « Rouvrez Harvey pour terminer », 1 200

New masters for `Components`, with prefixes that exist: `Control / Number with unit`, `Settings / Option card`,
`Settings / Backup row`, `Toast / Action`, `Window / Alert strip`, `Window / Wizard`, `Control / Progress` (determinate, indeterminate).
