// A restore (#66) under the contact pages: what they keep outside the query cache must not reach the restored database.
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/bindings";
import { flushAll, installFlushListeners } from "@/components/editor/autosave/registry";
import { getToasts, runUndo } from "@/components/ui-kit/toast/store";
import { RECHECK_MS, RESTORE_MIN_MS } from "@/features/backup/RestoreGate";
import { FakeContacts, person } from "@/test/contacts";
import { renderContactsApp, setUpContactsApp } from "@/test/contactsApp";
import { fieldAutosaveCount } from "./autosave/fieldAutosave";
import type { Person } from "./keys";

/** Longer than every debounce and the screen's shortest stay. */
const LONG_MS = 5000;

let server: FakeContacts;
let tearDown: () => Promise<void>;
let uninstall: () => void;

// The page loads the editor on demand: a loaded machine may need more than a second for the first import.
beforeAll(() => import("./detail/NotesSection"));

beforeEach(() => {
  server = new FakeContacts();
  server.persons.set("p1", person({ first_name: "Hélène", last_name: "Aubry", profession: "Gérante" }));
  tearDown = setUpContactsApp();
  uninstall = installFlushListeners();
});

afterEach(async () => {
  vi.useRealTimers();
  uninstall();
  await tearDown();
});

type User = Awaited<ReturnType<typeof renderContactsApp>>["user"];

const choose = async (user: User, item: string) => {
  await user.click(screen.getByRole("button", { name: "Actions sur la personne" }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
};

/** The app on the person's page, after what `first` does there; then fake timers. */
async function open(first?: (user: User) => Promise<void>) {
  const app = await renderContactsApp("/personnes/p1", { withRestore: true });
  await screen.findByRole("textbox", { name: "Notes" });
  await first?.(app.user);
  vi.useFakeTimers();
  await tick(0);
  return app;
}

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const maintenance = async (active: boolean) => {
  server.maintenance = { active, restart_required: false };
  await act(() => events.maintenanceChanged.emit({ active, restart_required: false }));
  await tick(0);
};
/** The database is replaced by `records`. */
const restored = async (...records: Person[]) => {
  server.persons = new Map(records.map((record) => [record.id, record]));
  await act(() => events.backupRestored.emit());
  await tick(0);
};
const field = (name = "Profession") => screen.getByRole("textbox", { name });
const type = (text: string, name?: string) => fireEvent.change(field(name), { target: { value: text } });
const patches = () => server.of("person_update").map((args) => args.patch);
const messages = () => getToasts().map((item) => item.message);
const old = () => person({ first_name: "Hélène", last_name: "Aubry", profession: "Ancienne" });
const show = async (router: Awaited<ReturnType<typeof open>>["router"]) => {
  await act(() => router.navigate({ to: "/personnes/$id", params: { id: "p1" } }));
  await tick(100);
};

describe("the unsaved fields of an open page", () => {
  it("are never saved after a success: not on a timer, a blur, a flush or the unmount", async () => {
    const { router } = await open();
    field().focus();
    type("Architecte");
    await maintenance(true);
    window.dispatchEvent(new Event("pagehide"));
    await tick(LONG_MS);
    await act(() => flushAll());
    expect(patches()).toEqual([]);
    await restored(old());
    await maintenance(false);
    await tick(LONG_MS);
    await act(() => flushAll());
    expect(patches()).toEqual([]);
    expect(fieldAutosaveCount()).toBe(0);
    // The page of the same record starts from the restored data, and saves again.
    await show(router);
    expect(field()).toHaveValue("Ancienne");
    type("Notaire");
    await tick(1000);
    expect(patches()).toEqual([{ profession: "Notaire" }]);
  });

  it("are intact after a failure, then saved", async () => {
    await open();
    const input = field();
    input.focus();
    type("Architecte");
    await maintenance(true);
    await tick(LONG_MS);
    expect(patches()).toEqual([]);
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(field()).toBe(input);
    expect(input).toHaveValue("Architecte");
    await tick(0);
    expect(patches()).toEqual([{ profession: "Architecte" }]);
    expect(server.persons.get("p1")?.profession).toBe("Architecte");
  });

  it("are dropped when the end is unknown", async () => {
    await open();
    type("Architecte");
    await maintenance(true);
    // The end of the maintenance is only found by asking.
    server.maintenance = { active: false, restart_required: false };
    await tick(RECHECK_MS * 3);
    expect(screen.queryByText("Restauration en cours…")).toBeNull();
    await tick(LONG_MS);
    await act(() => flushAll());
    expect(patches()).toEqual([]);
    expect(fieldAutosaveCount()).toBe(0);
  });

  it.each(["lands", "is stale", "fails"])(
    "a save in flight that %s after a success sends and shows nothing",
    async (how) => {
      const { client, router } = await open();
      let answer!: () => void;
      server.before(
        "person_update",
        () =>
          new Promise<void>((resolve, reject) => {
            answer = () => {
              if (how === "lands") resolve();
              else reject(how === "is stale" ? { kind: "conflict", key: "conflict.stale" } : { kind: "storage" });
            };
          }),
      );
      type("Archi");
      await tick(1000);
      expect(patches()).toHaveLength(1);
      type("Architecte");
      await maintenance(true);
      // `again` is asked for: a second save would follow the first.
      fireEvent.keyDown(field(), { key: "Enter" });
      await restored(old());
      const gets = server.of("person_get").length;
      answer();
      await tick(0);
      await maintenance(false);
      await tick(LONG_MS);
      await act(() => flushAll());
      expect(patches()).toHaveLength(1);
      expect(server.of("person_get")).toHaveLength(gets);
      expect(client.getQueryData(["person", "p1"])).toBeUndefined();
      server.persons.set("p1", old());
      await show(router);
      expect(field()).toHaveValue("Ancienne");
    },
  );

  it("a save in flight that lands before a failure: what was typed since is saved after it", async () => {
    await open();
    const release = server.hold("person_update");
    type("Archi");
    await tick(1000);
    type("Architecte");
    await maintenance(true);
    release();
    await tick(LONG_MS);
    expect(patches()).toEqual([{ profession: "Archi" }]);
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    await tick(0);
    expect(patches()).toEqual([{ profession: "Archi" }, { profession: "Architecte" }]);
  });

  it("a save the maintenance refused is sent again after a failure", async () => {
    await open();
    server.fail("person_update", { kind: "maintenance" });
    type("Architecte");
    await tick(1000);
    await maintenance(true);
    await maintenance(false);
    await tick(LONG_MS);
    expect(server.persons.get("p1")?.profession).toBe("Architecte");
  });
});

describe("a record deleted before the restore", () => {
  it("opens after it, and can be edited", async () => {
    const { router } = await open(async (user) => {
      await choose(user, "Supprimer définitivement…");
      await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
      await screen.findByRole("heading", { level: 1, name: "Personnes" });
    });
    expect(server.persons.size).toBe(0);
    await maintenance(true);
    await restored(old());
    await maintenance(false);
    await tick(LONG_MS);
    await show(router);
    expect(field()).toHaveValue("Ancienne");
    type("Notaire");
    await tick(1000);
    expect(patches()).toEqual([{ profession: "Notaire" }]);
    // Its cached copy follows a change made elsewhere again.
    server.change("p1", { profession: "Avocate" });
    await act(() => events.entityChanged.emit({ entity: "person", ids: ["p1"], source: "mcp" }));
    await tick(1000);
    expect(field()).toHaveValue("Avocate");
  });
});

describe("the toasts", () => {
  it.each(["before", "after"])("no « Annuler » of an archive answered %s the restore is left", async (when) => {
    let release = () => {};
    await open(async (user) => {
      if (when === "after") release = server.hold("person_archive");
      await choose(user, "Archiver");
      if (when === "before") await waitFor(() => expect(messages()).toEqual(["Personne archivée"]));
      else await waitFor(() => expect(server.of("person_archive")).toHaveLength(1));
    });
    await maintenance(true);
    await restored(old());
    release();
    await tick(0);
    expect(messages()).toEqual([]);
    await maintenance(false);
    await tick(RESTORE_MIN_MS);
    expect(messages()).toEqual(["Restauration terminée."]);
  });

  it("an « Annuler » still running says nothing after the restore", async () => {
    let release = () => {};
    await open(async (user) => {
      await choose(user, "Archiver");
      await waitFor(() => expect(getToasts()).toHaveLength(1));
      release = server.hold("person_restore");
      void runUndo(getToasts()[0]?.id ?? "");
    });
    await maintenance(true);
    await restored(old());
    release();
    await tick(0);
    expect(messages()).toEqual([]);
  });
});

it("a creation answered after the restore neither says so nor opens its page", async () => {
  let release = () => {};
  const { router } = await open(async (user) => {
    await user.keyboard("{Meta>}n{/Meta}");
    await screen.findByRole("dialog", { name: "Nouvelle personne" });
    release = server.hold("person_create");
    await user.keyboard("Zola{Enter}");
    await waitFor(() => expect(server.of("person_create")).toHaveLength(1));
  });
  await maintenance(true);
  await restored(old());
  release();
  await tick(0);
  expect(messages()).toEqual([]);
  await maintenance(false);
  await tick(LONG_MS);
  expect(router.state.location.pathname).toBe("/");
});
