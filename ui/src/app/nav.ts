/** The nine sidebar sections in sidebar order (`⌘1…⌘9` follow it). The shell task adds icons and routes. */
export const NAV_IDS = [
  "dashboard",
  "clients",
  "prospects",
  "dossiers",
  "personnes",
  "societes",
  "temps",
  "facturation",
  "agenda",
] as const;

export type NavId = (typeof NAV_IDS)[number];
