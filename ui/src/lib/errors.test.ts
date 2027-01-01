import { describe, expect, it } from "vitest";
import type { AppError } from "@/bindings";
import fr from "@/i18n/fr.json";
import { formatAppError, isAppError, keyMessage, messageFor } from "@/lib/errors";
import { IpcError } from "@/lib/ipc";

const kinds: AppError[] = [
  { kind: "not_found" },
  { kind: "validation", field: "siren", key: "validation.siren.invalid" },
  { kind: "conflict", key: "conflict.note" },
  { kind: "permission_denied", resource: "calendar" },
  { kind: "calendar_unavailable" },
  { kind: "maintenance" },
  { kind: "schema_mismatch" },
  { kind: "migration_failed" },
  { kind: "storage" },
  { kind: "login_item_failed" },
  { kind: "internal" },
];

describe("errors", () => {
  it("fills the placeholders of a server key, and knows no message for an unknown one", () => {
    expect(keyMessage("validation", "numbering.next_below_current", { next: 42 })).toBe(
      "Le numéro ne peut pas être inférieur au numéro actuel, 42.",
    );
    expect(keyMessage("validation", "numbering.nothing")).toBeUndefined();
  });

  it("has a French catalog message for each of the 11 kinds", () => {
    expect(Object.keys(fr).filter((key) => key.startsWith("error."))).toHaveLength(11);
    for (const error of kinds) expect(messageFor(error)).toBe(fr[`error.${error.kind}`]);
  });

  it("says a failed migration left the data unchanged", () => {
    expect(messageFor({ kind: "migration_failed" })).toBe(
      "La mise à jour de la base de données a échoué. Vos données n’ont pas été modifiées. Harvey ne peut pas démarrer.",
    );
  });

  it("never puts identifiers in the message", () => {
    expect(messageFor({ kind: "permission_denied", resource: "calendar" })).toBe("Accès refusé.");
    expect(messageFor({ kind: "validation", field: "siren", key: "k" })).not.toContain("siren");
  });

  it("recognises only known kinds", () => {
    expect(kinds.every(isAppError)).toBe(true);
    for (const bad of ["denied", null, 4, {}, { kind: 3 }, { kind: "nope" }, { kind: "toString" }]) {
      expect(isAppError(bad)).toBe(false);
    }
  });
});

describe("formatAppError", () => {
  it("uses the kind's message for an IpcError", () => {
    expect(formatAppError(new IpcError({ kind: "storage" }))).toBe("L’enregistrement a échoué. Réessayez.");
  });

  it("uses the message of a bare AppError", () => {
    expect(formatAppError({ kind: "not_found" })).toBe("Élément introuvable.");
  });

  it("falls back to the internal message for anything else", () => {
    const internal = "Une erreur inattendue est survenue.";
    for (const other of [
      new Error("boom"),
      "text",
      null,
      undefined,
      3,
      { kind: "nope" },
      { error: { kind: "storage" } },
    ]) {
      expect(formatAppError(other)).toBe(internal);
    }
    expect(formatAppError(Object.assign(new Error("x"), { error: { kind: "nope" } }))).toBe(internal);
  });
});
