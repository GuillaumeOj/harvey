# Design review of the built numbering screens (#72)

Review by `ui` of the integration branch at `dfbd9be5`, against the frames the user validated on 2027-01-01.

**Result: three points must be fixed before the pull request.** M1 and M2 are differences with the frames, each a change
of classes on one element. M3 is a loss of unsaved changes, found while reading the code. Seven findings are minor.
Every difference listed in `built-differences.md` is accepted.

How: the real components, built with Vite and a fake engine, in headless Chromium at ×2, each next to its PNG. All the
frames were compared in light and dark. The states of 07 to 10 were rendered one by one, except the two listed at the
end. Sizes are in px at 100 %.

## Must fix before the pull request

| # | Frame | File | The frame shows | Built | Should be |
| --- | --- | --- | --- | --- | --- |
| M1 | 13, light and dark | `ui/src/settings/numbering/PatternEditor.tsx` | « Modèle » disabled: card fill and control border, at 50 % | A grey fill without a border: `:read-only` of the kit `Input` also matches a disabled field. « Prochain numéro », just below, is right | Add `disabled:border-input disabled:bg-card` to its `Input`, as `NextNumberCard.tsx` does |
| M2 | 16a to 17b, keyboard focus on a row (component `Onboarding / Preset row`; README « Row of the step ») | `ui/src/features/onboarding/steps/Numbering.tsx`, `PresetRow` | The same focus as a card: a 2 px ring, 2 px outside the border (09) | The ring touches the border (offset 0). On the selected row, the green ring and the 2 px accent border read as one thick line | Add `has-focus-visible:outline-offset-2` |
| M3 | 12a, 12b (`numbering-ux.md` §6: a section asked for by the main window) | `ui/src/settings/SettingsApp.tsx` | The question before unsaved changes are dropped | The changes can go without the question: see below | The section on screen is held while it has unsaved changes |

M1 and M2 were tried on a copy and rendered: the field and the ring then follow the frames.

**M3.** Until a section is picked in this window, the one on screen follows the stored value
(`picked ?? stored.data`). The main window's request stores its section first, then sends `settings_navigate`
(`settings_window.rs`, `open`). If the setting is read again in between, « Numérotation » is replaced and its draft is
lost. To fix it, pick the section on screen as soon as it holds changes, in `SettingsApp`:

```tsx
const holdSection = useEffectEvent(() => setPicked(selected.id));
useEffect(() => {
  if (holdsClose) holdSection();
}, [holdsClose]);
```

A test of `leaveGuard.test.tsx` can cover it: change the format, make `settings_get` answer `general`, invalidate the
`settings` query, and expect « Numérotation » with its draft. Written that way, it failed on the code as it is and passed
with these lines. The timing was not reproduced in the real app.

## Minor

They can wait. The first three are also changes of classes.

| # | Frame | File | The frame shows | Built | Should be |
| --- | --- | --- | --- | --- | --- |
| m1 | 01b to 06, 10, 13 | `NextNumberCard.tsx` | 8 between the field and the line under it (reference, reason or error) | 12 (`gap-3` of the card) | 8 |
| m2 | 16a to 16d, 19b | `steps/Numbering.tsx`, `PresetRow` | About 2 between the name and its line; name and example on one baseline | No gap; the name is about 1 lower than the example | `mt-0.5` on the line, name and example aligned on the baseline |
| m3 | 15d | `PatternEditor.tsx` | At 200 %, the chip « Année courte » on two lines keeps some space above and below | The two lines touch the border | A vertical padding, such as `py-1` |
| m4 | 10, pointer on a disabled « Appliquer » (not drawn) | `ui-kit/buttons.ts`, `SECONDARY_BUTTON` | – | The button is `aria-disabled`, so it still takes the hover fill and the accent text, at 50 % | No hover when `aria-disabled`. Shared by the kit: a separate change is fine |
| m5 | 09, width at 8 or 1 (not drawn) | `WidthStepper.tsx` | – | « + » at 8 and « − » at 1 do nothing but look enabled | That icon at 50 %, without dimming it twice when the whole stepper is disabled |
| m6 | 05, 09 « No single number » | `WidthStepper.tsx` | « – » | Chromium's accessibility tree gives the spinbutton the value 0, outside 1 to 8. The reason is in its description | `aria-valuetext` with words for « no value ». Check with VoiceOver first |
| m7 | 12a at 640 × 460 and 200 % (not drawn) | kit `ConfirmDialog` | – | The three stacked buttons leave room for the title only: the sentence is reached by scrolling (the area takes the keyboard focus). Fine at 150 %, and at 200 % in 760 × 540 | Nothing for this pull request: §8 asks for visible buttons and a text that scrolls |

## The differences listed by `front`

| Frame | Difference | Verdict |
| --- | --- | --- |
| 04, 05, 07, 08, 10 | Thinner stroke of the small icons | Accepted. The 16 px icons are thinner too, as across the app |
| 06, 15b, 15d | Long pattern clipped without « … » | Accepted. It is a text field |
| 14a | Round ends of the skeleton bars | Accepted. The README asks for `SkeletonRow`. Same in 07 « First load » |
| 11, 12a, 12b | 16 between the text and the buttons | Accepted. Spacing of the kit, and the better one: the frames left a hole |
| 10 « Just applied » | Focus ring on the field | Accepted. §5 sends the focus there |
| 10, not drawn | Failed preview of a typed number: error and « Réessayer » | Accepted. Same layout as the failed call of 07 |
| 11, not drawn | DUPONT sentence with `{CLIENT}` | Accepted, from §5. Not rendered in this review |
| 11, not drawn | « Appliquer » disabled when maintenance begins under the dialog | Accepted, from §8. Not rendered in this review |
| 12a, not drawn | Becomes 12b when maintenance begins under the dialog | Accepted: « Enregistrer » would be refused. Not rendered in this review |
| 17a, 17b | Padding and gaps do not grow with the text | Accepted. Nothing overlaps or is cut, and more fits on the screen |
| 16d | The sentence depends on the error | Accepted. With a storage error it is the sentence of the frame |

## Other differences, accepted

| Frame | Built | Why |
| --- | --- | --- |
| 15a to 15d | The two text fields grow with the text | **Better than the frames**, which kept them too low |
| 01b to 06, 13 | The content of a card starts 1 further in; the pencil of « Personnalisé » is about 1 lower | The border takes its room. Not visible in use |
| All of Réglages | No 2 px gap between the rows of the sidebar | Existing sidebar, which the frames drew differently |
| 13 | Padding of the maintenance banner: 12, 16 in the frame | Existing banner |
| 11, 12a, 12b | Even padding of 24; the ring of « Annuler » is 2 outside its border | Kit dialog and `FOCUS_RING` |
| 14b | The block sits lower, its icon is thicker, « Réessayer » is 36 high | Shared error state |
| 16a to 19b | The footer buttons are about 3 higher; icon strokes differ | Container of #46, which the README leaves unchanged |
| 16b, 16c | « Votre format actuel » is a few px taller | Line height of `corps`, and the 24 px text button |

## Checked, nothing to report

- **Dark**: fills, borders, error, warning, selected, hovered and disabled colours follow the frames, 04 to 08 and 13
  included.
- **Hover and focus**: cards, chips and stepper are those of 09. Apart from M2, every control reached with `Tab` has its
  ring.
- **Keyboard**: the `Tab` order of §8; arrows, `Espace` and `↩` on the cards; arrows, `Home`, `End` and `↩` on the chips,
  then focus in the field; arrows, `Home` and `End` on the stepper, which stops at 1 and 8; `⌘S` in the field; `↩` in the
  number field opens the confirmation; `⌘↩` in the onboarding step.
- **Dialogs**: 11 and 12a open on « Annuler » with its ring. `Échap` goes back to « Appliquer », or to the
  « Numérotation » tab. After « Annuler les modifications », the focus is on the selected card.
- **Minimum window**: Réglages at 640 × 460 and the onboarding at 960 × 640, at 100, 150 and 200 %: no sideways scrolling,
  and the buttons of the dialogs stay visible.
- **Names and roles**, in Chromium's accessibility tree: those of §9 for the cards, the spoken pattern, the toolbar, the
  preview region, the confirmation (11) and the onboarding rows. Errors and reasons are in the descriptions.

## Not checked

- **WebKit**: nothing was seen in the real app on a Mac. Radios, the select, the focus after a click and the monospace
  font are the first things to look at there.
- **VoiceOver**: only the accessibility tree was read. What is spoken, and when (the announcements of §9), was not heard.
- The window itself: title bar, traffic lights, vibrancy. The dashboard behind 19a did not render with the fake engine;
  only the dialog was compared.
- Larger text was simulated with the root font size, not with the setting of macOS.
- The real engine: its answers, delays and error texts were faked.
- States of 09 not rendered alone: a disabled chip and a disabled stepper were seen only inside 13 and 05.
