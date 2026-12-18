import { useState } from "react";
import { RichTextEditor } from "@/components/editor/RichTextEditor";
import type { EditorDocument } from "@/components/editor/schema";
import { SAMPLE_DOCUMENT } from "./sample-document";
import { applyTheme, type ThemeChoice } from "./theme";

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Système" },
  { value: "light", label: "Clair" },
  { value: "dark", label: "Sombre" },
];

const COMPACT_TEXT = [{ type: "paragraph", content: [{ type: "text", text: "Contenu en lecture seule", styles: {} }] }];

const VARIANTS = [
  { value: "compact", label: "compact" },
  { value: "document", label: "document" },
] as const;

function Toggles<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <fieldset aria-label={label} className="flex gap-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className="rounded-petit border border-surface-bordure-controle px-3 py-1 corps aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}

function Case({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="corps-fort text-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function PlaygroundApp() {
  const [theme, setTheme] = useState<ThemeChoice>("system");
  const [tab, setTab] = useState<"compact" | "document">("compact");
  const [doc, setDoc] = useState<EditorDocument | null>(SAMPLE_DOCUMENT);

  const choose = (next: ThemeChoice) => {
    setTheme(next);
    applyTheme(next);
  };

  return (
    <div className="min-h-screen bg-background p-6 text-foreground">
      <header className="mb-6 flex flex-wrap items-center gap-4">
        <h1 className="titre-section">Éditeur — playground</h1>
        <Toggles label="Thème" options={THEMES} value={theme} onChange={choose} />
        <Toggles label="Variante" options={VARIANTS} value={tab} onChange={setTab} />
      </header>

      {tab === "compact" ? (
        <div className="grid max-w-3xl gap-6">
          <Case title="Placeholder">
            <RichTextEditor
              variant="compact"
              value={null}
              placeholder="Saisissez une description…"
              ariaLabel="Description"
            />
          </Case>
          <Case title="Erreur (ariaInvalid)">
            <RichTextEditor
              variant="compact"
              value={null}
              placeholder="Champ obligatoire"
              ariaInvalid
              ariaLabel="Description"
            />
          </Case>
          <Case title="Désactivé">
            <RichTextEditor
              variant="compact"
              value={COMPACT_TEXT as unknown as EditorDocument}
              disabled
              ariaLabel="Description"
            />
          </Case>
          <Case title="Lecture seule">
            <RichTextEditor
              variant="compact"
              value={COMPACT_TEXT as unknown as EditorDocument}
              readOnly
              ariaLabel="Description"
            />
          </Case>
        </div>
      ) : (
        <div className="max-w-3xl">
          <RichTextEditor variant="document" value={doc} onChange={setDoc} ariaLabel="Note" />
        </div>
      )}
    </div>
  );
}
