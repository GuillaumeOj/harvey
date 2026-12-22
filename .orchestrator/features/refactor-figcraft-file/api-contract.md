# Contract: `scripts/check-design-file.ts`

Shared by back (writes the check) and front (makes the file pass it). The names and tables are those of `spec.md`, sections 3 and 4.

## Command

```text
bun scripts/check-design-file.ts <path to a .figcraft file>
```

- Reads only. A `.figcraft` file is a zip holding `document.json` (about 70 MB) and `images/`.
- Prints one line per problem: `error|warning  <rule>  <page> › <layer name> (<id>)  <message>`, then a count.
- Exit code: 0 without errors (warnings allowed), 1 with errors, 2 when the file cannot be read.
- No path argument: usage, exit 2. The Drive path is not hard-coded, since it holds an account name.

## Document shape used

- `pages`: ordered page ids. `nodes`: object from id (string) to layer, with `id`, `name`, `type`, `parent`, `children`, `transform`
  (`[a, b, c, d, x, y]`, absent at the origin), `width`, `height`. An instance has `component`, the id of its master.
- Types that matter: `page`, `section`, `frame`, `component`, `componentSet`, `instance`.
- A divider is a page without children whose name starts with `-`. Ours are named `--- <Group>`.

## Rules

| Rule | Level | Check |
| --- | --- | --- |
| `page-order` | error | The known pages and dividers are present, once each, in the order of section 3 |
| `page-unknown` | warning | A page is not in the list: add it to the list and to `docs/design-file.md`. It must still be inside a group |
| `page-name` | error | A page name contains an issue number (`#12`) |
| `master-place` | error | A `component` or `componentSet` is outside the Components page |
| `master-section` | error | A master is not in the section of its prefix, or its prefix is unknown |
| `instance-link` | error | An instance points to a layer that does not exist or is not a component |
| `loose-frame` | error | On a page of the Main window, Editor, Settings window or Onboarding group, or on UI kit, a top-level layer is not a section |
| `overlap` | error | Two top-level layers of a page overlap, or two frames directly inside one section |
| `theme-pair` | warning | In those same pages, a frame ending in `light` has no `dark` twin in its section, or the reverse (any case, after a space, `-`, `/` or `·`) |

The ordered page list and the prefix table are constants at the top of the script, so adding a page is a one-line change.

## Tests

`scripts/check-design-file.test.ts`, with small documents built in the test: one valid document, and one failing case per rule. The real file is never a fixture.
