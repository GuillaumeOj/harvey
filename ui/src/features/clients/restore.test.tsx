// A restore (#66) under the client pages and the kanban: what is in flight or on screen there must not reach the
// restored database, nor speak of the old one. The shared autosave, archive and list state: `contacts/restore.test.tsx`.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToasts } from "@/components/ui-kit/toast/store";
import { RESTORE_MIN_MS } from "@/features/backup/RestoreGate";
import { emitMaintenance, emitRestored, tick } from "@/test/backup";
import { at, cardLinkOf, drop, hover, layOut, pickUp } from "@/test/board";
import { clientRecord, namedRecord, tag } from "@/test/clients";
import { FakeApp, setUpClientsApp } from "@/test/clientsApp";
import { person } from "@/test/contacts";
import { renderContactsApp, search, stubGridViewport, type User } from "@/test/contactsApp";

let app: FakeApp;
let tearDown: () => Promise<void>;

beforeEach(() => {
  stubGridViewport();
  app = new FakeApp();
  tearDown = setUpClientsApp();
  app.contacts.persons.set("p1", person({ id: "p1", first_name: "Hélène", last_name: "Aubry" }));
  app.contacts.settings = { ...app.contacts.settings, "ui.prospects_view": "board" };
  app.clients.add(namedRecord("ana", "Ana"), namedRecord("bob", "Bob"));
});

afterEach(async () => {
  vi.useRealTimers();
  await tearDown();
  vi.restoreAllMocks();
});

/** The app on `path`, after what `first` does there; then fake timers. */
async function open(path: string, first?: (user: User) => Promise<void>) {
  const rendered = await renderContactsApp(path, { withRestore: true, settled: true });
  await first?.(rendered.user);
  vi.useFakeTimers();
  await tick(0);
  return rendered;
}
const onBoard = (first: (user: User) => Promise<void>) =>
  open("/prospects", async (user) => {
    await waitFor(() => expect(cardLinkOf("ana")).toBeInTheDocument());
    await first(user);
  });

const maintenance = async (active: boolean) => {
  app.contacts.maintenance = { active, restart_required: false };
  await emitMaintenance(active);
};
/** A whole restore that succeeds, with `during` once the database is replaced: the late answers of the old one. */
async function restore(during: () => void = () => {}) {
  await maintenance(true);
  app.clients.records = new Map([["ana", namedRecord("ana", "Ana restaurée")]]);
  await emitRestored();
  during();
  await tick(0);
  await maintenance(false);
  await tick(RESTORE_MIN_MS);
}
/**
 * Types as the user does, but without `user-event`: it sends a `change` of its own when a field it typed in loses the
 * focus. The restore takes the focus while `act` flushes, and that event would nest another `act` there.
 */
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const messages = () => getToasts().map((item) => item.message);
const writes = () => app.clients.calls.filter(({ cmd }) => /update|convert|create|archive|delete/.test(cmd));
/** Nothing is said but how the restore ended, and the app is on the dashboard it starts afresh on. */
function expectFreshStart(pathname: string) {
  expect(messages()).toEqual(["Restauration terminée."]);
  expect(pathname).toBe("/");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("menu")).toBeNull();
}

describe("the kanban", () => {
  it.each([
    ["a move", "client_update", "met"],
    ["a conversion", "prospect_convert", "won"],
  ])("%s answered after the restore says nothing and writes nothing more", async (_, command, key) => {
    let release = () => {};
    const { router, client } = await onBoard(async () => {
      release = app.clients.hold(command);
      drop("ana", key);
      await waitFor(() => expect(app.clients.of(command)).toHaveLength(1));
    });
    await restore(release);
    expect(writes()).toHaveLength(1);
    expect(client.getQueryData(["client", "ana"])).toBeUndefined();
    expectFreshStart(router.state.location.pathname);
  });

  it("the « Ouvrir la fiche » of a conversion leaves with the old database", async () => {
    const { router } = await onBoard(async () => {
      drop("ana", "won");
      await waitFor(() => expect(getToasts()).toHaveLength(1));
    });
    await restore();
    expectFreshStart(router.state.location.pathname);
  });

  it("a card held through the restore is dropped nowhere", async () => {
    const { router } = await onBoard(async () => {
      layOut();
      pickUp("ana");
      hover("won");
    });
    const over = at("won");
    await restore();
    fireEvent.pointerMove(window, { ...over, buttons: 1 });
    fireEvent.pointerUp(window, over);
    await tick(100);
    expect(writes()).toEqual([]);
    expect(document.querySelector("[data-lifted-card]")).toBeNull();
    expect(document.body.style.userSelect).toBe("");
    expectFreshStart(router.state.location.pathname);
  });

  it("closes the « Déplacer vers… » menu and leaves the window usable", async () => {
    const { router } = await onBoard(async (user) => {
      act(() => cardLinkOf("ana").focus());
      await user.keyboard("d");
      await screen.findByRole("menu");
    });
    await restore();
    expectFreshStart(router.state.location.pathname);
    expect(document.body.style.pointerEvents).toBe("");
  });

  it.each(["before", "after"])("a loss recorded %s the restore leaves no dialog and no second write", async (when) => {
    let release = () => {};
    const { router } = await onBoard(async (user) => {
      drop("ana", "lost");
      await screen.findByRole("dialog");
      if (when === "after") release = app.clients.hold("client_update");
      fill(screen.getByRole("textbox"), "Trop cher");
      await user.keyboard("{Meta>}{Enter}{/Meta}");
      await waitFor(() => expect(app.clients.of("client_update")).toHaveLength(1));
    });
    await restore(release);
    expect(writes()).toHaveLength(1);
    expectFreshStart(router.state.location.pathname);
  });

  it("a reason typed is still there after a failed restore", async () => {
    await onBoard(async () => {
      drop("ana", "lost");
      await screen.findByRole("dialog");
      fill(screen.getByRole("textbox"), "Trop cher");
    });
    await maintenance(true);
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(within(screen.getByRole("dialog")).getByRole("textbox")).toHaveValue("Trop cher");
    expect(writes()).toEqual([]);
  });

  it("forgets the search of the board", async () => {
    const { router } = await onBoard(async () => {
      act(() => search().focus());
      fill(search(), "Ana");
    });
    await restore();
    await act(() => router.navigate({ to: "/prospects" }));
    await tick(1000);
    expect(search()).toHaveValue("");
  });
});

describe("the page of a prospect", () => {
  beforeEach(() => {
    app.clients.add(clientRecord({ prospect_status: tag("new") }));
  });
  const convert = async (user: User) => {
    await user.click(await screen.findByRole("button", { name: /Convertir en client/ }));
  };

  it("a conversion answered after the restore says nothing", async () => {
    let release = () => {};
    const { router } = await open("/clients/k1", async (user) => {
      release = app.clients.hold("prospect_convert");
      await convert(user);
      await waitFor(() => expect(app.clients.of("prospect_convert")).toHaveLength(1));
    });
    await restore(release);
    expect(writes()).toHaveLength(1);
    expectFreshStart(router.state.location.pathname);
  });

  it("a conversion waiting for a field being saved is never sent", async () => {
    let release = () => {};
    const { router } = await open("/clients/k1", async (user) => {
      release = app.clients.hold("client_update");
      await user.type(await screen.findByRole("textbox", { name: /Code court/ }), "ABC{Enter}");
      await waitFor(() => expect(app.clients.of("client_update")).toHaveLength(1));
      await convert(user);
    });
    await restore(release);
    expect(app.clients.of("prospect_convert")).toEqual([]);
    expect(writes()).toHaveLength(1);
    expectFreshStart(router.state.location.pathname);
  });
});

it("a creation of a prospect answered after the restore neither says so nor opens its page", async () => {
  let release = () => {};
  const { router } = await open("/prospects", async (user) => {
    await waitFor(() => expect(cardLinkOf("ana")).toBeInTheDocument());
    await user.keyboard("{Meta>}n{/Meta}");
    await screen.findByRole("dialog", { name: "Nouveau prospect" });
    release = app.clients.hold("client_create");
    await user.click(screen.getByRole("button", { name: "Nouvelle personne" }));
    fill(screen.getByRole("textbox", { name: /^Nom/ }), "Zola");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(app.clients.of("client_create")).toHaveLength(1));
  });
  await restore(release);
  expectFreshStart(router.state.location.pathname);
});
