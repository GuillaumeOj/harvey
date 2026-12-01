import { createReactInlineContentSpec } from "@blocknote/react";
import { useState } from "react";
import { ISO_DATE } from "../dates";
import { formatDate } from "../serialise";

/** `date` inline content (spec §2.6, #51): `{ date: "YYYY-MM-DD" }`, rendered as a `jj/mm/aaaa` chip. */
export const dateInline = createReactInlineContentSpec(
  {
    type: "date",
    propSchema: { date: { default: "" } },
    content: "none",
  },
  {
    render: function DateChip({ inlineContent, updateInlineContent, editor }) {
      const [editing, setEditing] = useState(false);
      const { date } = inlineContent.props;
      if (editing && editor.isEditable) {
        return (
          <input
            type="date"
            className="harvey-chip harvey-chip-input"
            aria-label="Modifier la date"
            defaultValue={date}
            // biome-ignore lint/a11y/noAutofocus: the input replaces the chip the user just activated.
            autoFocus
            onBlur={() => setEditing(false)}
            onKeyDown={(event) => {
              if (event.key === "Escape" || event.key === "Enter") setEditing(false);
            }}
            onChange={(event) => {
              if (ISO_DATE.test(event.target.value)) {
                updateInlineContent({ type: "date", props: { date: event.target.value } });
              }
            }}
          />
        );
      }
      return (
        <button
          type="button"
          className="harvey-chip"
          data-date={date}
          title="Modifier la date"
          onClick={() => setEditing(true)}
        >
          {formatDate(date)}
        </button>
      );
    },
  },
);
