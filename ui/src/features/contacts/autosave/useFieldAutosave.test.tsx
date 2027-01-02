import type { QueryClient } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  discardAutosaves,
  flushAll,
  holdAutosaves,
  installFlushListeners,
  resetRegistry,
} from "@/components/editor/autosave/registry";
import { AutosaveSession } from "@/components/editor/autosave/session";
import {
  DEBOUNCE_MS,
  SAVED_FADE_MS,
  SAVED_VISIBLE_MS,
  SAVING_VISIBLE_AFTER_MS,
} from "@/components/ui-kit/form/saveTiming";
import { modelMarkdown, modelRebase, p, sameContent } from "@/test/autosave";
import { company, FakeContacts, person, wrapperOf } from "@/test/contacts";
import { teardownTauriMocks, unmount } from "@/test/tauri";
import { companyFields, saveCompanyFields } from "../companyFields";
import { resetGone } from "../gone";
import { type Company, detailKey, type Person } from "../keys";
import { personFields, savePersonFields } from "../personFields";
import { useCompany, usePerson } from "../queries";
import { richTextAdapter } from "../richText";
import { deleteRecord, reload, writeRecord } from "../writes";
import { fieldAutosaveCount, resetFieldAutosaves } from "./fieldAutosave";
import { useFieldAutosave } from "./useFieldAutosave";

let server: FakeContacts;
let client: QueryClient;

beforeEach(() => {
  server = new FakeContacts();
  server.persons.set("p1", person());
  server.companies.set("c1", company());
  client = server.client();
  vi.useFakeTimers();
});

afterEach(async () => {
  unmount();
  resetFieldAutosaves();
  resetRegistry();
  resetGone();
  await teardownTauriMocks();
});

/** Lets the pending writes and renders run. */
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

function renderPerson(options: { onSaved?: (fields: string[]) => void } = {}) {
  return renderHook(
    () => {
      const record = usePerson("p1").data as Person;
      return useFieldAutosave({
        key: "person:p1",
        record,
        fields: personFields,
        save: savePersonFields(client, "p1"),
        ...(options.onSaved && { onSaved: options.onSaved }),
      });
    },
    { wrapper: wrapperOf(client) },
  );
}

function renderCompany() {
  return renderHook(
    () => {
      const record = useCompany("c1").data as Company;
      return useFieldAutosave({
        key: "company:c1",
        record,
        fields: companyFields,
        save: saveCompanyFields(client, "c1"),
      });
    },
    { wrapper: wrapperOf(client) },
  );
}

type View = ReturnType<typeof renderPerson>;
type Field = Parameters<View["result"]["current"]["field"]>[0];

const type = (view: View, field: Field, text: string) => act(() => view.result.current.field(field).onChange(text));
const blur = (view: View, field: Field) => act(() => view.result.current.field(field).onBlur());
const read = (view: View, field: Field) => view.result.current.field(field);
const key = (view: View, field: Field, pressed: string) => {
  const preventDefault = vi.fn();
  act(() => read(view, field).onKeyDown({ key: pressed, preventDefault, nativeEvent: {} } as never));
  return preventDefault;
};
const patches = () => server.of("person_update").map((args) => args.patch);
const stored = () => server.persons.get("p1") as Person;
/** The refetch an `entity_changed` causes. */
const refetch = async () => {
  await act(() => client.invalidateQueries({ queryKey: detailKey({ entity: "person", id: "p1" }) }));
  await settle();
};

describe("saving", () => {
  it("saves 600 ms after the last keystroke, with the cached version", async () => {
    const onSaved = vi.fn();
    const view = renderPerson({ onSaved });
    type(view, "profession", "Archi");
    await settle(DEBOUNCE_MS - 1);
    type(view, "profession", "Architecte ");
    await settle(DEBOUNCE_MS);
    expect(patches()).toEqual([{ profession: "Architecte" }]);
    expect(server.of("person_update")[0]?.expectedUpdatedAt).toBe(person().updated_at);
    // The trailing space stays as typed until the blur.
    expect(read(view, "profession")).toMatchObject({ value: "Architecte ", feedback: "shown", error: undefined });
    expect(onSaved).toHaveBeenCalledWith(["profession"]);
    await settle(SAVED_VISIBLE_MS);
    expect(read(view, "profession").feedback).toBe("fading");
    await settle(SAVED_FADE_MS);
    expect(read(view, "profession").feedback).toBeNull();
  });

  it("saves on blur and ↩, and reverts on Échap", async () => {
    const view = renderPerson();
    type(view, "first_name", "Claude");
    blur(view, "first_name");
    await settle();
    type(view, "last_name", "Durand");
    expect(key(view, "last_name", "Enter")).toHaveBeenCalled();
    await settle();
    expect(patches()).toEqual([{ first_name: "Claude" }, { last_name: "Durand" }]);
    type(view, "profession", "x");
    expect(key(view, "profession", "Escape")).toHaveBeenCalled();
    expect(key(view, "profession", "Escape")).not.toHaveBeenCalled();
    expect(key(view, "profession", "a")).not.toHaveBeenCalled();
    await settle(DEBOUNCE_MS);
    expect(patches()).toHaveLength(2);
    expect(read(view, "profession").value).toBe("");
  });

  it("leaves the ↩ of an input method composition alone", async () => {
    const view = renderPerson();
    type(view, "profession", "x");
    const preventDefault = vi.fn();
    act(() =>
      read(view, "profession").onKeyDown({ key: "Enter", preventDefault, nativeEvent: { isComposing: true } } as never),
    );
    expect(preventDefault).not.toHaveBeenCalled();
    expect(patches()).toEqual([]);
  });

  it("sends nothing for a text that means what is stored", async () => {
    const view = renderPerson();
    type(view, "first_name", " Camille ");
    await settle(DEBOUNCE_MS);
    expect(read(view, "first_name").value).toBe(" Camille ");
    blur(view, "first_name");
    await settle();
    expect(read(view, "first_name").value).toBe("Camille");
    expect(patches()).toEqual([]);
  });

  it("keeps a trailing space typed before a pause, through the save and the refetch", async () => {
    const view = renderPerson();
    type(view, "profession", "Chef ");
    await settle(DEBOUNCE_MS);
    expect(patches()).toEqual([{ profession: "Chef" }]);
    expect(read(view, "profession")).toMatchObject({ value: "Chef ", feedback: "shown" });
    await refetch();
    expect(read(view, "profession").value).toBe("Chef ");
    server.change("p1", { birth_place: "Lyon" });
    await refetch();
    expect(read(view, "profession").value).toBe("Chef ");
    blur(view, "profession");
    await settle();
    expect(read(view, "profession").value).toBe("Chef");
    expect(patches()).toHaveLength(1);
  });

  it("clears the civility with « none », chosen at once", async () => {
    server.change("p1", { civility: "madame" });
    client = server.client();
    const view = renderPerson();
    type(view, "civility", "");
    act(() => read(view, "civility").commit());
    await settle();
    type(view, "civility", "monsieur");
    act(() => read(view, "civility").commit());
    await settle();
    expect(patches()).toEqual([{ civility: "none" }, { civility: "monsieur" }]);
  });

  it("shows « Enregistrement… » for a slow save only, and saves what was typed meanwhile after it", async () => {
    const view = renderPerson();
    const release = server.hold("person_update");
    type(view, "profession", "Ar");
    await settle(DEBOUNCE_MS + SAVING_VISIBLE_AFTER_MS);
    expect(read(view, "profession").feedback).toBe("saving");
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    expect(server.of("person_update")).toHaveLength(1);
    release();
    await settle();
    expect(patches()).toEqual([{ profession: "Ar" }, { profession: "Architecte" }]);
    expect(stored().profession).toBe("Architecte");
    expect(read(view, "profession").note).toBeNull();
  });

  it("never conflicts with itself: two fields at once", async () => {
    const view = renderPerson();
    const release = server.hold("person_update");
    type(view, "profession", "Architecte");
    type(view, "birth_place", "Lyon");
    await settle(DEBOUNCE_MS);
    release();
    await settle();
    expect(stored()).toMatchObject({ profession: "Architecte", birth_place: "Lyon" });
    expect(server.of("person_update")).toHaveLength(2);
    expect(server.of("person_get")).toHaveLength(0);
    expect(read(view, "birth_place").note).toBeNull();
  });
});

describe("notes and fields of one record", () => {
  const session = () => {
    const adapter = richTextAdapter(client, { entity: "person", id: "p1" });
    return new AutosaveSession(adapter.recordKey, null, stored().updated_at, {
      save: adapter.save,
      fetchLatest: adapter.fetchLatest,
      // The core also rebases, appending nothing, when only another field moved; the shared model does not.
      rebase: async (base, unconfirmed, local, latest) =>
        sameContent(base, latest) && !sameContent(local, latest)
          ? { status: "ok", data: { kind: "rebased", document: local ?? [], appended: 0 } }
          : modelRebase(base, unconfirmed, local, latest),
      toMarkdown: modelMarkdown,
      debounceMs: 0,
    });
  };

  it("a field save then a notes save: the session rebases silently", async () => {
    const view = renderPerson();
    const notes = session();
    type(view, "profession", "Architecte");
    blur(view, "profession");
    await settle();
    notes.edit([p("Appeler lundi")]);
    await settle(1);
    expect(notes.getSnapshot()).toMatchObject({ status: "saved", notice: null });
    expect(stored().notes).toHaveLength(1);
  });

  it("a notes save then a field save: the field sends the new version", async () => {
    const view = renderPerson();
    const notes = session();
    notes.edit([p("Appeler lundi")]);
    await settle(1);
    type(view, "profession", "Architecte");
    blur(view, "profession");
    await settle();
    expect(server.of("person_update")).toHaveLength(2);
    expect(server.of("person_get")).toHaveLength(0);
    expect(read(view, "profession").note).toBeNull();
    notes.edit([]);
    await settle(1);
    expect(stored().notes).toBeNull();
  });

  it("a pending notes save of a deleted record raises no notice", async () => {
    const notes = session();
    await act(() => deleteRecord(client, { entity: "person", id: "p1" }));
    notes.edit([p("Perdu")]);
    await settle(1);
    expect(notes.getSnapshot().notice).toBeNull();
    expect(server.of("person_update")).toHaveLength(0);
  });
});

describe("a change made elsewhere during an edit", () => {
  it("refetch first: the field is not saved, and retry writes over it", async () => {
    const view = renderPerson();
    type(view, "profession", "Architecte");
    server.change("p1", { profession: "Notaire", birth_place: "Lyon" });
    await refetch();
    expect(read(view, "birth_place").value).toBe("Lyon");
    expect(read(view, "profession").value).toBe("Architecte");
    await settle(DEBOUNCE_MS);
    expect(server.of("person_update")).toHaveLength(0);
    expect(read(view, "profession").note).toBe("conflict");
    blur(view, "profession");
    await settle();
    expect(server.of("person_update")).toHaveLength(0);

    act(() => read(view, "profession").retry());
    await settle();
    expect(stored().profession).toBe("Architecte");
    expect(read(view, "profession").note).toBeNull();
  });

  it("stale write: the record is read again and nothing is written over the change", async () => {
    const view = renderPerson();
    type(view, "profession", "Architecte");
    server.change("p1", { profession: "Notaire" });
    await settle(DEBOUNCE_MS);
    expect(stored().profession).toBe("Notaire");
    expect(read(view, "profession")).toMatchObject({ note: "conflict", value: "Architecte" });
    expect(server.of("person_update")).toHaveLength(1);
    expect(server.of("person_get")).toHaveLength(1);
  });

  it("stale write on another field: sent again silently", async () => {
    const view = renderPerson();
    type(view, "profession", "Architecte");
    server.change("p1", { birth_place: "Lyon" });
    await settle(DEBOUNCE_MS);
    expect(stored()).toMatchObject({ profession: "Architecte", birth_place: "Lyon" });
    expect(read(view, "profession").note).toBeNull();
  });

  it("stale twice: the notice shows", async () => {
    const view = renderPerson();
    server.fail("person_update", { kind: "conflict", key: "conflict.stale" });
    server.fail("person_update", { kind: "conflict", key: "conflict.stale" });
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    expect(read(view, "profession").note).toBe("conflict");
    act(() => read(view, "profession").retry());
    await settle();
    expect(stored().profession).toBe("Architecte");
  });

  it("drops a draft typed back to what it was, and one that equals the other writer's", async () => {
    const view = renderPerson();
    type(view, "profession", "x");
    type(view, "profession", "");
    type(view, "birth_place", "Lyon");
    server.change("p1", { profession: "Notaire", birth_place: "Lyon" });
    await refetch();
    expect(read(view, "profession").value).toBe("Notaire");
    await settle(DEBOUNCE_MS);
    expect(server.of("person_update")).toHaveLength(0);
    expect(read(view, "birth_place").note).toBeNull();
  });
});

describe("a notice about text that no longer differs", () => {
  it("goes once the user types what is stored, so the group is saved at quit", async () => {
    const view = renderCompany();
    const field = (name: "siren" | "siret") => view.result.current.field(name);
    act(() => field("siren").onChange("732829320"));
    server.change("c1", { siren: "552081317" });
    act(() => field("siren").onBlur());
    await settle();
    expect(field("siren").note).toBe("conflict");
    act(() => field("siren").onChange("552081317"));
    expect(field("siren").note).toBeNull();
    act(() => field("siret").onChange("55208131700000"));
    await act(() => flushAll());
    expect(server.companies.get("c1")?.siret).toBe("55208131700000");
  });
});

describe("Échap already used by the control", () => {
  it("keeps the text when the event was prevented (a combobox closing its list)", async () => {
    const view = renderPerson();
    await settle();
    type(view, "profession", "Arch");
    const event = { key: "Escape", defaultPrevented: true, preventDefault: vi.fn(), nativeEvent: {} };
    act(() => read(view, "profession").onKeyDown(event as never));
    expect(read(view, "profession").value).toBe("Arch");
  });
});

describe("a record passed down as a prop", () => {
  it("is not taken back over the answer of a save, before the parent renders again", async () => {
    const before = client.getQueryData<Person>(detailKey({ entity: "person", id: "p1" })) as Person;
    const view = renderHook(
      ({ record }) =>
        useFieldAutosave({
          key: "person:p1",
          record,
          fields: personFields,
          save: savePersonFields(client, "p1"),
        }),
      { wrapper: wrapperOf(client), initialProps: { record: before } },
    );
    const release = server.hold("person_update");
    act(() => view.result.current.field("first_name").onChange("Claude"));
    act(() => view.result.current.field("first_name").onBlur());
    await settle();
    // Typed back to the former name while the save is in flight: still to be saved.
    act(() => view.result.current.field("first_name").onChange("Camille"));
    release();
    await settle(DEBOUNCE_MS);
    expect(server.persons.get("p1")?.first_name).toBe("Camille");
  });
});

describe("errors", () => {
  it("puts a validation error under its field", async () => {
    const view = renderPerson();
    server.fail("person_update", { kind: "validation", field: "last_name", key: "person.last_name_required" });
    type(view, "last_name", "");
    await settle(DEBOUNCE_MS);
    expect(read(view, "last_name")).toMatchObject({ value: "", error: "Saisissez le nom." });
    type(view, "last_name", "D");
    expect(read(view, "last_name").error).toBeUndefined();
  });

  it("shows any other failure on the field, and holds through maintenance", async () => {
    const view = renderPerson();
    server.fail("person_update");
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    expect(read(view, "profession").error).toBe("L’enregistrement a échoué. Réessayez.");
    server.fail("person_update", { kind: "maintenance" });
    blur(view, "profession");
    await settle();
    expect(read(view, "profession").note).toBe("maintenance");
  });

  it("sends nothing during a restore, and saves once it has failed", async () => {
    const view = renderPerson();
    type(view, "profession", "Architecte");
    act(() => holdAutosaves(true));
    type(view, "birth_place", "Nantes");
    blur(view, "birth_place");
    await settle(DEBOUNCE_MS);
    await act(() => flushAll());
    expect(server.of("person_update")).toHaveLength(0);
    expect(read(view, "profession")).toMatchObject({ value: "Architecte", note: null, error: undefined });
    act(() => holdAutosaves(false));
    await settle();
    expect(stored()).toMatchObject({ profession: "Architecte", birth_place: "Nantes" });
  });

  it("holds a page opened during a restore", async () => {
    holdAutosaves(true);
    const view = renderPerson();
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    expect(server.of("person_update")).toHaveLength(0);
    act(() => holdAutosaves(false));
    await settle();
    expect(stored().profession).toBe("Architecte");
  });

  it("answers a flush at once when a restore starts, whatever is in flight", async () => {
    const view = renderPerson();
    const release = server.hold("person_update");
    type(view, "profession", "Architecte");
    const flushed = flushAll();
    holdAutosaves(true);
    await flushed;
    release();
    await settle();
    expect(stored().profession).toBe("Architecte");
  });

  it("leaves a conflict to the user when a restore has failed", async () => {
    const view = renderPerson();
    server.change("p1", { profession: "Avocate" });
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    expect(read(view, "profession").note).toBe("conflict");
    act(() => holdAutosaves(true));
    act(() => holdAutosaves(false));
    await settle();
    expect(stored().profession).toBe("Avocate");
    expect(read(view, "profession")).toMatchObject({ value: "Architecte", note: "conflict" });
  });

  it("discarded: nothing typed before or after is sent, and the next page gets another controller", async () => {
    const view = renderPerson();
    type(view, "profession", "Architecte");
    act(() => discardAutosaves());
    type(view, "profession", "Notaire");
    blur(view, "profession");
    await settle(DEBOUNCE_MS);
    await act(() => flushAll());
    view.unmount();
    await settle();
    expect(server.of("person_update")).toHaveLength(0);
    expect(fieldAutosaveCount()).toBe(0);
    const next = renderPerson();
    expect(read(next, "profession").value).toBe("");
    type(next, "profession", "Avocate");
    await settle(DEBOUNCE_MS);
    expect(patches()).toEqual([{ profession: "Avocate" }]);
  });

  it("discarded once its page has gone: a text storage was too busy to save is not sent later", async () => {
    const view = renderPerson();
    server.fail("person_update");
    server.fail("person_update");
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    // The page tries again as it leaves.
    view.unmount();
    await settle();
    expect(patches()).toHaveLength(2);
    expect(fieldAutosaveCount()).toBe(1);
    discardAutosaves();
    await settle(60_000);
    await act(() => flushAll());
    expect(patches()).toHaveLength(2);
    expect(fieldAutosaveCount()).toBe(0);
  });

  it("sends again, on flush, a text that storage was too busy to save", async () => {
    const view = renderPerson();
    server.fail("person_update");
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    view.unmount();
    await act(() => flushAll());
    expect(stored().profession).toBe("Architecte");
    expect(fieldAutosaveCount()).toBe(0);
  });

  it("does not put the error of an old text on the one typed meanwhile", async () => {
    const view = renderPerson();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.before("person_update", async () => {
      await held;
      throw { kind: "storage" };
    });
    type(view, "profession", "Ar");
    await settle(DEBOUNCE_MS);
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    release();
    await settle();
    expect(read(view, "profession").error).toBeUndefined();
    expect(stored().profession).toBe("Architecte");
  });

  it("forgets everything when the record turns out to be deleted", async () => {
    const view = renderPerson();
    server.persons.delete("p1");
    server.fail("person_update", { kind: "not_found" });
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    expect(read(view, "profession")).toMatchObject({ value: "", error: undefined, note: null });
    expect(fieldAutosaveCount()).toBe(0);
  });
});

describe("company groups", () => {
  it("saves the identifiers together on blur only, grouped for display", async () => {
    const view = renderCompany();
    const type = (field: "siren" | "siret" | "vat_number", text: string) =>
      act(() => view.result.current.field(field).onChange(text));
    type("siren", "732829320");
    type("vat_number", "fr 44 732829320");
    await settle(DEBOUNCE_MS * 2);
    expect(server.of("company_update")).toHaveLength(0);
    act(() => view.result.current.field("vat_number").onBlur());
    await settle();
    expect(server.of("company_update")[0]?.patch).toEqual({ siren: "732829320", vat_number: "FR44732829320" });
    expect(view.result.current.field("siren").value).toBe("732\u00a0829\u00a0320");
    expect(view.result.current.field("vat_number").value).toBe("FR44\u00a0732\u00a0829\u00a0320");
  });

  it("holds the group behind the field the server refuses", async () => {
    const view = renderCompany();
    server.fail("company_update", { kind: "validation", field: "siret", key: "company.siret_siren_mismatch" });
    act(() => view.result.current.field("siren").onChange("732829320"));
    act(() => view.result.current.field("siret").onChange("73282932000074"));
    act(() => view.result.current.field("siret").onBlur());
    await settle();
    expect(view.result.current.field("siret").error).toMatch(/SIREN/);
    expect(view.result.current.field("siren").note).toBe("held");
    await act(() => view.result.current.flush());
    expect(server.of("company_update")).toHaveLength(1);
  });

  it.each(["save", "revert"] as const)(
    "puts the error under the named field even when it was not sent, until a %s",
    async (then) => {
      const view = renderCompany();
      const field = (name: "siren" | "siret") => view.result.current.field(name);
      server.fail("company_update", { kind: "validation", field: "siret", key: "company.siret_siren_mismatch" });
      act(() => field("siren").onChange("732829320"));
      act(() => field("siren").onBlur());
      await settle();
      expect(field("siret").error).toMatch(/SIREN/);
      expect(field("siren")).toMatchObject({ error: undefined, note: "held" });
      if (then === "save") {
        act(() => field("siren").onChange("552081317"));
        act(() => field("siren").onBlur());
        await settle();
      } else {
        act(() => field("siren").onKeyDown({ key: "Escape", preventDefault: vi.fn(), nativeEvent: {} } as never));
      }
      expect(field("siret").error).toBeUndefined();
    },
  );

  it("flags only the identifier changed elsewhere, and holds the others", async () => {
    const view = renderCompany();
    act(() => view.result.current.field("siren").onChange("732829320"));
    act(() => view.result.current.field("siret").onChange("73282932000074"));
    server.change("c1", { siren: "552081317" });
    act(() => view.result.current.field("siret").onBlur());
    await settle();
    expect(view.result.current.field("siren").note).toBe("conflict");
    expect(view.result.current.field("siret").note).toBe("held");
    act(() => view.result.current.field("siren").retry());
    await settle();
    expect(server.companies.get("c1")).toMatchObject({ siren: "732829320", siret: "73282932000074" });
  });

  it.each(["after the notice", "while the refused save runs"])(
    "says an identifier typed beside a conflict is held: %s",
    async (when) => {
      const view = renderCompany();
      const field = (name: "siren" | "siret") => view.result.current.field(name);
      act(() => field("siren").onChange("732829320"));
      server.change("c1", { siren: "552081317" });
      act(() => field("siren").onBlur());
      if (when === "after the notice") await settle();
      act(() => field("siret").onChange("73282932000074"));
      act(() => field("siret").onBlur());
      await settle();
      expect(field("siren").note).toBe("conflict");
      expect(field("siret")).toMatchObject({ note: "held", value: "732\u00a0829\u00a0320\u00a000074" });
      act(() => field("siren").retry());
      await settle();
      expect(server.companies.get("c1")).toMatchObject({ siren: "732829320", siret: "73282932000074" });
    },
  );

  it("adds https to a website typed without a scheme, and leaves another scheme to the server", async () => {
    const view = renderCompany();
    act(() => view.result.current.field("website").onChange("exemple.fr"));
    act(() => view.result.current.field("website").onBlur());
    await settle();
    expect(view.result.current.field("website").value).toBe("https://exemple.fr");
    act(() => view.result.current.field("website").onChange("http://exemple.fr"));
    await settle(DEBOUNCE_MS * 2);
    expect(server.of("company_update")).toHaveLength(1);
    act(() => view.result.current.field("website").onBlur());
    await settle();
    expect(server.of("company_update").map((a) => a.patch)).toEqual([
      { website: "https://exemple.fr" },
      { website: "http://exemple.fr" },
    ]);
    act(() => view.result.current.field("website").onChange(""));
    act(() => view.result.current.field("website").onBlur());
    await settle();
    expect(server.companies.get("c1")?.website).toBeNull();
  });

  it("adds https to a host typed with a port", async () => {
    const view = renderCompany();
    act(() => view.result.current.field("website").onChange("exemple.fr:8443"));
    act(() => view.result.current.field("website").onBlur());
    await settle();
    expect(server.companies.get("c1")?.website).toBe("https://exemple.fr:8443");
  });

  it("does not send a text its check refuses", async () => {
    const save = vi.fn().mockResolvedValue(company());
    const view = renderHook(() =>
      useFieldAutosave({
        key: "company:checked",
        record: company(),
        fields: { ...companyFields, check: () => "Trop long." },
        save,
      }),
    );
    act(() => view.result.current.field("name").onChange("Autre"));
    await settle(DEBOUNCE_MS);
    expect(view.result.current.field("name").error).toBe("Trop long.");
    expect(save).not.toHaveBeenCalled();
  });
});

describe("leaving the page and quitting", () => {
  it("saves a pending field on unmount", async () => {
    const view = renderPerson();
    type(view, "profession", "Architecte");
    view.unmount();
    await settle();
    expect(stored().profession).toBe("Architecte");
    expect(fieldAutosaveCount()).toBe(0);
  });

  it("sends after a failed restore a field whose page left during it", async () => {
    const view = renderPerson();
    type(view, "profession", "Architecte");
    holdAutosaves(true);
    view.unmount();
    await settle();
    expect(server.of("person_update")).toHaveLength(0);
    holdAutosaves(false);
    await settle();
    expect(fieldAutosaveCount()).toBe(0);
    expect(stored().profession).toBe("Architecte");
  });

  it("answers quit once the pending field has landed", async () => {
    const quitReady = vi.fn().mockResolvedValue(null);
    let quit!: (event: { payload: { token: number } }) => void;
    const uninstall = installFlushListeners({
      quitRequested: {
        listen: async (handler) => {
          quit = handler;
          return () => {};
        },
      },
      quitReady,
    });
    await settle();
    const view = renderPerson();
    const release = server.hold("person_update");
    type(view, "profession", "Architecte");
    act(() => quit({ payload: { token: 7 } }));
    await settle();
    expect(quitReady).not.toHaveBeenCalled();
    release();
    await settle();
    expect(quitReady).toHaveBeenCalledWith(7);
    expect(stored().profession).toBe("Architecte");
    uninstall();
  });

  it("waits for what was typed during a save before resolving", async () => {
    const view = renderPerson();
    const release = server.hold("person_update");
    type(view, "profession", "Ar");
    await settle(DEBOUNCE_MS);
    type(view, "profession", "Architecte");
    let done = false;
    void flushAll().then(() => {
      done = true;
    });
    await settle();
    expect(done).toBe(false);
    release();
    await settle();
    expect(done).toBe(true);
    expect(stored().profession).toBe("Architecte");
  });

  it("keeps a conflicting field for the next visit, never resends it, and does not hold up quit", async () => {
    const view = renderPerson();
    type(view, "profession", "Architecte");
    server.change("p1", { profession: "Notaire" });
    await refetch();
    view.unmount();
    await settle(DEBOUNCE_MS);
    await act(() => flushAll());
    await act(() => flushAll());
    expect(stored().profession).toBe("Notaire");
    expect(fieldAutosaveCount()).toBe(1);

    const again = renderPerson();
    expect(read(again, "profession")).toMatchObject({ value: "Architecte", note: "conflict" });
    act(() => read(again, "profession").retry());
    await settle();
    expect(stored().profession).toBe("Architecte");
    again.unmount();
    expect(fieldAutosaveCount()).toBe(0);
  });

  it("keeps a refused field, without sending it again, until the record is deleted", async () => {
    const view = renderPerson();
    server.fail("person_update", { kind: "validation", field: "last_name", key: "person.too_long" });
    type(view, "last_name", "Très long");
    await settle(DEBOUNCE_MS);
    view.unmount();
    await act(() => flushAll());
    expect(server.of("person_update")).toHaveLength(1);
    expect(fieldAutosaveCount()).toBe(1);
    await act(() => deleteRecord(client, { entity: "person", id: "p1" }));
    expect(fieldAutosaveCount()).toBe(0);
  });

  it("drops a pending field of a record being deleted without a notice", async () => {
    const view = renderPerson();
    const release = server.hold("person_delete");
    let removed!: Promise<void>;
    act(() => {
      removed = deleteRecord(client, { entity: "person", id: "p1" });
    });
    type(view, "profession", "Architecte");
    await settle(DEBOUNCE_MS);
    release();
    await act(() => removed);
    await settle();
    expect(server.of("person_update")).toHaveLength(0);
    expect(read(view, "profession")).toMatchObject({ note: null, error: undefined });
  });

  it("reads the record again when the cache no longer holds it", async () => {
    client.removeQueries();
    await writeRecord(client, { entity: "person", id: "p1" }, () => ({ profession: "Architecte" }));
    expect(stored().profession).toBe("Architecte");
    await reload(client, { entity: "person", id: "p1" });
    expect(server.of("person_get")).toHaveLength(2);
  });
});
