import { describe, expect, it } from "vitest";
import type { BackupStatus } from "@/lib/backup/status";
import { ago, failedAttempt, HOUR, makeStatus } from "@/test/backup";
import { type KeyMark, keyStateOf, statusLines } from "./status";

const lines = (extra: Partial<BackupStatus>, mark: KeyMark | null = null) => {
  const status = makeStatus(extra);
  const { headline, others } = statusLines(status, keyStateOf(status, mark), Date.now());
  return { ...headline, others: others.map((line) => line.title) };
};
const OLD = ago(3 * 24 * HOUR + HOUR);
const UNREACHABLE = { alert: "folder_unreachable", folder_state: "unreachable" } as const;
const NO_KEY = { recovery_key_saved_at: null };

describe("the headline of the status card", () => {
  it.each<[string, Partial<BackupStatus>, string, string, string]>([
    ["integrity", { alert: "integrity_failed" }, "integrity", "Vos données semblent endommagées", "Harvey ne supprime"],
    [
      "no folder",
      { alert: "folder_not_set", folder_state: "not_set", folder: null },
      "no_folder",
      "Vos données ne sont pas sauvegardées",
      "Choisissez un dossier",
    ],
    ["unreachable", UNREACHABLE, "unreachable", "Le dossier de sauvegarde est inaccessible", "Rebranchez le disque"],
    [
      "read-only folder",
      { ...UNREACHABLE, last_attempt: failedAttempt("backup.folder_not_writable") },
      "unreachable",
      "Le dossier de sauvegarde est inaccessible",
      "Harvey n’a pas le droit d’écrire dans le dossier de sauvegarde. Choisissez un autre dossier",
    ],
    [
      "stale",
      { alert: "stale", covered_at: OLD },
      "stale",
      "Aucune sauvegarde depuis 3 jours",
      "Sauvegardez maintenant, ou laissez",
    ],
    [
      "stale after a failure",
      { alert: "stale", covered_at: OLD, last_attempt: failedAttempt("backup.disk_full") },
      "stale",
      "Aucune sauvegarde depuis 3 jours",
      "Il n’y a plus assez de place dans le dossier de sauvegarde. Libérez",
    ],
    [
      "never",
      {
        alert: "stale",
        covered_at: null,
        last_success_at: null,
        last_attempt: failedAttempt("backup.write_failed"),
      },
      "stale",
      "Aucune sauvegarde n’a encore réussi",
      "La copie n’a pas pu être écrite",
    ],
    [
      "clock set back",
      { alert: "stale", covered_at: null, last_attempt: failedAttempt("backup.failed") },
      "failed",
      "La dernière sauvegarde a échoué",
      "Une erreur inattendue est survenue.",
    ],
    [
      "failed",
      { last_attempt: failedAttempt("backup.destination_busy") },
      "failed",
      "La dernière sauvegarde a échoué",
      "Le dossier de sauvegarde est occupé",
    ],
    ["key", NO_KEY, "key", "Clé de secours non confirmée", "Sans elle"],
    [
      "first",
      { last_attempt: null, last_success_at: null, covered_at: null },
      "first",
      "Première sauvegarde",
      "Harvey va",
    ],
    ["healthy", {}, "ok", "Vos données sont sauvegardées", "La dernière copie est complète."],
    [
      "unchanged",
      { last_attempt: { at: ago(HOUR), outcome: { kind: "skipped_no_change" } } },
      "ok",
      "Vos données sont sauvegardées",
      "Rien n’a changé",
    ],
  ])("%s", (_, status, id, title, body) => {
    const line = lines(status);
    expect(line.id).toBe(id);
    expect(line.title).toContain(title);
    expect(line.body).toContain(body);
    expect(line.others).toEqual([]);
  });
});

describe("the other problems", () => {
  const KEY = "Clé de secours non confirmée";

  it("lists every other true line, by title, in the same order", () => {
    expect(lines({ ...UNREACHABLE, ...NO_KEY, alert: "integrity_failed", covered_at: OLD }).others).toEqual([
      "Le dossier de sauvegarde est inaccessible",
      "Aucune sauvegarde depuis 3 jours",
      KEY,
    ]);
    expect(lines({ ...UNREACHABLE, last_attempt: failedAttempt("backup.disk_full") }).others).toEqual([
      "La dernière sauvegarde a échoué",
    ]);
  });

  it.each<[string, Partial<BackupStatus>]>([
    ["unreachable", { ...UNREACHABLE, last_attempt: failedAttempt("backup.folder_unreachable") }],
    ["integrity", { alert: "integrity_failed", last_attempt: failedAttempt("backup.integrity_failed") }],
    ["stale", { alert: "stale", covered_at: OLD, last_attempt: failedAttempt("backup.interrupted") }],
    [
      "never, under an unreachable folder",
      { ...UNREACHABLE, covered_at: ago(HOUR), last_attempt: failedAttempt("backup.folder_not_writable") },
    ],
  ])("leaves out a failure that says the same: %s", (_, status) => {
    expect(lines(status).others).toEqual([]);
  });

  it("speaks of the folder only while there is none, and of no key that cannot be shown", () => {
    expect(lines({ alert: "folder_not_set", folder_state: "not_set", folder: null, ...NO_KEY }).others).toEqual([]);
    expect(lines({ ...NO_KEY, last_attempt: failedAttempt("backup.key_unavailable") }).others).toEqual([]);
  });
});

describe("the state of the key", () => {
  const lost = makeStatus({ last_attempt: failedAttempt("backup.key_unavailable") });
  const attemptAt = lost.last_attempt?.at ?? null;

  it("is read from the status", () => {
    expect(keyStateOf(makeStatus(), null)).toBe("confirmed");
    expect(keyStateOf(makeStatus(NO_KEY), null)).toBe("unconfirmed");
    expect(keyStateOf(lost, null)).toBe("unavailable");
  });

  it("follows what a command answered, until the next attempt", () => {
    expect(keyStateOf(lost, { state: "restored", attemptAt })).toBe("confirmed");
    expect(keyStateOf(lost, { state: "refused", attemptAt })).toBe("refused");
    expect(keyStateOf(lost, { state: "restored", attemptAt: ago(5 * HOUR) })).toBe("unavailable");
    expect(keyStateOf(makeStatus(), { state: "unavailable", attemptAt: null })).toBe("confirmed");
  });
});
