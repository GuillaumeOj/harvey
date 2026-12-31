import { describe, expect, it } from "vitest";
import type { AppError, BackupFailure } from "@/bindings";
import { IpcError } from "@/lib/ipc";
import { backupErrorMessage, failureAction, failureCause, type RestoreCall, restoreErrorCopy } from "./messages";

const FAILURES: Record<BackupFailure, true> = {
  "backup.folder_unreachable": true,
  "backup.folder_not_writable": true,
  "backup.disk_full": true,
  "backup.destination_busy": true,
  "backup.write_failed": true,
  "backup.verification_failed": true,
  "backup.key_unavailable": true,
  "backup.integrity_failed": true,
  "backup.too_large": true,
  "backup.snapshot_failed": true,
  "backup.interrupted": true,
  "backup.failed": true,
};

const err = (error: AppError) => new IpcError(error);

describe("backup messages", () => {
  it.each(Object.keys(FAILURES) as BackupFailure[])("%s has a cause and an action", (key) => {
    expect(failureCause(key)).toMatch(/^\p{Lu}.+\.$/u);
    expect(failureAction(key)).toMatch(/^\p{Lu}.+\.$/u);
  });

  it.each([
    [{ kind: "validation", field: "folder", key: "backup.folder_in_container" }, /réservé aux données de Harvey/],
    [{ kind: "validation", field: "folder", key: "backup.folder_in_trash" }, /Corbeille/],
    [{ kind: "validation", field: "folder", key: "backup.folder_not_writable" }, /ne peut pas écrire/],
    [{ kind: "validation", field: "folder", key: "backup.folder_not_set" }, /Choisissez d’abord/],
    [{ kind: "validation", field: "folder", key: "backup.folder_unreachable" }, /inaccessible/],
    [{ kind: "validation", field: "text", key: "backup.recovery_key_invalid" }, /n’est pas valide/],
    [{ kind: "conflict", key: "backup.save_panel_open" }, /déjà ouvert/],
    [{ kind: "conflict", key: "backup.in_progress" }, /déjà en cours/],
    [{ kind: "conflict", key: "backup.recovery_key_already_saved" }, /déjà confirmée/],
    [{ kind: "conflict", key: "backup.key_present" }, /de nouveau accessible/],
    [{ kind: "permission_denied", resource: "backup_key" }, /Trousseau/],
  ] as [AppError, RegExp][])("%j", (error, text) => {
    expect(backupErrorMessage(err(error))).toMatch(text);
  });

  it("a storage failure says what was being done; anything else is the generic message", () => {
    expect(backupErrorMessage(err({ kind: "storage" }), "folder")).toBe(
      "Le dossier n’a pas pu être enregistré. Réessayez.",
    );
    expect(backupErrorMessage(err({ kind: "storage" }), "key_file")).toMatch(/Le fichier n’a pas pu/);
    expect(backupErrorMessage(err({ kind: "storage" }), "print")).toMatch(/L’impression n’a pas pu/);
    expect(backupErrorMessage(err({ kind: "maintenance" }), "folder")).toMatch(/maintenance/);
    expect(backupErrorMessage(err({ kind: "conflict", key: "autre" }))).toBe(
      err({ kind: "conflict", key: "x" }).message,
    );
    expect(backupErrorMessage("boom")).toBeTruthy();
  });

  it.each([
    [{ kind: "not_found" }, "prepare", "not_found"],
    [{ kind: "schema_mismatch" }, "prepare", "schema_mismatch"],
    [{ kind: "maintenance" }, "commit", "maintenance"],
    [{ kind: "permission_denied", resource: "backup_key" }, "import", "keychain"],
    [{ kind: "storage" }, "prepare", "storage_prepare"],
    [{ kind: "storage" }, "commit", "storage_commit"],
    [{ kind: "storage" }, "import", "unknown"],
    [{ kind: "internal" }, "commit", "unknown"],
    [{ kind: "validation", field: "source", key: "backup.damaged" }, "prepare", "damaged"],
    [{ kind: "validation", field: "source", key: "backup.folder_unreachable" }, "prepare", "folder_unreachable"],
    [{ kind: "conflict", key: "backup.restore_in_progress" }, "prepare", "restore_in_progress"],
    [{ kind: "conflict", key: "backup.restore_expired" }, "commit", "restore_expired"],
    [{ kind: "conflict", key: "export.in_progress" }, "commit", "export.in_progress"],
    [{ kind: "conflict", key: "backup.in_progress" }, "commit", "in_progress"],
    [{ kind: "conflict", key: "backup.safety_copy_failed" }, "commit", "safety_copy_failed"],
    [{ kind: "conflict", key: "toString" }, "commit", "unknown"],
  ] as [AppError, RestoreCall, string][])("restore: %j during %s is « %s »", (error, call, name) => {
    const copy = restoreErrorCopy(err(error), call);
    expect(copy.name).toBe(name);
    expect(copy.title).toBeTruthy();
    expect(copy.body).toMatch(/\.$/);
  });
});
