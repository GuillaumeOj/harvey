# ADR-006 evidence: licences of the packages the spike adds

Every package that the BlockNote spike (#29) adds to `bun.lock`, direct and transitive: the diff of the package sets
of `bun.lock` between the integration branch before the change and after it. The licence is read from each installed
`package.json`. *Size* is the unpacked size on disk (what `bun install` writes), not what ships in a bundle.

**88 packages: 82 MIT, 4 MPL-2.0 (the four `@blocknote/*`), 2 ISC.** No GPL, AGPL, commercial or
unknown licence. No `@blocknote/xl-*` package (guarded by `ui/spike/xl-guard.test.ts`). Total unpacked size about 77 MB.

## Notes

- **Direct (devDependencies, exact pins):** `@blocknote/core`, `@blocknote/react`, `@blocknote/shadcn`,
  `@blocknote/code-block` 0.57.0, plus `prosemirror-model`, `prosemirror-state`, `prosemirror-transform`, `prosemirror-view`.
  The spike's guards import those four directly. They pin the versions BlockNote already resolves, so they add no extra
  copy (bun's isolated install does not let `ui` import a transitive dependency).
- **Duplicates of packages the app already uses:** `@blocknote/shadcn` depends on `lucide-react@^0.525` and
  `tailwind-merge@^2.6`; the app pins `lucide-react` 1.82.0 and `tailwind-merge` 3.7.1. Both copies are installed:
  `lucide-react` 0.525.0 (33 194 kB unpacked; tree-shaken in the bundle) and `tailwind-merge` 2.6.2 (697 kB).
  #50 should check whether a later `@blocknote/shadcn` follows the current majors.
- **Peers not installed:** `@blocknote/core` declares `yjs`, `@y/y`, `y-protocols`, `@y/protocols`, `y-prosemirror` and
  `@y/prosemirror` as peer dependencies (collaboration). bun did not install them, the spike does not import them, and
  `vite build --mode spike` succeeds without them. They stay out until collaboration is on the roadmap.
- **Largest:** `lucide-react` (33 194 kB), `@base-ui/react` (10 134 kB, used by the shadcn variant), `@shikijs/langs-precompiled` (8 334 kB,
  syntax highlighting grammars, loaded as separate chunks on demand).

## Packages

| Package | Version | Licence | Size (kB) | Direct |
| --- | --- | --- | ---: | --- |
| `@base-ui/react` | 1.9.0 | MIT | 10 134 | — |
| `@base-ui/utils` | 0.5.0 | MIT | 312 | — |
| `@blocknote/code-block` | 0.57.0 | MPL-2.0 | 41 | yes |
| `@blocknote/core` | 0.57.0 | MPL-2.0 | 4 813 | yes |
| `@blocknote/react` | 0.57.0 | MPL-2.0 | 996 | yes |
| `@blocknote/shadcn` | 0.57.0 | MPL-2.0 | 258 | yes |
| `@floating-ui/core` | 1.8.0 | MIT | 213 | — |
| `@floating-ui/dom` | 1.8.0 | MIT | 170 | — |
| `@floating-ui/react-dom` | 2.1.9 | MIT | 62 | — |
| `@floating-ui/react` | 0.27.20 | MIT | 912 | — |
| `@floating-ui/utils` | 0.2.12 | MIT | 65 | — |
| `@handlewithcare/prosemirror-inputrules` | 0.1.4 | MIT | 19 | — |
| `@shikijs/core` | 4.6.0 | MIT | 63 | — |
| `@shikijs/engine-javascript` | 4.6.0 | MIT | 12 | — |
| `@shikijs/langs-precompiled` | 4.6.0 | MIT | 8 334 | — |
| `@shikijs/primitive` | 4.6.0 | MIT | 38 | — |
| `@shikijs/themes` | 4.6.0 | MIT | 1 450 | — |
| `@shikijs/types` | 4.6.0 | MIT | 30 | — |
| `@shikijs/vscode-textmate` | 10.1.0 | MIT | 127 | — |
| `@tiptap/core` | 3.35.1 | MIT | 3 265 | — |
| `@tiptap/extension-bold` | 3.35.1 | MIT | 26 | — |
| `@tiptap/extension-bubble-menu` | 3.35.1 | MIT | 139 | — |
| `@tiptap/extension-code` | 3.35.1 | MIT | 37 | — |
| `@tiptap/extension-floating-menu` | 3.35.1 | MIT | 117 | — |
| `@tiptap/extension-italic` | 3.35.1 | MIT | 25 | — |
| `@tiptap/extension-strike` | 3.35.1 | MIT | 21 | — |
| `@tiptap/extension-text` | 3.35.1 | MIT | 7 | — |
| `@tiptap/extension-underline` | 3.35.1 | MIT | 23 | — |
| `@tiptap/extensions` | 3.35.1 | MIT | 411 | — |
| `@tiptap/pm` | 3.35.1 | MIT | 14 | — |
| `@tiptap/react` | 3.35.1 | MIT | 576 | — |
| `@types/hast` | 3.0.5 | MIT | 34 | — |
| `@types/mdast` | 4.0.4 | MIT | 29 | — |
| `@types/unist` | 3.0.3 | MIT | 6 | — |
| `@types/use-sync-external-store` | 0.0.6 | MIT | 3 | — |
| `@types/use-sync-external-store` | 1.5.0 | MIT | 4 | — |
| `@ungap/structured-clone` | 1.4.0 | ISC | 29 | — |
| `ccount` | 2.0.1 | MIT | 7 | — |
| `character-entities-html4` | 2.1.0 | MIT | 11 | — |
| `comma-separated-tokens` | 2.0.3 | MIT | 10 | — |
| `fast-deep-equal` | 3.1.3 | MIT | 13 | — |
| `fast-equals` | 5.4.6 | MIT | 331 | — |
| `frimousse` | 0.4.0 | MIT | 289 | — |
| `hast-util-to-html` | 9.0.7 | MIT | 71 | — |
| `hast-util-whitespace` | 3.0.0 | MIT | 12 | — |
| `html-void-elements` | 3.0.0 | MIT | 7 | — |
| `lib0` | 1.0.0-rc.36 | MIT | 985 | — |
| `lucide-react` | 0.525.0 | ISC | 33 194 | — |
| `mdast-util-to-hast` | 13.2.2 | MIT | 129 | — |
| `oniguruma-parser` | 0.12.2 | MIT | 648 | — |
| `oniguruma-to-es` | 4.3.6 | MIT | 974 | — |
| `orderedmap` | 2.1.1 | MIT | 14 | — |
| `property-information` | 7.2.0 | MIT | 119 | — |
| `prosemirror-changeset` | 2.4.6 | MIT | 127 | — |
| `prosemirror-commands` | 1.7.2 | MIT | 130 | — |
| `prosemirror-dropcursor` | 1.8.4 | MIT | 35 | — |
| `prosemirror-gapcursor` | 1.4.1 | MIT | 41 | — |
| `prosemirror-highlight` | 0.15.3 | MIT | 54 | — |
| `prosemirror-history` | 1.5.2 | MIT | 69 | — |
| `prosemirror-inputrules` | 1.7.0 | MIT | 51 | — |
| `prosemirror-keymap` | 1.2.3 | MIT | 26 | — |
| `prosemirror-model` | 1.25.13 | MIT | 518 | yes |
| `prosemirror-schema-list` | 1.6.1 | MIT | 56 | — |
| `prosemirror-state` | 1.4.4 | MIT | 180 | yes |
| `prosemirror-tables` | 1.8.5 | MIT | 447 | — |
| `prosemirror-transform` | 1.12.7 | MIT | 327 | yes |
| `prosemirror-view` | 1.44.0 | MIT | 895 | yes |
| `regex-recursion` | 6.0.2 | MIT | 53 | — |
| `regex-utilities` | 2.3.0 | MIT | 15 | — |
| `regex` | 6.1.0 | MIT | 547 | — |
| `reselect` | 5.3.0 | MIT | 649 | — |
| `rope-sequence` | 1.3.4 | MIT | 27 | — |
| `space-separated-tokens` | 2.0.2 | MIT | 8 | — |
| `stringify-entities` | 4.0.5 | MIT | 31 | — |
| `tabbable` | 6.5.2 | MIT | 377 | — |
| `tailwind-merge` | 2.6.2 | MIT | 697 | — |
| `trim-lines` | 3.0.1 | MIT | 7 | — |
| `unist-util-is` | 6.0.1 | MIT | 31 | — |
| `unist-util-position` | 5.0.0 | MIT | 12 | — |
| `unist-util-stringify-position` | 4.0.0 | MIT | 13 | — |
| `unist-util-visit-parents` | 6.1.0 | MIT | 61 | — |
| `unist-util-visit` | 5.2.0 | MIT | 35 | — |
| `use-sync-external-store` | 1.6.0 | MIT | 28 | — |
| `use-sync-external-store` | 1.7.0 | MIT | 28 | — |
| `vfile-message` | 4.0.4 | MIT | 45 | — |
| `vfile` | 6.0.3 | MIT | 119 | — |
| `w3c-keyname` | 2.2.8 | MIT | 8 | — |
| `zwitch` | 2.0.4 | MIT | 13 | — |
