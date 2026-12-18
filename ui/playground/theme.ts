/** The app's theme mechanism (brand tokens.css): `data-theme` on `<html>` forces a theme, no attribute follows macOS. */
export type ThemeChoice = "system" | "light" | "dark";

export function applyTheme(choice: ThemeChoice, root: HTMLElement = document.documentElement): void {
  if (choice === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", choice);
}
