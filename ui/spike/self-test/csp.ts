import type { CspViolation } from "./report";

const violations: CspViolation[] = [];
const listeners = new Set<() => void>();

/**
 * Collects `securitypolicyviolation` events. Installed by `main.tsx` before React and the editor mount, so a violation
 * caused by loading BlockNote (styles, wasm, eval) is caught too.
 */
export function installCspCollector(target: Document = document): void {
  target.addEventListener("securitypolicyviolation", (event) => {
    violations.push({
      directive: event.effectiveDirective || event.violatedDirective,
      blockedURI: event.blockedURI,
      sample: event.sample,
    });
    for (const listener of listeners) listener();
  });
}

export function cspViolations(): CspViolation[] {
  return [...violations];
}

export function onCspViolation(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
