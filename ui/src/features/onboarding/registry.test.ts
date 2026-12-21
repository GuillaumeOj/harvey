import { afterEach, describe, expect, it, vi } from "vitest";
import { type OnboardingStepDef, resolveFlow } from "./registry";

const def = (id: OnboardingStepDef["id"]): OnboardingStepDef => ({
  id,
  labelKey: "onboarding.step.welcome.label",
  component: () => null,
});

afterEach(() => vi.restoreAllMocks());

describe("resolveFlow", () => {
  it("keeps the server's order, not the registration order", () => {
    const flow = resolveFlow(["welcome", "firm_profile", "done"], [def("done"), def("welcome"), def("firm_profile")]);
    expect(flow.map((d) => d.id)).toEqual(["welcome", "firm_profile", "done"]);
  });

  it("drops an available step with no component and logs its name only", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const flow = resolveFlow(["welcome", "backup", "done"], [def("welcome"), def("done")]);
    expect(flow.map((d) => d.id)).toEqual(["welcome", "done"]);
    expect(warn).toHaveBeenCalledWith("onboarding: no component for step backup");
  });

  it("uses the latest registration of a step", () => {
    const later = def("welcome");
    expect(resolveFlow(["welcome"], [def("welcome"), later])[0]).toBe(later);
  });
});
