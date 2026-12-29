import { FOCUS_RING } from "@/lib/controlClasses";

/**
 * Button looks of the kit (design/README.md): `Button`'s `outline` variant is the secondary button, the focus ring is
 * the shell's outline, never shadcn's ring. Pass them as `className` of `<Button>` (merged by `cn`).
 */
// The frames' button: 32 px (`--coque-controle`) and 12 px of padding, whatever size class `Button` brings (merged by `cn`).
const BASE = `h-(--coque-controle) gap-2 rounded-(--rayon-petit) px-3 shadow-none focus-visible:ring-0 ${FOCUS_RING}`;
export const PRIMARY_BUTTON = `${BASE} bg-primary text-primary-foreground hover:bg-primary/90`;
export const SECONDARY_BUTTON = `${BASE} border-input bg-card text-foreground aria-disabled:opacity-50 hover:bg-surface-separateur dark:bg-card dark:hover:bg-surface-separateur`;
export const DESTRUCTIVE_BUTTON = `${BASE} bg-destructive text-primary-foreground hover:bg-destructive/90 dark:bg-destructive`;
/** « Annuler » in a toast, « Tout effacer »: a text button. */
export const TEXT_BUTTON = `h-[1.5rem] rounded-(--rayon-petit) px-1 corps-fort text-primary hover:underline ${FOCUS_RING}`;
/** « Désélectionner »: no box until hovered. */
export const GHOST_BUTTON = `${BASE} text-foreground hover:bg-surface-separateur dark:hover:bg-surface-separateur`;
/**
 * The secondary button on a tinted fill (`--statut-*-fond`), as a plain `<button>`: the kit's hover does not show
 * there, so it hovers to `--marque-accent-teinte` (ui-notes #52).
 */
export const ON_TINT_SECONDARY_BUTTON = `${BASE} inline-flex shrink-0 items-center justify-center border border-surface-bordure-controle bg-card corps-fort text-foreground hover:bg-marque-accent-teinte`;
/** Lets a button's label wrap in large text; merge after a look above. */
export const WRAPPING_BUTTON = "h-auto min-h-(--coque-controle) max-w-full py-[0.375rem] whitespace-normal";
