import type { ReactNode } from "react";
import { type FieldValues, useController, useFormContext } from "react-hook-form";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Field, type FieldBase, useFieldControl } from "./Field";

export interface RichTextSlotRender {
  value: unknown;
  onChange: (value: unknown) => void;
  id: string;
  "aria-describedby"?: string;
}

function SlotControl({
  name,
  render,
}: {
  name: string;
  render: ((field: RichTextSlotRender) => ReactNode) | undefined;
}) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { id, disabled, readOnly, ...attrs } = useFieldControl();
  const describedBy = attrs["aria-describedby"];
  return (
    <div
      className={cn(
        "min-h-30 rounded-(--rayon-petit) border border-input bg-card px-3 py-2 corps text-foreground focus-within:outline-2 focus-within:outline-solid focus-within:outline-ring",
        attrs["aria-invalid"] && "border-destructive",
        readOnly && "border-transparent bg-muted",
      )}
      ref={(element) =>
        field.ref(
          element && {
            focus: () => element.querySelector<HTMLElement>("[id], [contenteditable], textarea, input")?.focus(),
          },
        )
      }
    >
      {render ? (
        render({
          value: field.value,
          onChange: field.onChange,
          id,
          ...(describedBy && { "aria-describedby": describedBy }),
        })
      ) : (
        <p className="text-muted-foreground" id={id}>
          {t("form.richtext.placeholder")}
        </p>
      )}
    </div>
  );
}

/**
 * Where the page's rich-text editor goes (the editor is #50). Same label / help / error wiring as the other fields:
 * `render` gets the `id` and `aria-describedby` to put on the editable element. Without `render`, a stand-in.
 */
export function RichTextSlot({ render, ...base }: FieldBase & { render?: (field: RichTextSlotRender) => ReactNode }) {
  return (
    <Field {...base}>
      <SlotControl name={base.name} render={render} />
    </Field>
  );
}
