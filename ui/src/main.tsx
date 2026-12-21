import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createAppRouter } from "@/app/routes";
import { installFlushListeners } from "@/components/editor/autosave/registry";
import { createQueryClient } from "@/lib/query/client";
import { MAIN_REF_LIST_READER, RefListReaderProvider } from "@/lib/reference/useRefList";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { StartupGate } from "@/startup/StartupGate";
import "@/styles/app.css";

// Autosave (#52): pagehide, hidden and QuitRequested flush every editor of this window; quit waits for the answer.
installFlushListeners();

const root = document.getElementById("root");
const queryClient = createQueryClient();
const router = createAppRouter(queryClient);
if (!root) throw new Error("Élément #root introuvable");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>
        <RefListReaderProvider reader={MAIN_REF_LIST_READER}>
          <StartupGate>
            <RouterProvider router={router} />
          </StartupGate>
        </RefListReaderProvider>
      </SettingsCommandsProvider>
    </QueryClientProvider>
  </StrictMode>,
);
