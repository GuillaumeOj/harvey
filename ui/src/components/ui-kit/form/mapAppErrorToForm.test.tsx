import { renderHook } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { describe, expect, it } from "vitest";
import { IpcError } from "@/lib/ipc";
import { mapAppErrorToForm, validationMessageKey } from "./mapAppErrorToForm";

function setup() {
  const { result } = renderHook(() =>
    useForm<{ name: string; amount: number }>({ defaultValues: { name: "", amount: 0 } }),
  );
  const form = result.current;
  form.register("name");
  form.register("amount");
  return form;
}

/** The live errors (`formState` is a render-time snapshot). */
const errors = (form: ReturnType<typeof setup>) => form.control._formState.errors;

describe("validationMessageKey", () => {
  it("prefixes a bare key, keeps a prefixed one, falls back for an unknown one", () => {
    expect(validationMessageKey("amount.overflow")).toBe("validation.amount.overflow");
    expect(validationMessageKey("validation.required")).toBe("validation.required");
    expect(validationMessageKey("settings.invalid_value")).toBe("validation.settings.invalid_value");
    expect(validationMessageKey("nope.nothing")).toBe("error.validation");
  });
});

describe("mapAppErrorToForm", () => {
  it("sets the catalog message on a registered field, focuses it and returns true", () => {
    const form = setup();
    const focused: string[] = [];
    form.setFocus = ((name: string) => focused.push(name)) as typeof form.setFocus;
    const handled = mapAppErrorToForm({ kind: "validation", field: "amount", key: "amount.overflow" }, form);
    expect(handled).toBe(true);
    expect(errors(form).amount?.message).toBe("Ce montant est trop élevé.");
    expect(focused).toEqual(["amount"]);
  });

  it("reads the AppError of an IpcError and falls back to the generic message", () => {
    const form = setup();
    const err = new IpcError({ kind: "validation", field: "name", key: "unknown.key" });
    expect(mapAppErrorToForm(err, form)).toBe(true);
    expect(errors(form).name?.message).toBe("Certaines informations ne sont pas valides.");
  });

  it("does not treat the prefix of a nested field as a field", () => {
    const { result } = renderHook(() =>
      useForm<{ client: { name: string } }>({ defaultValues: { client: { name: "" } } }),
    );
    const form = result.current;
    form.register("client.name");
    expect(mapAppErrorToForm({ kind: "validation", field: "client", key: "validation.required" }, form)).toBe(false);
    expect(mapAppErrorToForm({ kind: "validation", field: "client.name", key: "validation.required" }, form)).toBe(
      true,
    );
  });

  it("returns false for a field that has left the screen", () => {
    const form = setup();
    const { ref } = form.register("name");
    const element = document.createElement("input");
    ref(element);
    expect(mapAppErrorToForm({ kind: "validation", field: "name", key: "validation.required" }, form)).toBe(true);
    form.clearErrors();
    ref(null);
    expect(mapAppErrorToForm({ kind: "validation", field: "name", key: "validation.required" }, form)).toBe(false);
  });

  it("returns false and touches nothing for other kinds, unknown fields and non-errors", () => {
    const form = setup();
    expect(mapAppErrorToForm({ kind: "conflict", key: "conflict.stale" }, form)).toBe(false);
    expect(mapAppErrorToForm({ kind: "validation", field: "missing", key: "validation.required" }, form)).toBe(false);
    expect(mapAppErrorToForm(new Error("boom"), form)).toBe(false);
    expect(mapAppErrorToForm(null, form)).toBe(false);
    expect(errors(form)).toEqual({});
  });
});
