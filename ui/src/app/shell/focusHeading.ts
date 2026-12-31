/** How long to wait for the page to render its `h1` (frames). */
const MAX_FRAMES = 120;

/**
 * Focuses the page `h1` once it is rendered: a page still loading (after the onboarding, or a navigation) has none
 * yet, so it retries for a couple of seconds.
 */
export function focusMainHeading(): void {
  let frames = 0;
  const attempt = () => {
    const heading = document.querySelector<HTMLElement>("main h1");
    if (heading) heading.focus();
    else if (++frames < MAX_FRAMES) requestAnimationFrame(attempt);
  };
  attempt();
}
