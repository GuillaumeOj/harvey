# Contract: page objects and test ids (#61)

`front` writes them (task 1), both specs use them. Base: the harness of #68 (`e2e/helpers/`, `e2e/support/selectors.ts`),
now on `main`. Task 1 is done and this file matches its code. If a signature has to change again, `front` updates this
file in the same commit: it is what `back` reads.

## Test ids (`ui/`)

| Test id | Element | Read with it |
|---|---|---|
| `kanban-column` | the column's root (`kanban/Column.tsx`) | its `h2`: « Contacté, 1 prospect », « Converti, colonne de conversion » |
| `kanban-card` | the card's `li` (`kanban/Column.tsx`) | the name it shows; `aria-busy` inside it while a move is pending |
| `toast` | the toast's `li` (`toast/Toaster.tsx`) | `data-toast-kind`, already there: `success`, `error`, `info`, `undo` |

The card lifted by a drag has no test id: it is not a card of the board.

## Page objects (`e2e/helpers/pages/`)

Every function waits for its result on screen before it returns. Labels come from `label(key)`. Status and role names
are data of the app, passed in French.

```ts
// sidebar.ts: goToPersons and goToCompanies of contacts.ts use it
type Page = "nav.dashboard" | "nav.personnes" | "nav.societes" | "nav.clients" | "nav.prospects";
goTo(page: Page): Promise<void>;                            // clicks the link, waits for the page's h1

// data-table.ts
rowShown(name: string, cells?: readonly string[]): Promise<void>; // the row with this name shows each of these texts
rowGone(name: string): Promise<void>;                       // once the table has loaded
openRow(name: string): Promise<void>;                       // ends on the record's page

// record-page.ts
recordPageShown(section?: "personnes" | "societes" | "clients"): Promise<string>; // the record's id, once it is read

// quick-create.ts: the modal on screen
modalShown(title: string): Promise<void>;
submitModal(button: string): Promise<void>;                 // clicks; does not wait for the modal to close
modalClosed(title: string): Promise<void>;
modalButton(name: string): string;                          // its selector, in the modal only
cancelModal(title: string): Promise<void>;                  // answers « Abandonner la saisie ? » if it is asked
fieldError(field: string): Promise<string>;                 // the message under a field

// fields.ts: as `fill` of ui.ts, in the modal on screen, or on the page when there is none
chooseOption(field: string, option: string): Promise<void>; // a list (Radix Select)
searchAndChoose(field: string, text: string, option: string): Promise<void>; // a search field (Combobox)

// toasts.ts
toastShown(kind: "success" | "error" | "info" | "undo", message: string): Promise<void>;

// contacts.ts (from #68), extended
createCompany(name: string, options?: { siren?: string }): Promise<string>;
openPerson(person: Person): Promise<void>;
openCompany(name: string): Promise<void>;

// affiliations.ts: on a person's or a company's page
addAffiliation(a: { other: string; role: string; startDate?: string }): Promise<void>; // date as typed: 01/03/2024
affiliationShown(a: { other: string; role: string; period?: string }): Promise<void>;

// client-record.ts
makeClient(o: { vatNumber: string }): Promise<string>;      // from a company's page; ends on the client's page; its id
createProspectWithNewPerson(person: Person): Promise<string>;
clientRecordShown(stage: "client" | "prospect", status: string): Promise<void>; // « Fiche client » of a contact's page
recordStatusShown(stage: "client" | "prospect", status: string): Promise<void>; // on /clients/$id
changeRecordStatus(status: string): Promise<void>;          // and waits until it is saved; not for « Perdu », which opens a dialog
convertedOn(): Promise<string>;                             // the text of « Converti le », as 30/12/2026
openConversion(): Promise<void>;                            // « Convertir en client », which opens the billing dialog
billingSirenShown(siren: string): Promise<void>;           // in that dialog, the SIREN without spaces

// kanban.ts
showBoard(): Promise<void>;
showTable(): Promise<void>;
cardIn(name: string, status: string): Promise<void>;        // in that column, no move pending
cardGone(name: string): Promise<void>;
dragCard(name: string, status: string): Promise<void>;      // pointer down, moves, up; returns after the release
moveCardByMenu(name: string, status: string): Promise<void>; // « Déplacer vers… »
```

`dragCard` scrolls the board until the card and the target column are both in the window, goes past the 4 px of
`DRAG_THRESHOLD_PX` in a first move, and releases only once the column shows its drop strip (« Déposer ici »,
« Déposer pour convertir en client », « Déposer pour marquer comme perdu »): that text is the proof that the board
follows the pointer. It throws when the two do not fit in the window, when something covers the card for more than 10 s,
or when the column does not take the card, and it always releases the button.

Names: a card and a record's page say « Éléonore Test »; the rows of a list say « Test Éléonore » (`rowShown`, `openRow`,
`rowGone`). `other` of an affiliation is the name of the page. `period` is the text on screen, with the date as
dd/mm/yyyy: `label("contacts.affiliation.since", { date: "01/03/2024" })`, « Depuis le 01/03/2024 ».

A modal can have a field or a button of the same name as the page behind it (« Nom », « SIREN », « N° de TVA »): in a
modal, `fill`, `fieldValue`, `chooseOption`, `searchAndChoose` and `fieldError` find the modal's field; for its buttons, use `submitModal`,
not `press`.

`toastShown` is called right after the action: a toast goes after 4 s (8 s for an error or one with a button).

## Log (`e2e/helpers/app-log.ts`)

`namesInLog(names: readonly string[]): Promise<string[]>` gives those of `names` that the `app.log` of the spec holds, case
and accents aside: `expect(await namesInLog(["Éléonore", "Dupré"])).toEqual([])`. Give each distinctive word alone.

## IPC (`e2e/helpers/ipc.ts`, `clients.ts`)

`refusalOf(command, args)` stays. New: `invoke<T>(command, args): Promise<T>`, which throws with the `AppError` in its
message. `createClient` returns the new id.

Commands used (they exist, no change in `crates/`):

| Command | Arguments (camelCase, as in `ui/src/bindings.ts`) | Use |
|---|---|---|
| `person_create`, `company_create` | `input` | contacts of prospects 2 and 3 |
| `client_create` | `input`: `stage: "prospect"`, and `person_id` or `company_id` | prospects 2 and 3 |
| `client_get` | `id` | `updated_at` for the next call |
| `client_update` | `id`, `patch`: `billing_siren`, `billing_vat_number`; `expectedUpdatedAt` | decision 5, step 2 |
| `prospect_convert` | `id`, `prospectStatusId: null`, `expectedUpdatedAt: null` | first conversion « elsewhere »; refusal on the converted one |

Refusal: `{ "kind": "conflict", "key": "client.already_converted" }`. The server checks it before the version, so a stale
`expectedUpdatedAt` does not change the answer. Before the last submit, the spec waits until the page behind the dialog
shows the client, then until the dialog shows the saved SIREN: the form then has the stored version. The window learns of
the writes by a poll, which can fall between the two, so the SIREN alone is not enough.

## Driver facts (plugin 1.5.1, read in its sources)

- Click is `element.click()`: no `pointerdown`. A Radix `DropdownMenu` trigger opens by a key instead (`pressKey`).
  A `Select` trigger opens by both; `chooseOption` sends the key. Their items accept the click. The « … » of a kanban card is a plain `onClick`: a click opens it.
- `browser.action("pointer")` dispatches `PointerEvent`s (`pointerId: 1`, right `buttons`) on `elementFromPoint`, so the
  coordinates must be in the window. An `origin` element means its centre, and scrolls it
  there. Coordinates are whole numbers. A button stays down from one `perform(true)` to the next under one pointer `id`.
- Keys are dispatched too: a `keydown` handler sees them, the browser's default action does not happen.

## Data

| What | Value |
|---|---|
| Path 2 company | « Atelier Test Dupré », SIREN `123456782`, VAT `FR11123456782` |
| Path 2 person | « Éléonore Test » |
| Path 3 company converted twice | SIREN `987654324`, VAT `FR14987654324` |

Every name is invented and has a word unlikely in a log, for the check on `app.log` (`currentApp().artifactsDir`).
