import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IpcError } from "@/lib/ipc";
import { EMPTY_PROFILE, FILLED_PROFILE } from "@/test/firm";
import { DEBOUNCE_MS } from "../SettingRow";
import { FirmProfileForm } from "./FirmProfileForm";

const N = "\u00a0";
const field = (name: string) => screen.getByRole("textbox", { name });

afterEach(() => vi.useRealTimers());

describe("FirmProfileForm, onboarding variant", () => {
  it("renders the step's title, intro and the three plain groups, with no card and no feedback", () => {
    render(<FirmProfileForm variant="onboarding" profile={EMPTY_PROFILE} />);
    expect(screen.getByRole("heading", { level: 1, name: "Profil du cabinet" })).toBeInTheDocument();
    expect(screen.getByText(/Vous pourrez les compléter ou les modifier plus tard/)).toBeInTheDocument();
    for (const name of ["Cabinet", "Adresse", "Identifiants"]) {
      expect(screen.getByRole("heading", { level: 2, name })).toHaveClass("corps-fort");
      expect(screen.getByRole("group", { name })).not.toHaveClass("bg-surface-surface");
    }
    expect(field("Pays")).toHaveValue("France");
    expect(screen.getAllByRole("textbox")).toHaveLength(10);
  });

  it("reports the changed fields on each change, never saves, and leaves ↩ and Échap inert", async () => {
    const onChange = vi.fn();
    const onSave = vi.fn();
    render(<FirmProfileForm variant="onboarding" profile={FILLED_PROFILE} onChange={onChange} onSave={onSave} />);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(field("Ville"), { target: { value: "Lyon" } });
    expect(onChange).toHaveBeenLastCalledWith({ city: "Lyon" });
    fireEvent.change(field("SIREN"), { target: { value: "552081317" } });
    expect(onChange).toHaveBeenLastCalledWith({ city: "Lyon", siren: "552081317" });
    const enter = fireEvent.keyDown(field("Ville"), { key: "Enter" });
    expect(enter).toBe(false);
    expect(fireEvent.keyDown(field("Ville"), { key: "Escape" })).toBe(true);
    expect(field("Ville")).toHaveValue("Lyon");
    fireEvent.blur(field("SIREN"));
    expect(field("SIREN")).toHaveValue(`552${N}081${N}317`);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 2);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByText("Enregistré")).toBeNull();
  });

  it("shows the error of « Continuer » under its field and moves focus there; editing clears it", async () => {
    const error = new IpcError({ kind: "validation", field: "siren", key: "firm.siren_invalid" });
    const view = render(<FirmProfileForm variant="onboarding" profile={EMPTY_PROFILE} serverError={error} />);
    await waitFor(() => expect(field("SIREN")).toHaveFocus());
    expect(screen.getByText("Ce SIREN n’est pas valide. Il comporte 9 chiffres.")).toBeInTheDocument();
    expect(field("SIREN")).toHaveAttribute("aria-invalid", "true");

    // The next « Continuer » reveals the next failure: one error at a time.
    const next = new IpcError({ kind: "validation", field: "vat_number", key: "firm.vat_siren_mismatch" });
    view.rerender(<FirmProfileForm variant="onboarding" profile={EMPTY_PROFILE} serverError={next} />);
    await waitFor(() => expect(field("N° de TVA intracommunautaire")).toHaveFocus());
    expect(screen.queryByText("Ce SIREN n’est pas valide. Il comporte 9 chiffres.")).toBeNull();
    fireEvent.change(field("N° de TVA intracommunautaire"), { target: { value: "FR03" } });
    expect(screen.queryByText(/Les 9 derniers chiffres/)).toBeNull();
  });

  it("refreshes untouched fields from a new profile and reports again", () => {
    const onChange = vi.fn();
    const view = render(<FirmProfileForm variant="onboarding" profile={EMPTY_PROFILE} onChange={onChange} />);
    fireEvent.change(field("Ville"), { target: { value: "Lyon" } });
    view.rerender(
      <FirmProfileForm variant="onboarding" profile={{ ...EMPTY_PROFILE, bar: "Paris" }} onChange={onChange} />,
    );
    expect(field("Barreau")).toHaveValue("Paris");
    expect(field("Ville")).toHaveValue("Lyon");
    expect(onChange).toHaveBeenLastCalledWith({ city: "Lyon" });
  });

  it("disables its controls when asked", () => {
    render(<FirmProfileForm variant="onboarding" profile={EMPTY_PROFILE} disabled />);
    expect(field("Nom du cabinet")).toBeDisabled();
    expect(field("SIRET")).toBeDisabled();
  });
});

describe("FirmProfileForm, settings variant without a save callback", () => {
  it("saves nothing", () => {
    render(<FirmProfileForm variant="settings" profile={FILLED_PROFILE} />);
    fireEvent.change(field("Ville"), { target: { value: "Lyon" } });
    fireEvent.blur(field("Ville"));
    expect(field("Ville")).toHaveValue("Lyon");
  });

  it("shows a rejection that is not an app error as the generic one", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("boom"));
    render(<FirmProfileForm variant="settings" profile={FILLED_PROFILE} onSave={onSave} />);
    fireEvent.change(field("Ville"), { target: { value: "Lyon" } });
    fireEvent.blur(field("Ville"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Une erreur inattendue est survenue.");
  });
});
