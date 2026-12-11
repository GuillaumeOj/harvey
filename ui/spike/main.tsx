// Dev-only BlockNote spike screen (#29). Never imported by `src/`; built only by `vite build --mode spike`.
import { installCspCollector } from "./self-test/csp";

// Before anything else loads: a CSP violation caused by BlockNote's own code or styles must be caught too.
installCspCollector();

const [{ StrictMode }, { createRoot }, { SpikeApp }] = await Promise.all([
  import("react"),
  import("react-dom/client"),
  import("./app/SpikeApp"),
]);

const root = document.getElementById("root");
if (!root) throw new Error("Élément #root introuvable");

createRoot(root).render(
  <StrictMode>
    <SpikeApp />
  </StrictMode>,
);
