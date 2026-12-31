import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { IpcError } from "@/lib/ipc";
import { MaintenanceContext } from "./context";
import { useReportMaintenanceRead } from "./loading";

const refused = () => new IpcError({ kind: "maintenance" });

it("reports each refused read once, even when two come without a render between them", () => {
  const markActive = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MaintenanceContext value={{ active: false, markActive }}>{children}</MaintenanceContext>
  );
  const first = refused();
  const { rerender } = renderHook(({ error }) => useReportMaintenanceRead(error), {
    wrapper,
    initialProps: { error: first as IpcError | null },
  });
  expect(markActive).toHaveBeenCalledTimes(1);
  // Kept by its query until the next answer.
  rerender({ error: first });
  expect(markActive).toHaveBeenCalledTimes(1);
  rerender({ error: refused() });
  expect(markActive).toHaveBeenCalledTimes(2);
  rerender({ error: null });
  rerender({ error: new IpcError({ kind: "storage" }) });
  expect(markActive).toHaveBeenCalledTimes(2);
});
