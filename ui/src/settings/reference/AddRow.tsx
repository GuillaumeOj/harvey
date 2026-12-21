import { LoaderCircle } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import type { RefColor, RefList, RefSemantic, RefValue_Serialize as RefValue } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { ColorPicker } from "./ColorPicker";
import { FieldError } from "./FieldError";
import {
  cleanCode,
  codeProblem,
  colorName,
  defaultSemantic,
  firstFreeColor,
  isComputed,
  LABEL_MAX,
  labelProblem,
  REF_LISTS,
  refErrorTarget,
  semanticName,
} from "./model";
import type { RefCreateInput } from "./useRefMutations";

type Field = "label" | "code" | "semantic";

export interface AddRowProps {
  list: RefList;
  values: readonly RefValue[];
  compact: boolean;
  onAdd: (input: RefCreateInput) => Promise<RefValue>;
  onAdded: (value: RefValue) => void;
  onCancel: () => void;
  /** A failure that is not a field's (not found, maintenance): the list handles it. */
  onElsewhere: (target: ReturnType<typeof refErrorTarget>) => void;
}

/**
 * « Ajouter une valeur » open (ux §5.1): label, colour, then the équivalence (status lists) or the code (practice
 * areas). `↩` adds, `Échap` cancels. After an add the row stays open, emptied, focus back in the label.
 */
export function AddRow({ list, values, compact, onAdd, onAdded, onCancel, onElsewhere }: AddRowProps) {
  const def = REF_LISTS[list];
  const uid = useId();
  const [label, setLabel] = useState("");
  const [color, setColor] = useState<RefColor>(() => firstFreeColor(values));
  const [semantic, setSemantic] = useState<RefSemantic | null>(() => defaultSemantic(list, values));
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field | "row", string | undefined>>>({});
  const [busy, setBusy] = useState(false);
  const labelRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const semanticRef = useRef<HTMLButtonElement>(null);
  const focusField = (field: Field) =>
    ({ label: labelRef, code: codeRef, semantic: semanticRef })[field].current?.focus();

  const status = def.semantics.length > 0;
  const withCode = def.code === "editable";
  const helpId = `${uid}-help`;

  const submit = async () => {
    if (busy) return;
    const problems: Partial<Record<Field, string>> = {};
    const labelKey = labelProblem(label);
    if (labelKey) problems.label = t(labelKey);
    if (status && semantic === null) problems.semantic = t("validation.ref.semantic_required");
    const codeKey = withCode ? codeProblem(code, values, null) : null;
    if (codeKey) problems.code = t(codeKey);
    const first = (["label", "semantic", "code"] as const).find((f) => problems[f]);
    setErrors(problems);
    if (first) return focusField(first);

    setBusy(true);
    try {
      const created = await onAdd({
        label: label.trim(),
        color,
        semantic: status ? semantic : null,
        code: withCode && code !== "" ? code : null,
      });
      setBusy(false);
      setLabel("");
      setCode("");
      setColor(firstFreeColor([...values, created]));
      onAdded(created);
      labelRef.current?.focus();
    } catch (err) {
      setBusy(false);
      const target = refErrorTarget(err);
      if (target.place === "field") {
        setErrors({ [target.field]: target.message });
        focusField(target.field);
      } else if (target.place === "row") {
        setErrors({ row: target.message });
        labelRef.current?.focus();
      } else {
        onElsewhere(target);
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys inside an open select or popover belong to it (they bubble here through the React tree).
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (!busy) onCancel();
    } else if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") {
      event.preventDefault();
      void submit();
    }
  };

  const describedBy = (field: Field, extra?: string) =>
    [extra, errors[field] ? `${uid}-${field}-error` : null].filter(Boolean).join(" ") || undefined;

  const semanticHelp =
    semantic && isComputed(list, semantic) ? t("ref.add.semantic_help_computed") : t("ref.add.semantic_help");

  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of fields in the grid card, not a form (↩ adds, Échap cancels, ux §5.1).
    <div
      role="group"
      aria-label={t("ref.add.button")}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-2 border-t border-border border-l-2 border-l-primary bg-card px-3 py-3"
    >
      <div className={cn("flex items-start gap-2", compact && "flex-wrap")}>
        <div className={cn("min-w-0 flex-1", compact && "order-first basis-full")}>
          <Input
            ref={labelRef}
            autoFocus
            value={label}
            aria-label={t("ref.add.label")}
            placeholder={t("ref.add.label_placeholder")}
            aria-invalid={errors.label ? true : undefined}
            aria-describedby={describedBy("label")}
            maxLength={LABEL_MAX}
            readOnly={busy}
            onChange={(event) => {
              setLabel(event.target.value);
              setErrors((e) => ({ ...e, label: undefined, row: undefined }));
            }}
          />
          {errors.label && <FieldError id={`${uid}-label-error`} message={errors.label} />}
        </div>
        <div className="pt-1">
          <ColorPicker
            value={color}
            groupLabel={t("ref.add.color")}
            onPick={setColor}
            trigger={{
              "aria-label": t("ref.add.color_button", { color: colorName(color) }),
              "aria-disabled": busy || undefined,
            }}
          />
        </div>
        {status && (
          <div className="w-[9.5rem] shrink-0">
            <Select
              value={semantic ?? undefined}
              disabled={busy}
              onValueChange={(next) => {
                setSemantic(next as RefSemantic);
                setErrors((e) => ({ ...e, semantic: undefined }));
              }}
            >
              <SelectTrigger
                ref={semanticRef}
                aria-label={t("ref.add.semantic")}
                aria-invalid={errors.semantic ? true : undefined}
                aria-describedby={describedBy("semantic", helpId)}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {def.semantics.map((s) => (
                  <SelectItem key={s} value={s}>
                    {semanticName(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.semantic && <FieldError id={`${uid}-semantic-error`} message={errors.semantic} />}
          </div>
        )}
        {withCode && (
          <div className="w-24 shrink-0">
            <Input
              ref={codeRef}
              value={code}
              aria-label={t("ref.add.code")}
              placeholder={t("ref.add.code_placeholder")}
              aria-invalid={errors.code ? true : undefined}
              aria-describedby={describedBy("code", helpId)}
              readOnly={busy}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setCode(cleanCode(event.target.value));
                setErrors((e) => ({ ...e, code: undefined }));
              }}
              className="font-mono uppercase"
            />
            {errors.code && <FieldError id={`${uid}-code-error`} message={errors.code} />}
          </div>
        )}
      </div>
      {errors.row && <FieldError message={errors.row} />}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {(status || withCode) && (
          <p id={helpId} className="corps mr-auto text-muted-foreground">
            {status ? semanticHelp : t("ref.add.code_help")}
          </p>
        )}
        <Button
          variant="outline"
          className={SECONDARY_BUTTON}
          aria-disabled={busy || undefined}
          onClick={() => !busy && onCancel()}
        >
          {t("ref.add.cancel")}
        </Button>
        <Button
          className={PRIMARY_BUTTON}
          aria-busy={busy || undefined}
          aria-disabled={busy || undefined}
          onClick={() => void submit()}
        >
          {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
          {t("ref.add.submit")}
        </Button>
      </div>
    </div>
  );
}
