import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createAppRouter } from "@/app/routes";
import { installFlushListeners } from "@/components/editor/autosave/registry";
import { RestoreGate } from "@/features/backup/RestoreGate";
import { OnboardingGate } from "@/features/onboarding";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { createQueryClient } from "@/lib/query/client";
// In the order of the « + » menu.
import "@/features/clients";
import "@/features/contacts";
import "@/features/matters";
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
        <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
          <StartupGate>
            <RestoreGate onFreshStart={() => void router.navigate({ to: "/", replace: true })}>
              <OnboardingGate>
                <RouterProvider router={router} />
              </OnboardingGate>
            </RestoreGate>
          </StartupGate>
        </BackupCommandsProvider>
      </SettingsCommandsProvider>
    </QueryClientProvider>
  </StrictMode>,
);
