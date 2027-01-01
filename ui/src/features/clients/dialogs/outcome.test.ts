import { afterEach, expect, it, vi } from "vitest";
import { getToasts } from "@/components/ui-kit";
import { resetToasts, runAction } from "@/components/ui-kit/toast/store";
import { toastConverted, toastRefused } from "./outcome";

afterEach(resetToasts);

it("a conversion made away from the page leads to it, without a way to undo", async () => {
  const run = vi.fn();
  toastConverted({ name: "Camille Martin", run });
  const [item] = getToasts();
  expect(item).toMatchObject({
    kind: "success",
    message: "Prospect converti en client",
    action: { label: "Ouvrir la fiche", name: "Ouvrir la fiche de Camille Martin" },
  });
  await runAction(item?.id ?? "");
  expect(run).toHaveBeenCalledTimes(1);
});

it("only a refusal has a toast here", () => {
  toastRefused({ kind: "unchanged" });
  expect(getToasts()).toEqual([]);
  toastRefused({ kind: "failed", error: { kind: "not_found", entity: "client" } });
  expect(getToasts()).toHaveLength(1);
});
