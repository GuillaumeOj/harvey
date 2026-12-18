import { FOCUS_RING } from "@/lib/controlClasses";

/**
 * Button looks of the kit (design/README.md): `Button`'s `outline` variant is the secondary button, the focus ring is
 * the shell's outline, never shadcn's ring. Pass them as `className` of `<Button>` (merged by `cn`).
 */
const BASE = `shadow-none focus-visible:ring-0 ${FOCUS_RING}`;
export const PRIMARY_BUTTON = `${BASE} bg-primary text-primary-foreground hover:bg-primary/90`;
export const SECONDARY_BUTTON = `${BASE} border-input bg-card text-foreground aria-disabled:opacity-50 hover:bg-surface-separateur dark:bg-card dark:hover:bg-surface-separateur`;
export const DESTRUCTIVE_BUTTON = `${BASE} bg-destructive text-primary-foreground hover:bg-destructive/90 dark:bg-destructive`;
/** « Annuler » in a toast, « Tout effacer »: a text button. */
export const TEXT_BUTTON = `rounded-(--rayon-petit) px-1 corps-fort text-primary hover:underline ${FOCUS_RING}`;
/** « Désélectionner »: no box until hovered. */
export const GHOST_BUTTON = `${BASE} rounded-(--rayon-petit) text-foreground hover:bg-surface-separateur dark:hover:bg-surface-separateur`;
