import { describe, expect, it } from "vitest";
import type { NumberingPreview_Serialize } from "@/bindings";
import { todayLocalDate } from "@/lib/format";
import { IpcError } from "@/lib/ipc";
import { status } from "@/test/clients";
import {
  type ClientChoice,
  defaultStatus,
  initialValues,
  type MatterValues,
  matterInput,
  matterSchema,
} from "./matterForm";
import { otherReference, type ReferenceInput, referenceState, refusalOf, sentReference } from "./reference";

const AREA_CODE = { field: "practice_area_id", key: "numbering.area_code_missing" };
const CLIENT_CODE = { field: "client.short_code", key: "numbering.client_short_code_missing" };

const answer = (data: Partial<NumberingPreview_Serialize>, fields: Partial<ReferenceInput["preview"]> = {}) => ({
  data: { reference: null, next_value: null, errors: [], ...data },
  dataUpdatedAt: 100,
  isError: false,
  isPlaceholderData: false,
  ...fields,
});
const NONE = { data: undefined, dataUpdatedAt: 0, isError: false, isPlaceholderData: false };
const PREVIEW = answer({ reference: "2027-0012", next_value: 12 });
const area = { id: "a1", label: "Droit rural" };

const input = (fields: Partial<ReferenceInput> = {}): ReferenceInput => ({
  client: { id: "k1", name: "Hélène Aubry" },
  area: null,
  preview: PREVIEW,
  draft: { mode: "automatic" },
  refusal: null,
  ...fields,
});
const automatic = (fields: Partial<ReferenceInput>) => referenceState(input(fields)).automatic;

describe("the automatic reference", () => {
  it("waits for a client, whatever an earlier choice left", () => {
    expect(automatic({ client: null })).toEqual({ kind: "waiting_client" });
  });

  it("is calculated, then shown", () => {
    expect(automatic({ preview: NONE })).toEqual({ kind: "loading" });
    expect(automatic({})).toEqual({ kind: "preview", reference: "2027-0012", refreshing: false });
  });

  it("keeps the previous reference, not the previous lack, while it is calculated again", () => {
    expect(automatic({ preview: { ...PREVIEW, isPlaceholderData: true } })).toMatchObject({
      reference: "2027-0012",
      refreshing: true,
    });
    const lacking = answer({ errors: [CLIENT_CODE] }, { isPlaceholderData: true });
    expect(automatic({ preview: lacking })).toEqual({ kind: "loading" });
  });

  it("says what is missing, the area first", () => {
    const client = { kind: "client_without_code", clientId: "k1", name: "Hélène Aubry" };
    expect(automatic({ preview: answer({ errors: [AREA_CODE] }) })).toEqual({
      kind: "missing",
      missing: [{ kind: "area_required" }],
      refused: false,
    });
    expect(automatic({ area, preview: answer({ errors: [AREA_CODE] }) })).toMatchObject({
      missing: [{ kind: "area_without_code", label: "Droit rural" }],
    });
    expect(automatic({ preview: answer({ errors: [CLIENT_CODE] }) })).toMatchObject({ missing: [client] });
    expect(automatic({ area, preview: answer({ errors: [CLIENT_CODE, AREA_CODE] }) })).toMatchObject({
      missing: [{ kind: "area_without_code", label: "Droit rural" }, client],
    });
  });

  it("fails on an unread preview, an unexpected error or an empty answer", () => {
    const wrongList = { field: "practice_area_id", key: "ref.wrong_list" };
    for (const preview of [{ ...NONE, isError: true }, answer({ errors: [AREA_CODE, wrongList] }), answer({})]) {
      expect(automatic({ preview })).toEqual({ kind: "failed" });
    }
  });
});

describe("a refused creation", () => {
  const refusal = { clientId: "k1", areaId: null, key: AREA_CODE.key, at: 200 };

  it("is read from the numbering errors only", () => {
    const error = (key: string) => new IpcError({ kind: "validation", field: "x", key });
    expect(refusalOf(error(AREA_CODE.key), "k1", null)).toMatchObject({ clientId: "k1", key: AREA_CODE.key });
    expect(refusalOf(error(CLIENT_CODE.key), "k1", "a1")).toMatchObject({ areaId: "a1", key: CLIENT_CODE.key });
    expect(refusalOf(error("matter.too_long"), "k1", null)).toBeNull();
    expect(refusalOf(new IpcError({ kind: "storage" }), "k1", null)).toBeNull();
  });

  it("wins over a preview from before it", () => {
    expect(automatic({ refusal })).toEqual({ kind: "missing", missing: [{ kind: "area_required" }], refused: true });
    expect(automatic({ refusal, preview: NONE })).toMatchObject({ kind: "missing", refused: true });
  });

  it("still says all that the preview lacked: the server names the first lack only", () => {
    const both = answer({ errors: [AREA_CODE, CLIENT_CODE] });
    const client = { kind: "client_without_code", clientId: "k1", name: "Hélène Aubry" };
    const all = { kind: "missing", missing: [{ kind: "area_required" }, client], refused: true };
    expect(automatic({ refusal, preview: both })).toEqual(all);
    // That of the previous choice says nothing of this one.
    const previous = { ...both, isPlaceholderData: true };
    expect(automatic({ refusal, preview: previous })).toEqual({ ...all, missing: [{ kind: "area_required" }] });
  });

  it("gives way to a newer preview, and keeps its tone while something is still missing", () => {
    expect(automatic({ refusal, preview: { ...PREVIEW, dataUpdatedAt: 300 } })).toMatchObject({ kind: "preview" });
    const still = answer({ errors: [AREA_CODE] }, { dataUpdatedAt: 300 });
    expect(automatic({ refusal, preview: still })).toMatchObject({ kind: "missing", refused: true });
  });

  it("is forgotten with another area or client", () => {
    const preview = answer({ errors: [AREA_CODE] });
    expect(automatic({ refusal, area, preview })).toMatchObject({ kind: "missing", refused: false });
    expect(automatic({ refusal, client: { id: "k2", name: "B" }, preview })).toMatchObject({ refused: false });
  });
});

describe("the reference field", () => {
  const field = (text: string | null, fields: Partial<ReferenceInput> = {}) => {
    const state = referenceState(input({ draft: { mode: "manual", text }, ...fields }));
    return { ...state.field, hint: state.hint };
  };

  it("is closed while automatic", () => {
    expect(referenceState(input())).toMatchObject({ field: null, hint: "automatic" });
  });

  it("follows the preview until it is edited", () => {
    expect(field(null)).toEqual({ text: "2027-0012", edited: false, hint: "automatic" });
    expect(field(null, { client: null })).toEqual({ text: "", edited: false, hint: "automatic" });
    expect(field("ABC")).toEqual({ text: "ABC", edited: true, hint: "manual" });
    expect(field("  ")).toEqual({ text: "  ", edited: true, hint: "automatic" });
  });

  it("is sent only once edited and not blank", () => {
    expect(sentReference({ mode: "automatic" })).toBeUndefined();
    expect(sentReference({ mode: "manual", text: null })).toBeUndefined();
    expect(sentReference({ mode: "manual", text: "  " })).toBeUndefined();
    expect(sentReference({ mode: "manual", text: " ABC " })).toBe("ABC");
  });

  it("tells an allocated reference that differs from the preview", () => {
    const shown = referenceState(input()).automatic;
    expect(otherReference({ mode: "automatic" }, shown, "2027-0013")).toBe("2027-0013");
    expect(otherReference({ mode: "automatic" }, shown, "2027-0012")).toBeNull();
    expect(otherReference({ mode: "manual", text: "ABC" }, shown, "ABC")).toBeNull();
    expect(otherReference({ mode: "automatic" }, { kind: "loading" }, "2027-0013")).toBeNull();
  });
});

describe("the form", () => {
  const client: ClientChoice = { id: "k1", name: "Hélène Aubry", stage: "prospect", kind: "person" };
  const filled = (fields: Partial<MatterValues> = {}) => ({
    ...initialValues(client),
    title: " Divorce ",
    ...fields,
    client_id: client,
  });
  const issues = (values: MatterValues) =>
    matterSchema.safeParse(values).error?.issues.map(({ path, message }) => [path[0], message]);

  it("starts today, with the client of the page that opens it", () => {
    expect(initialValues(client)).toMatchObject({ client_id: client, opened_date: todayLocalDate(), status_id: "" });
  });

  it("requires a client, a title and a date", () => {
    expect(issues(filled())).toBeUndefined();
    expect(issues({ ...initialValues(null), title: " ", opened_date: null })).toEqual([
      ["client_id", "form.required"],
      ["title", "validation.matter.title_required"],
      ["opened_date", "form.required"],
    ]);
  });

  it("sends the filled fields only", () => {
    const today = todayLocalDate();
    expect(matterInput(filled())).toEqual({ client_id: "k1", title: "Divorce", opened_date: today });
    expect(
      matterInput(filled({ practice_area_id: "a1", status_id: "s1", reference: { mode: "manual", text: " 2027-X " } })),
    ).toEqual({
      client_id: "k1",
      title: "Divorce",
      opened_date: today,
      practice_area_id: "a1",
      status_id: "s1",
      reference: "2027-X",
    });
  });
});

describe("the default status", () => {
  const OFF = { active: false };
  it.each([
    ["the default when it is open", [status("a", "open", 0), status("b", "open", 1, { is_default: true })], "b"],
    [
      "the first active open one when the default is closed",
      [status("x", "open", 0, OFF), status("c", "closed", 1, { is_default: true }), status("a", "open", 2)],
      "a",
    ],
    ["none without an active open one", [status("a", "open", 0, OFF), status("c", "closed", 1)], undefined],
  ])("is %s", (_, statuses, id) => {
    expect(defaultStatus(statuses)?.id).toBe(id);
  });
});
