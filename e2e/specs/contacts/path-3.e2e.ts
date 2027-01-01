// Path 3 (#61, spec §11): a prospect goes through its statuses to a conversion that is final. Moves by drag, by « Déplacer
// vers… » and from the record; never to « Perdu » without a reason; never converted twice.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/contacts/path-3.e2e.ts

import { browser, expect } from "@wdio/globals";
import { namesInLog } from "../../helpers/app-log.ts";
import { createClient } from "../../helpers/clients.ts";
import { invoke, refusalOf } from "../../helpers/ipc.ts";
import {
  changeRecordStatus,
  convertedOn,
  createProspectWithNewPerson,
  openConversion,
  recordStatusShown,
} from "../../helpers/pages/client-record.ts";
import type { Person } from "../../helpers/pages/contacts.ts";
import { openRow, rowShown } from "../../helpers/pages/data-table.ts";
import { cardGone, cardIn, dragCard, moveCardByMenu, showBoard, showTable } from "../../helpers/pages/kanban.ts";
import { label } from "../../helpers/pages/labels.ts";
import { cancelModal, fieldError, modalClosed, modalShown, submitModal } from "../../helpers/pages/quick-create.ts";
import { goTo } from "../../helpers/pages/sidebar.ts";
import { toastShown } from "../../helpers/pages/toasts.ts";
import { fieldValue, fill } from "../../helpers/pages/ui.ts";
import { skipOnboarding } from "../../support/onboarding.ts";

// Words that no log would have by chance: the last test looks for each.
const FOLLOWED: Person = { lastName: "Quenouille", firstName: "Perpétue" };
const LOST: Person = { lastName: "Falourd", firstName: "Barnabé" };
const TWICE = "Cordonnerie Zinzolin";

const CARD = `${FOLLOWED.firstName} ${FOLLOWED.lastName}`;
const ROW = `${FOLLOWED.lastName} ${FOLLOWED.firstName}`;
const LOST_CARD = `${LOST.firstName} ${LOST.lastName}`;
const LOST_ROW = `${LOST.lastName} ${LOST.firstName}`;

const SIREN = "987654324";
const VAT_NUMBER = "FR14987654324";
const REASON = "Budget insuffisant";
const ALREADY_CONVERTED = { kind: "conflict", key: "client.already_converted" };

interface StoredClient {
  readonly updated_at: string;
  readonly prospect_status: { readonly label: string } | null;
}

const recordOf = (id: string) => invoke<StoredClient>("client_get", { id });
const convert = { prospectStatusId: null, expectedUpdatedAt: null };
/** As the app writes a date: « 31/12/2026 », in the time zone of the Mac, which is that of the app. */
const today = () => new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(new Date());

describe("path 3: a prospect, from its first contact to a client", function () {
  // Each test starts where the one before ended: after a failure the others only wait and fail.
  this.bail(true);

  let followed: string;

  it("creates a prospect with a new person, « Nouveau » in the table and on the board", async () => {
    await skipOnboarding();
    followed = await createProspectWithNewPerson(FOLLOWED);
    await recordStatusShown("prospect", "Nouveau");
    await showTable();
    await rowShown(ROW, ["Nouveau"]);
    await showBoard();
    await cardIn(CARD, "Nouveau");
  });

  it("moves it by a drag, by the menu, then from its record", async () => {
    await dragCard(CARD, "Contacté");
    await cardIn(CARD, "Contacté");
    await moveCardByMenu(CARD, "Rendez-vous fixé");
    await cardIn(CARD, "Rendez-vous fixé");
    await showTable();
    await openRow(ROW);
    await changeRecordStatus("Proposition envoyée");
    await showBoard();
    await cardIn(CARD, "Proposition envoyée");
  });

  it("converts it by a drop: a client from today, without a card", async () => {
    const before = today();
    await dragCard(CARD, "Converti");
    await toastShown("success", label("clients.converted"));
    const after = today();
    await cardGone(CARD);
    await goTo("nav.clients");
    await rowShown(ROW, ["Actif"]);
    await openRow(ROW);
    await recordStatusShown("client", "Actif");
    // Read on each side of the drop: midnight may be between them.
    expect([before, after]).toContain(await convertedOn());
  });

  it("does not lose a prospect without a reason, and keeps the one that is given", async () => {
    const person = await invoke<{ id: string }>("person_create", {
      input: { last_name: LOST.lastName, first_name: LOST.firstName },
    });
    const lost = await createClient({ stage: "prospect", person_id: person.id });
    const title = label("clients.lost.title");
    await showBoard();

    await dragCard(LOST_CARD, "Perdu");
    await modalShown(title);
    await submitModal(title);
    expect(await fieldError(label("clients.field.lost_reason"))).toBe(
      label("validation.prospect.lost_reason_required"),
    );
    expect((await recordOf(lost)).prospect_status?.label).toBe("Nouveau");
    await cancelModal(title);
    await cardIn(LOST_CARD, "Nouveau");

    await dragCard(LOST_CARD, "Perdu");
    await modalShown(title);
    await fill(label("clients.field.lost_reason"), REASON);
    await submitModal(title);
    await modalClosed(title);
    await cardIn(LOST_CARD, "Perdu");
    await showTable();
    await openRow(LOST_ROW);
    await recordStatusShown("prospect", "Perdu");
    expect(await fieldValue(label("clients.field.lost_reason"))).toBe(REASON);
  });

  it("refuses the conversion of a prospect that was converted meanwhile", async () => {
    const company = await invoke<{ id: string }>("company_create", { input: { name: TWICE } });
    const id = await createClient({ stage: "prospect", company_id: company.id });
    await showTable();
    await openRow(TWICE);
    // No SIREN nor VAT number: the app asks for them first.
    await openConversion();

    // Elsewhere, while the dialog stays open.
    await invoke("client_update", {
      id,
      patch: { billing_siren: SIREN, billing_vat_number: VAT_NUMBER },
      expectedUpdatedAt: (await recordOf(id)).updated_at,
    });
    await invoke("prospect_convert", { id, ...convert });
    // The window learns of the two writes by a poll, which can fall between them: the SIREN alone does not say that the
    // conversion has arrived. The page behind the dialog does.
    await recordStatusShown("client", "Actif");
    // The dialog follows the stored record: what it sends next is its latest version.
    await browser.waitUntil(async () => (await fieldValue(label("firm.field.siren"))).replace(/\s/gu, "") === SIREN, {
      timeoutMsg: "the billing dialog does not show the SIREN saved meanwhile",
    });

    await submitModal(label("clients.billing.submit_convert"));
    await toastShown("error", label("conflict.client.already_converted"));
    await modalClosed(label("clients.billing.title"));
    await recordStatusShown("client", "Actif");
  });

  it("refuses to convert again the prospect converted by the drop", async () => {
    expect(await refusalOf("prospect_convert", { id: followed, ...convert })).toEqual(ALREADY_CONVERTED);
  });

  it("has logged none of the names", async () => {
    const names = [FOLLOWED.lastName, FOLLOWED.firstName, LOST.lastName, LOST.firstName, "Zinzolin"];
    expect(await namesInLog(names)).toEqual([]);
  });
});
