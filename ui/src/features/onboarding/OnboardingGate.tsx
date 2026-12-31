import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { focusMainHeading } from "@/app/shell/focusHeading";
import type { OnboardingStep } from "@/bindings";
import { Toaster } from "@/components/ui-kit";
import { NewStepsDialog } from "./NewStepsDialog";
import { OnboardingContainer } from "./OnboardingContainer";
import { kindOf, onboardingQuery } from "./query";
import { type OnboardingStepDef, resolveFlow, useOnboardingStepDefs } from "./registry";
import "./steps";

type View =
  | { kind: "pending" }
  | { kind: "app" }
  | { kind: "first_run"; flow: OnboardingStepDef[] }
  | { kind: "prompt"; flow: OnboardingStepDef[] }
  | { kind: "new_steps"; flow: OnboardingStepDef[] };

/**
 * Under the `StartupGate`, around the router (spec 8). Reads `onboarding_state` once the app is ready and decides
 * once: `first_run` → the full-window container instead of the app; `new_steps` → the app with the one-time prompt;
 * `none` → the app. Until then only the window background (no shell, no skeleton). A failed read never blocks.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const [view, setView] = useState<View>({ kind: "pending" });
  // Once the app shows, the gate stops observing: only what is on screen (the reminder) refetches on a change.
  const query = useQuery({ ...onboardingQuery, subscribed: view.kind !== "app" && view.kind !== "prompt" });
  const defs = useOnboardingStepDefs();

  useEffect(() => {
    if (view.kind !== "pending") return;
    if (query.isError) {
      console.warn(`onboarding: state failed (${kindOf(query.error)}), showing the app`);
      setView({ kind: "app" });
      return;
    }
    const state = query.data;
    if (!state) return;
    if (state.mode === "first_run") {
      const flow = resolveFlow(
        state.steps.map((s) => s.step),
        defs,
      );
      setView(flow.length > 0 ? { kind: "first_run", flow } : { kind: "app" });
    } else if (state.mode === "new_steps") {
      // The steps offered are the ones pending now (ux §7.2): the server's list still holds the completed ones.
      const offered: OnboardingStep[] = state.steps
        .filter((s) => s.state === "pending" && s.step !== "done")
        .map((s) => s.step);
      const flow = resolveFlow(offered, defs);
      setView(flow.length > 0 ? { kind: "prompt", flow } : { kind: "app" });
    } else {
      setView({ kind: "app" });
    }
  }, [view.kind, query.isError, query.error, query.data, defs]);

  // After the last step the app's `h1` takes focus (ux §11), once the container has left the document.
  const focusApp = useRef(false);
  useEffect(() => {
    if (view.kind !== "app" || !focusApp.current) return;
    focusApp.current = false;
    focusMainHeading();
  }, [view.kind]);

  const finish = () => {
    focusApp.current = true;
    setView({ kind: "app" });
  };

  switch (view.kind) {
    case "pending":
      return <div className="min-h-screen w-full bg-background" />;
    case "app":
    case "prompt":
      // One tree for both, so the app is not remounted when the prompt closes.
      return (
        <>
          {children}
          {view.kind === "prompt" && (
            <NewStepsDialog
              steps={view.flow}
              onNow={() => setView({ kind: "new_steps", flow: view.flow })}
              onLater={() => setView({ kind: "app" })}
            />
          )}
        </>
      );
    case "first_run":
    case "new_steps":
      // The gate decided: the query has data from here on.
      return query.data ? (
        <>
          <OnboardingContainer flow={view.flow} mode={view.kind} state={query.data} onFinished={finish} />
          {/* The shell has its own; here it tells the end of a restore started from Réglages (#66). */}
          <Toaster />
        </>
      ) : null;
  }
}
