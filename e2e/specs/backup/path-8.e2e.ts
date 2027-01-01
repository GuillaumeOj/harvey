// Path 8 (#68, spec §11): back up, change the data, restore. The database is that of the backup, table by table, and a
// counter never goes back.
//
// Nothing writes to the compared tables by itself, so a fingerprint needs no wait: what the windows save as they are used
// (section, sort, frame, folder, key) is in `local.json`, and the hooks that run after a restore only fill empty lists.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/backup/path-8.e2e.ts

import { basename } from "node:path";
import { expect } from "@wdio/globals";
import { backupFiles, safetyCopies } from "../../helpers/backup-files.ts";
import { createClient } from "../../helpers/clients.ts";
import { changedTables, type Fingerprint, fingerprint } from "../../helpers/db-fingerprint.ts";
import {
  companyRow,
  createCompany,
  createPerson,
  deletePerson,
  goToCompanies,
  goToPersons,
  type Person,
  personRow,
  renameCompany,
} from "../../helpers/pages/contacts.ts";
import { restartedAfterRestore } from "../../helpers/pages/main-window.ts";
import { chooseBackup, openRestoreWizard, restoreChosenBackup } from "../../helpers/pages/restore-wizard.ts";
import {
  backUpNow,
  chooseBackupFolder,
  confirmRecoveryKey,
  waitForBackups,
} from "../../helpers/pages/settings-backup.ts";
import { backToMainWindow, goToSection, openSettingsWindow } from "../../helpers/pages/settings-window.ts";
import { gone, shown } from "../../helpers/pages/ui.ts";
import { counterMark, liveCounter, setLiveCounter } from "../../helpers/test-counter.ts";
import { currentApp } from "../../support/app.ts";
import { skipOnboarding } from "../../support/onboarding.ts";

// Names far apart: a likely duplicate renames the button that creates the record.
const KEPT: Person = { lastName: "Test", firstName: "Éléonore" };
const DELETED: Person = { lastName: "Exemple", firstName: "Barnabé" };
const ADDED: Person = { lastName: "Fictif", firstName: "Ottilie" };
const CLIENT_COMPANY = "Atelier Imaginaire";
const EDITED_COMPANY = "Brasserie Inventée";
const NEW_NAME = "Quincaillerie Factice";

const EXCEPT_COUNTER = { exceptRows: { settings: "key = 'e2e.counter'" } };

async function openBackupSettings(): Promise<void> {
  await openSettingsWindow();
  await goToSection("settings.section.backup");
}

/** Through the wizard, until both windows show the end of the restore. Ends on the dashboard of the main window. */
async function restore(fileName: string): Promise<void> {
  // Not the dashboard, where the restore ends.
  await goToPersons();
  await openBackupSettings();
  await openRestoreWizard();
  await chooseBackup(fileName);
  await restoreChosenBackup();
  await backToMainWindow();
  await restartedAfterRestore();
}

describe("path 8: backup and restore", function () {
  // Each test starts where the one before ended: after a failure the others only wait and fail.
  this.bail(true);

  let backup: string;
  /** The data of `backup`, and the same without the counter. */
  let saved: Fingerprint;
  let savedExceptCounter: Fingerprint;

  it("backs up to the chosen folder, with the recovery key kept", async () => {
    await skipOnboarding();
    await openBackupSettings();
    await chooseBackupFolder(basename(currentApp().backupDir));
    await confirmRecoveryKey();
    await waitForBackups(1);
    await backToMainWindow();
  });

  it("holds two persons, two companies, two clients and a counter", async () => {
    const person = await createPerson(KEPT);
    await createPerson(DELETED);
    const company = await createCompany(CLIENT_COMPANY);
    await createCompany(EDITED_COMPANY);
    await createClient({ stage: "client", person_id: person });
    await createClient({ stage: "prospect", company_id: company });
    await setLiveCounter(currentApp().dataDir, 3);
  });

  it("backs up on demand", async () => {
    const { backupDir, dataDir } = currentApp();
    const before = await backupFiles(backupDir);
    await openBackupSettings();
    await backUpNow();
    await backToMainWindow();
    [saved, savedExceptCounter] = await Promise.all([fingerprint(dataDir), fingerprint(dataDir, EXCEPT_COUNTER)]);

    const added = (await backupFiles(backupDir)).filter((name) => !before.includes(name));
    expect(added).toHaveLength(1);
    backup = added[0] ?? "";
    // What the restores are compared with is not an empty database.
    expect([saved.person?.count, saved.company?.count, saved.client?.count]).toEqual([2, 2, 2]);
  });

  it("changes the data after the backup", async () => {
    await createPerson(ADDED);
    await deletePerson(DELETED);
    await renameCompany(EDITED_COMPANY, NEW_NAME);
    expect(changedTables(saved, await fingerprint(currentApp().dataDir))).toEqual(["change_log", "company", "person"]);
  });

  it("gives back exactly the data of the backup, and keeps a safety copy", async () => {
    const { dataDir } = currentApp();
    await restore(backup);
    expect(changedTables(saved, await fingerprint(dataDir))).toEqual([]);
    // The first restore of this data folder.
    expect(await safetyCopies(dataDir)).toHaveLength(1);
  });

  it("shows the restored data in the main window", async () => {
    await goToPersons();
    await shown(personRow(KEPT));
    await shown(personRow(DELETED));
    await gone(personRow(ADDED));
    await goToCompanies();
    await shown(companyRow(CLIENT_COMPANY));
    await shown(companyRow(EDITED_COMPANY));
    await gone(companyRow(NEW_NAME));
  });

  it("never takes a counter back", async () => {
    const { dataDir } = currentApp();
    await setLiveCounter(dataDir, 7);
    await restore(backup);
    expect(await liveCounter(dataDir)).toBe(7);
    expect(await counterMark(dataDir)).toBe(7);
    expect(changedTables(savedExceptCounter, await fingerprint(dataDir, EXCEPT_COUNTER))).toEqual([]);
  });

  it("une facture émise après la sauvegarde garde son numéro (#99)");
});
