import {
  createContext,
  type FormEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type FieldErrors, type FieldValues, FormProvider, type UseFormReturn } from "react-hook-form";
import { type MessageKey, tn } from "@/i18n";

/** A typed draft that does not parse: the field's name and the `MessageKey` to show. */
type DraftCheck = () => { name: string; error: MessageKey } | null;

interface FormDrafts {
  register: (check: DraftCheck) => () => void;
}

const FormDraftsContext = createContext<FormDrafts | null>(null);

/** Lets a parsed field (date, money…) tell the form, at submit, that its text is not a value. */
export function useDraftRegistry(): FormDrafts | null {
  return useContext(FormDraftsContext);
}

export interface FormProps<V extends FieldValues> {
  form: UseFormReturn<V>;
  /** A rejection is rethrown by react-hook-form (an unhandled rejection): catch it here, e.g. with `mapAppErrorToForm`. */
  onSubmit: (values: V) => void | Promise<void>;
  children: ReactNode;
  id?: string;
  className?: string;
}

/** The names of the fields in error, `address.city` style. */
function errorNames(errors: FieldErrors, prefix = ""): string[] {
  return Object.entries(errors).flatMap(([key, value]) => {
    if (!value || typeof value !== "object") return [];
    const name = `${prefix}${key}`;
    if ("type" in value && "message" in value) return [name];
    return errorNames(value as FieldErrors, `${name}.`);
  });
}

/**
 * `<form noValidate>` bound to a react-hook-form `form`. A failed submit says « 2 champs à corriger » in a polite live
 * region and focuses the first invalid control in DOM order (kit-ux.md §2.2). Unparsable typed drafts count as errors.
 */
export function Form<V extends FieldValues>({ form, onSubmit, children, id, className }: FormProps<V>) {
  const formRef = useRef<HTMLFormElement>(null);
  const checks = useRef(new Set<DraftCheck>());
  const [summary, setSummary] = useState("");
  const drafts = useMemo<FormDrafts>(
    () => ({
      register: (check) => {
        checks.current.add(check);
        return () => void checks.current.delete(check);
      },
    }),
    [],
  );

  /** Says how many fields are wrong and focuses the first one. `extra`: fields whose typed text does not parse. */
  const reportInvalid = useCallback((errors: FieldErrors<V>, extra: readonly string[] = []) => {
    setSummary(tn("form.errors_summary", new Set([...errorNames(errors), ...extra]).size));
    // After react-hook-form's own focus (registration order), so DOM order wins.
    setTimeout(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
  }, []);

  // The summary is spoken once per failed submit: clear it so the same text can be announced again.
  useEffect(() => {
    if (!summary) return;
    const handle = setTimeout(() => setSummary(""), 3000);
    return () => clearTimeout(handle);
  }, [summary]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    // A typed text that is not a value (« 12,345 € ») is an error the schema never sees: it wins over the value.
    const bad = [...checks.current].flatMap((check) => check() ?? []);
    const markBad = () => {
      for (const { name, error } of bad) form.setError(name as never, { type: "parse", message: error });
    };
    await form.handleSubmit(
      async (values) => {
        if (bad.length === 0) return onSubmit(values);
        markBad();
        reportInvalid(
          {},
          bad.map((b) => b.name),
        );
      },
      (errors) => {
        markBad();
        reportInvalid(
          errors,
          bad.map((b) => b.name),
        );
      },
    )(event);
  };

  return (
    <FormProvider {...form}>
      <FormDraftsContext.Provider value={drafts}>
        <form ref={formRef} id={id} className={className} noValidate onSubmit={submit}>
          {children}
          <div role="status" aria-live="polite" className="sr-only">
            {summary}
          </div>
        </form>
      </FormDraftsContext.Provider>
    </FormProvider>
  );
}
