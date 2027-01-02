// The matters, in the main window: the list, « Nouveau dossier », and the page of a matter. Its tabs are in `parties.ts`
// and `summary.ts`.

import { browser } from "@wdio/globals";
import { byRole, byRoleLabelledBy, byRoleShowing, byText, within } from "../../support/selectors.ts";
import { invoke } from "../ipc.ts";
import { chooseOption, optionShown, searchAndChoose } from "./fields.ts";
import { label } from "./labels.ts";
import { ADD_PARTY } from "./parties.ts";
import { modalClosed, modalShown, submitModal } from "./quick-create.ts";
import { recordPageShown } from "./record-page.ts";
import { goTo } from "./sidebar.ts";
import { SUMMARY_EDITOR } from "./summary.ts";
import { fill, MODAL, press, shown } from "./ui.ts";

const STATUS = label("clients.field.status");
const AREA = label("clients.column.area");

interface NewMatter {
  /** As its page names it: « Éléonore Test », « Atelier Test Dupré ». */
  readonly client: string;
  readonly title: string;
  readonly area?: string;
  /** The one that the modal must announce. */
  readonly reference: string;
}

/** « Nouveau dossier », from Dossiers. Ends on the page of the matter, with the reference announced. Returns its id. */
export async function newMatter({ client, title, area, reference }: NewMatter): Promise<string> {
  const modal = label("empty.dossiers.action");
  await goTo("nav.dossiers");
  await press(byRole("button", modal));
  await modalShown(modal);
  await searchAndChoose(label("clients.stage.client"), client, client);
  await fill(label("matters.column.title"), title);
  if (area !== undefined) await chooseOption(AREA, area);
  const preview = within(MODAL, byRoleLabelledBy("group", label("matters.column.reference")));
  await shown(within(preview, byText(reference)));
  await submitModal(label("quick_create.submit"));
  await modalClosed(modal);
  const id = await recordPageShown("dossiers");
  await matterHeaderShown({ reference });
  return id;
}

/** From anywhere, through the list. */
export async function openMatter(title: string): Promise<void> {
  await goTo("nav.dossiers");
  await press(byRoleShowing("row", title));
  await recordPageShown("dossiers");
  // Not `byPageTitle`: this `h1` holds a field, and has its name in `aria-label`.
  await shown(byRole("heading", title));
}

interface MatterHeader {
  readonly reference: string;
  readonly status?: string;
  readonly area?: string;
}

/** The header of the matter's page. A status just chosen shows before it is saved: see `changeMatterStatus`. */
export async function matterHeaderShown({ reference, status, area }: MatterHeader): Promise<void> {
  await shown(within("//header", byText(reference)));
  if (status !== undefined) await optionShown(STATUS, status);
  if (area !== undefined) await optionShown(AREA, area);
}

/** « Statut » on the matter's page, until it is stored: on screen only « Enregistré » says so, and it fades. */
export async function changeMatterStatus(status: string): Promise<void> {
  const id = await recordPageShown("dossiers");
  await chooseOption(STATUS, status);
  await browser.waitUntil(
    async () => (await invoke<{ status: { label: string } }>("matter_get", { id })).status.label === status,
    { timeoutMsg: `the status « ${status} » was not saved` },
  );
}

/** What each tab shows once its code is loaded. */
const TAB_CONTENT = {
  "matters.tab.summary": SUMMARY_EDITOR,
  "matters.tab.parties": ADD_PARTY,
} as const;

export async function openMatterTab(tab: keyof typeof TAB_CONTENT): Promise<void> {
  await press(within(byRole("tablist", label("matters.tabs.label")), byRole("tab", label(tab))));
  await shown(TAB_CONTENT[tab]);
}
