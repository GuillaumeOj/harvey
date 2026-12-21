import { describe, expect, it } from "vitest";
import type { AppError, RefValue_Serialize as RefValue } from "@/bindings";
import { t } from "@/i18n";
import { IpcError } from "@/lib/ipc";
import { seedLists } from "@/test/reference";
import {
  COMPUTED_SEMANTICS,
  cleanCode,
  codeProblem,
  deactivateReason,
  defaultReason,
  defaultSemantic,
  deleteReason,
  firstFreeColor,
  isComputed,
  LIST_ORDER,
  labelProblem,
  listDescription,
  listName,
  PALETTE_ORDER,
  REF_LISTS,
  reasonText,
  refErrorMessage,
  refErrorTarget,
} from "./model";

const N = "\u00a0";
const lists = seedLists();
const prospects = lists.prospect_status as RefValue[];
const [nouveau, contacte, , , converti] = prospects as [RefValue, RefValue, RefValue, RefValue, RefValue];

describe("the lists", () => {
  it("are the 13 lists in RefList order, grouped 5 statuses then 8 others, with catalog names and descriptions", () => {
    expect(LIST_ORDER).toEqual([
      "prospect_status",
      "client_status",
      "matter_status",
      "invoice_status",
      "provision_status",
      "practice_area",
      "note_type",
      "party_role",
      "affiliation_role",
      "event_type",
      "prospect_source",
      "activity",
      "payment_method",
    ]);
    expect(LIST_ORDER.filter((l) => REF_LISTS[l].group === "status")).toHaveLength(5);
    expect(LIST_ORDER.filter((l) => REF_LISTS[l].semantics.length > 0)).toEqual(
      LIST_ORDER.filter((l) => REF_LISTS[l].group === "status"),
    );
    for (const list of LIST_ORDER) {
      expect(listName(list)).not.toMatch(/^ref\./);
      expect(listDescription(list)).not.toMatch(/^ref\./);
    }
    expect(listName("practice_area")).toBe("Domaines d’activité");
    expect(REF_LISTS.practice_area.code).toBe("editable");
    expect(REF_LISTS.payment_method.code).toBe("readonly");
  });

  it("orders the palette as the design and names every colour", () => {
    expect(PALETTE_ORDER).toEqual([
      "bordeaux",
      "rouille",
      "ocre",
      "olive",
      "sauge",
      "pin",
      "ardoise",
      "indigo",
      "prune",
      "taupe",
    ]);
  });
});

describe("COMPUTED_SEMANTICS", () => {
  it("is invoice issued / partially paid / paid / cancelled and provision partial / received / cancelled", () => {
    expect(COMPUTED_SEMANTICS).toEqual({
      invoice_status: ["issued", "partially_paid", "paid", "cancelled"],
      provision_status: ["partial", "received", "cancelled"],
    });
    expect(isComputed("invoice_status", "issued")).toBe(true);
    expect(isComputed("invoice_status", "draft")).toBe(false);
    expect(isComputed("provision_status", "cancelled")).toBe(true);
    expect(isComputed("provision_status", "requested")).toBe(false);
    expect(isComputed("prospect_status", "open")).toBe(false);
    expect(isComputed("activity", null)).toBe(false);
  });
});

describe("add row defaults", () => {
  it("picks the first unused palette colour, else bordeaux", () => {
    expect(firstFreeColor(prospects)).toBe("ardoise");
    expect(firstFreeColor(PALETTE_ORDER.map((color) => ({ ...nouveau, color })))).toBe("bordeaux");
    expect(firstFreeColor([])).toBe("bordeaux");
  });

  it("preselects the semantic of the default value, else the list's first, none on other lists", () => {
    expect(defaultSemantic("prospect_status", prospects)).toBe("open");
    expect(
      defaultSemantic(
        "prospect_status",
        prospects.map((v) => ({ ...v, is_default: v.id === converti.id })),
      ),
    ).toBe("converted");
    expect(defaultSemantic("invoice_status", [])).toBe("draft");
    expect(defaultSemantic("activity", lists.activity as RefValue[])).toBeNull();
  });
});

describe("client-side mirrors", () => {
  it("label: trimmed, 1 to 100 characters", () => {
    expect(labelProblem("   ")).toBe("validation.ref.label_required");
    expect(labelProblem("a".repeat(101))).toBe("validation.ref.label_too_long");
    expect(labelProblem(` ${"a".repeat(100)} `)).toBeNull();
  });

  it("code: cleaned as typed, A–Z0–9, at most 10, unique in the list", () => {
    expect(cleanCode("fa m-1é")).toBe("FAM1");
    expect(cleanCode("abcdefghijklmno")).toBe("ABCDEFGHIJ");
    const areas = lists.practice_area as RefValue[];
    expect(codeProblem("", areas, null)).toBeNull();
    expect(codeProblem("fam", areas, null)).toBe("validation.ref.code_invalid");
    expect(codeProblem("FAM", areas, null)).toBe("conflict.ref.code_taken");
    expect(codeProblem("FAM", areas, areas[0]?.id ?? null)).toBeNull();
    expect(codeProblem("SOC", areas, null)).toBeNull();
  });
});

describe("disabled reasons", () => {
  it("delete: maintenance › équivalence › default, else none (D16)", () => {
    expect(deleteReason(nouveau, true)).toBe("ref.disabled.maintenance");
    expect(deleteReason(nouveau, false)).toBe("ref.delete.disabled_semantic");
    const activity = lists.activity as RefValue[];
    expect(deleteReason(activity[0] as RefValue, false)).toBe("ref.delete.disabled_default");
    expect(deleteReason(activity[1] as RefValue, false)).toBeNull();
  });

  it("deactivate: maintenance › default › last active of its semantic; reactivating is free", () => {
    expect(deactivateReason(contacte, prospects, true)).toEqual({ key: "ref.disabled.maintenance" });
    expect(deactivateReason(nouveau, prospects, false)).toEqual({ key: "ref.active.disabled_default" });
    expect(deactivateReason(converti, prospects, false)).toEqual({
      key: "ref.active.disabled_last",
      meaning: "Converti",
    });
    expect(deactivateReason(contacte, prospects, false)).toBeNull();
    expect(deactivateReason({ ...converti, active: false }, prospects, false)).toBeNull();
    expect(reasonText(deactivateReason(converti, prospects, false))).toBe(
      `C’est la seule valeur active qui équivaut à «${N}Converti${N}». Activez-en une autre d’abord.`,
    );
  });

  it("default: maintenance, current default, deactivated", () => {
    expect(defaultReason(contacte, true)).toBe("ref.disabled.maintenance");
    expect(defaultReason(nouveau, false)).toBe("ref.default.current");
    expect(defaultReason({ ...contacte, active: false }, false)).toBe("ref.default.disabled_inactive");
    expect(defaultReason(contacte, false)).toBeNull();
    expect(reasonText(null)).toBeNull();
  });
});

describe("error mapping (api-contract.md › Errors)", () => {
  const v = (key: string): AppError => ({ kind: "validation", field: "x", key });
  const c = (key: string): AppError => ({ kind: "conflict", key });

  it.each([
    [v("ref.label_required"), "label", "Saisissez un nom pour cette valeur."],
    [v("ref.label_too_long"), "label", `Ce nom est trop long${N}: 100 caractères au maximum.`],
    [c("ref.label_taken"), "label", "Une autre valeur de cette liste porte déjà ce nom."],
    [
      v("ref.code_invalid"),
      "code",
      "Ce code n’est pas valide. Utilisez de 1 à 10 lettres majuscules ou chiffres, sans espace.",
    ],
    [c("ref.code_taken"), "code", "Ce code est déjà utilisé par une autre valeur de cette liste."],
    [v("ref.semantic_required"), "semantic", "Choisissez à quoi cette valeur équivaut."],
    [v("ref.semantic_invalid"), "semantic", "Cette équivalence n’existe pas. Choisissez-en une dans la liste."],
    [v("ref.semantic_not_allowed"), "semantic", "Cette liste n’utilise pas d’équivalence."],
  ])("%o shows under the %s field", (error, field, message) => {
    expect(refErrorTarget(new IpcError(error))).toEqual({ place: "field", field, message });
  });

  it.each([
    [v("ref.code_not_editable"), "Le code de cette valeur ne peut pas être modifié.", false],
    [
      v("ref.semantic_not_deletable"),
      `Harvey s’appuie sur cette valeur${N}: vous pouvez la renommer ou la désactiver, mais pas la supprimer.`,
      false,
    ],
    [
      v("ref.default_required"),
      "Une valeur par défaut est obligatoire. Pour en changer, définissez-en une autre.",
      false,
    ],
    [
      v("ref.default_inactive"),
      "Une valeur désactivée ne peut pas être la valeur par défaut. Réactivez-la d’abord.",
      false,
    ],
    [
      v("ref.default_not_deletable"),
      "Cette valeur est la valeur par défaut. Choisissez-en d’abord une autre pour pouvoir la supprimer.",
      false,
    ],
    [v("ref.default_cannot_deactivate"), "Choisissez d’abord une autre valeur par défaut.", false],
    [
      v("ref.semantic_last_active"),
      "Une valeur au moins doit rester active pour cette équivalence. Activez-en une autre d’abord.",
      false,
    ],
    [
      c("ref.in_use"),
      `Cette valeur est utilisée${N}: elle ne peut pas être supprimée. Désactivez-la pour la retirer des listes de choix.`,
      true,
    ],
    [v("ref.in_use"), "Cette valeur est utilisée et ne peut pas être supprimée.", false],
    [v("ref.wrong_list"), "Cette valeur n’est pas disponible pour ce champ.", false],
  ])("%o shows on the row", (error, message, inUse) => {
    expect(refErrorTarget(error)).toEqual({ place: "row", message, inUse });
  });

  it("reorder mismatch and not found go to the list notice; maintenance to the banner", () => {
    expect(refErrorTarget(v("ref.reorder_mismatch"))).toEqual({ place: "notice", notice: "reorder_mismatch" });
    expect(refErrorTarget({ kind: "not_found" })).toEqual({ place: "notice", notice: "not_found" });
    expect(refErrorTarget({ kind: "maintenance" })).toEqual({ place: "maintenance" });
  });

  it("an unknown key or another kind falls back to error.<kind>; anything else is internal", () => {
    expect(refErrorTarget(v("ref.from_the_future"))).toEqual({
      place: "row",
      message: t("error.validation"),
      inUse: false,
    });
    expect(refErrorTarget(c("ref.from_the_future"))).toEqual({
      place: "row",
      message: t("error.conflict"),
      inUse: false,
    });
    expect(refErrorTarget({ kind: "storage" })).toEqual({ place: "row", message: t("error.storage"), inUse: false });
    expect(refErrorTarget(new Error("boom"))).toEqual({ place: "row", message: t("error.internal"), inUse: false });
  });

  it("has a catalog message for the reorder mismatch key too", () => {
    expect(refErrorMessage("validation", "ref.reorder_mismatch")).toBe(
      `La liste a changé dans une autre fenêtre. Elle a été rechargée${N}: refaites votre déplacement.`,
    );
  });
});
