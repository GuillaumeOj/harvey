import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/App";
import { createQueryClient } from "@/lib/query/client";
import { StartupGate } from "@/startup/StartupGate";
import "@/styles/app.css";

const root = document.getElementById("root");
const queryClient = createQueryClient();
if (!root) throw new Error("Élément #root introuvable");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <StartupGate>
        <App />
      </StartupGate>
    </QueryClientProvider>
  </StrictMode>,
);
