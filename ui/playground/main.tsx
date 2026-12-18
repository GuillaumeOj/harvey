// Dev-only editor playground. Never imported by `src/`, not an input of `vite build`: served by `vite dev` only.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/app.css";
import { PlaygroundApp } from "./PlaygroundApp";

const root = document.getElementById("root");
if (!root) throw new Error("Élément #root introuvable");

createRoot(root).render(
  <StrictMode>
    <PlaygroundApp />
  </StrictMode>,
);
