/**
 * E2E host page of the editor latency spec (#53, spec decision 8): the product `FocusMode` + `RichTextEditor` variant
 * `document` on the 50-page fixture, autosaved by the product hook into memory, and the latency instrument on
 * `window.__harveyLatency`. Built only by `vite build --mode e2e` into `ui/dist-e2e/`; the release build forbids
 * this folder. The spec reaches it by navigating the main window to `tauri://localhost/e2e-pages/long-note.html`.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installFlushListeners } from "@/components/editor/autosave/registry";
import type { Doc } from "@/components/editor/autosave/session";
import { useRichTextAutosave } from "@/components/editor/autosave/useRichTextAutosave";
import { FocusMode } from "@/components/editor/focus/FocusMode";
import type { EditorDocument } from "@/components/editor/schema";
import { events, listenWhileActive } from "@/lib/ipc";
import fixture from "../tests/fixtures/long-note-50p.json";
import { createLatencyApi } from "./latency/api";
import "@/styles/app.css";

// The page answers `QuitRequested` like any app window (#52), so it never holds the app's quit for 2 s.
installFlushListeners();

const api = createLatencyApi();
window.__harveyLatency = api;
listenWhileActive(events.focusFullscreenChanged, "focus-fullscreen-changed", ({ fullscreen }) =>
  api.onFullscreen(fullscreen),
);

// The fixture's mention chips resolve through `mention_resolve` (their ids are unknown to the app's database: the chips
// stay as stored), which the product editor reads through a QueryClient.
const queryClient = new QueryClient();

const INITIAL = fixture as unknown as EditorDocument;
const BASE = "2026-01-01T00:00:00.000Z";

/** The in-memory « server »: every save is accepted and kept; nothing leaves the page. */
const stored: { document: Doc; updatedAt: string } = { document: INITIAL, updatedAt: BASE };

function LongNote() {
  const autosave = useRichTextAutosave({
    recordKey: "e2e-long-note",
    value: INITIAL,
    baseUpdatedAt: BASE,
    save: async (document) => {
      stored.document = document;
      stored.updatedAt = new Date().toISOString();
      return { updatedAt: stored.updatedAt };
    },
    fetchLatest: async () => ({ ...stored }),
  });
  return (
    <main style={{ minHeight: "100vh", padding: "2rem" }}>
      <FocusMode
        {...autosave.editorProps}
        ariaLabel="Note longue"
        title="Dossier de test (50 pages)"
        status={autosave.status}
      />
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LongNote />
    </QueryClientProvider>
  </StrictMode>,
);
