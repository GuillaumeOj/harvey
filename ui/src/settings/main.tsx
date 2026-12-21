import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installFlushListeners } from "@/components/editor/autosave/registry";
import { createQueryClient } from "@/lib/query/client";
import { RefListReaderProvider, SETTINGS_REF_LIST_READER } from "@/lib/reference/useRefList";
import { SETTINGS_WINDOW_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { SettingsApp } from "@/settings/SettingsApp";
import "@/styles/app.css";

// Autosave (#52): pagehide, hidden and QuitRequested flush every editor of this window; quit waits for the answer.
installFlushListeners();

const root = document.getElementById("root");
if (!root) throw new Error("Élément #root introuvable");

// The settings commands wait for the app to be ready (back-end side), so there is no startup gate here: the chrome
// renders at once and each section shows its loading state.
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={createQueryClient()}>
      <SettingsCommandsProvider commands={SETTINGS_WINDOW_COMMANDS}>
        <RefListReaderProvider reader={SETTINGS_REF_LIST_READER}>
          <SettingsApp />
        </RefListReaderProvider>
      </SettingsCommandsProvider>
    </QueryClientProvider>
  </StrictMode>,
);
