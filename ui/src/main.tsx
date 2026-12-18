import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createAppRouter } from "@/app/routes";
import { createQueryClient } from "@/lib/query/client";
import { StartupGate } from "@/startup/StartupGate";
import "@/styles/app.css";

const root = document.getElementById("root");
const queryClient = createQueryClient();
const router = createAppRouter(queryClient);
if (!root) throw new Error("Élément #root introuvable");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <StartupGate>
        <RouterProvider router={router} />
      </StartupGate>
    </QueryClientProvider>
  </StrictMode>,
);
