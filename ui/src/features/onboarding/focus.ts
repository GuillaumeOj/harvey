/** How long to wait for the app's page to render its `h1` after the onboarding leaves (frames). */
const MAX_FRAMES = 120;

/**
 * Focuses the page `h1` of the app (the dashboard's after the onboarding, ux §11) once it is rendered: the router
 * mounts the shell and loads the page after the container is gone, so it retries for a couple of seconds.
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
