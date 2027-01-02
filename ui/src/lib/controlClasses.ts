/**
 * Class strings shared by the shell's controls (design/README.md). The focus ring is the full `--ring`, keyboard only;
 * `outline-solid` is explicit so a component's `outline-none` cannot hide it.
 */
/** « Ouvrir la fiche » in a section: the text, then its arrow. */
export const SECTION_LINK =
  "corps-fort inline-flex items-center gap-1 rounded-(--rayon-petit) text-primary hover:underline";

export const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring";

/** A disabled text field as the frames draw it. The kit `Input`'s `read-only:` look matches a disabled field too. */
export const DISABLED_FIELD = "disabled:border-input disabled:bg-card disabled:opacity-50";

/** Ghost icon button, 32 × 32 at 100 % (`--coque-controle`), as the toolbar toggle and « + ». */
export const ICON_BUTTON = `inline-flex size-(--coque-controle) shrink-0 items-center justify-center rounded-(--rayon-petit) text-muted-foreground hover:bg-surface-separateur hover:text-foreground active:bg-surface-bordure active:text-foreground ${FOCUS_RING}`;

/** 20 px « × » inside a field or a chip (search clear, chip remove); the caller adds its radius. */
export const SMALL_ICON_BUTTON = `inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground hover:bg-surface-separateur hover:text-foreground ${FOCUS_RING}`;

/**
 * 24 px « × » on a tinted fill (`--statut-*-fond`: notices, error boxes, banners). `--surface-separateur` does not show
 * there (1.0:1), so it hovers to `--marque-accent-teinte`, as the #50 callout icon does.
 */
export const ON_TINT_ICON_BUTTON = `inline-flex size-6 shrink-0 items-center justify-center rounded-(--rayon-petit) text-muted-foreground hover:bg-marque-accent-teinte hover:text-foreground ${FOCUS_RING}`;

/** The look an icon button keeps while what it opens is open. */
export const ICON_BUTTON_HELD = "bg-surface-bordure text-foreground hover:bg-surface-bordure";

/** A 16 px icon at 100 % that grows with the text size. */
export const ICON = "size-[1rem] shrink-0";

/** The 14 px icon at 100 %. */
export const ICON_14 = "size-[0.875rem] shrink-0";

/** Centres an icon or a radio on the first line of the `corps` text beside it. */
export const ICON_SLOT = "flex h-[1.125rem] shrink-0 items-center";

/** 28 px ghost button of a list row; an `aria-disabled` one stays focusable. The caller adds `FOCUS_RING`. */
export const ROW_ICON_BUTTON =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-(--rayon-petit) text-muted-foreground hover:bg-surface-separateur hover:text-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground";

/** The « Archivé » pill after a record's name. */
/** A link inside a sentence, drawn as a button (« Ouvrir sa fiche »). */
export const INLINE_LINK = `corps rounded-(--rayon-petit) text-marque-primaire underline ${FOCUS_RING}`;

export const ARCHIVED_PILL =
  "inline-flex h-5 shrink-0 items-center rounded-full border border-input etiquette px-1.5 text-muted-foreground";

/** The box of a group of settings. */
export const CARD = "rounded-(--rayon-moyen) border border-border bg-card";
