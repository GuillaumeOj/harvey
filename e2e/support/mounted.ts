// When the app of a window has drawn its first page. Sent to the page by `browser.execute`: it closes over nothing.

/** The document is loaded and React has mounted into `#root` (StartupGate draws a node at once, in every state). */
export const appMounted = () =>
  document.readyState === "complete" && (document.getElementById("root")?.childElementCount ?? 0) > 0;
