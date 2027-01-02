/** The reference block of a new matter: its preview, and a creation refused for it. */
import { useState } from "react";
import { useRefList } from "@/lib/reference/useRefList";
import { useReferencePreview } from "../queries";
import { type ReferenceDraft, type Refusal, referenceState, refusalOf } from "./reference";

export function useReference({
  client,
  areaId,
  draft,
  focus,
}: {
  client: { id: string; name: string } | null;
  /** `""` for none. */
  areaId: string;
  draft: ReferenceDraft;
  /** Focuses the area, or what the block registered as the reference. */
  focus: (name: "practice_area_id" | "reference") => void;
}) {
  const areas = useRefList("practice_area");
  const preview = useReferencePreview(client?.id ?? null, areaId || null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  // Past once the choices move on: coming back to them starts neutral (matters-ux.md §3.2).
  if (refusal !== null && (refusal.clientId !== client?.id || refusal.areaId !== (areaId || null))) setRefusal(null);
  const area = areas.data?.find((value) => value.id === areaId);
  const state = referenceState({
    client,
    area: areaId ? { id: areaId, label: area?.label ?? "" } : null,
    preview,
    draft,
    refusal,
  });
  return {
    state,
    retry: () => void preview.refetch(),
    /** Whether `error` refuses the automatic reference of these choices: the block then says why. */
    refuse(error: unknown, clientId: string, area: string | null): boolean {
      const refused = refusalOf(error, clientId, area);
      if (!refused) return false;
      setRefusal(refused);
      // Once the fields are unlocked.
      const byArea = refused.key === "numbering.area_code_missing";
      setTimeout(() => focus(byArea ? "practice_area_id" : "reference"), 0);
      return true;
    },
  };
}
