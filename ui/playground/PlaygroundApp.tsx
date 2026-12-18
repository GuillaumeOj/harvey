import { useEffect, useState } from "react";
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

/**
 * A static drop line, to check its look without a live drag: the element the dropcursor plugin adds (same class and
 * inline styles) between the document's second and third blocks.
 */
function useDropLinePreview(on: boolean, enabled: boolean) {
  useEffect(() => {
    if (!on || !enabled) return;
    const container = document.querySelector<HTMLElement>('.harvey-editor[data-variant="document"] .bn-container');
    const next = container?.querySelectorAll<HTMLElement>(".bn-block-outer")[2];
    if (!container || !next) return;
    const containerBox = container.getBoundingClientRect();
    const box = next.getBoundingClientRect();
    const line = document.createElement("div");
    line.className = "prosemirror-dropcursor-block";
    line.dataset.preview = "";
    line.style.cssText = `position: absolute; pointer-events: none; background-color: red; left: ${box.left - containerBox.left}px; top: ${box.top - containerBox.top}px; width: ${box.width}px; height: 2px;`;
    if (getComputedStyle(container).position === "static") container.style.position = "relative";
    container.append(line);
    return () => line.remove();
  }, [on, enabled]);
}

export function PlaygroundApp() {
  const [theme, setTheme] = useState<ThemeChoice>("system");
  const [tab, setTab] = useState<"compact" | "document">("compact");
  const [doc, setDoc] = useState<EditorDocument | null>(SAMPLE_DOCUMENT);
  const [dropLine, setDropLine] = useState(false);
  useDropLinePreview(dropLine, tab === "document");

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
        {tab === "document" && (
          <button
            type="button"
            aria-pressed={dropLine}
            onClick={() => setDropLine((on) => !on)}
            className="rounded-petit border border-surface-bordure-controle px-3 py-1 corps aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            Ligne de dépôt (aperçu)
          </button>
        )}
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
