import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import type { AutosaveSnapshot } from "../editor/autosave";
import { AUTOSAVE_DELAY_MS } from "../editor/autosave";
import type { FileDropBlocked } from "../editor/guards";
import type { LiveLatencySnapshot } from "../perf/live";
import { type FrameIntervals, looksThrottled, THROTTLED_MEDIAN_MS } from "../perf/stats";
import type { LatencyRow } from "../self-test/report";
import { clipboardPreview, type PasteReport } from "./clipboard";
import type { DragSnapshot } from "./drag-tracking";

export type ClipboardKind = "text/html" | "text/plain";

const POSITION_LABELS: Record<LatencyRow["position"], string> = {
  start: "Début",
  middle: "Milieu",
  end: "Fin",
  table: "Tableau",
};

const TARGET_MS = 50;

type Props = {
  id: string;
  latency: LiveLatencySnapshot;
  onResetLatency: () => void;
  display: FrameIntervals | undefined;
  measuringDisplay: boolean;
  onMeasureDisplay: () => void;
  autosave: AutosaveSnapshot | undefined;
  lastPaste: PasteReport | undefined;
  showClipboard: boolean;
  onCopyClipboard: (kind: ClipboardKind) => void;
  rejectedLinks: string[];
  drags: DragSnapshot;
  report: string;
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b border-border p-3">
      <h2 className="corps-fort">{title}</h2>
      {children}
    </section>
  );
}

const bytes = (n: number) => `${n.toLocaleString("fr-FR")} o`;
const num = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
const ms = (n: number) => `${num(n)} ms`;

function DisplayRate({ display }: { display: FrameIntervals | undefined }) {
  if (!display) return <p className="legende text-muted-foreground">Cadence d'affichage au repos : non mesurée.</p>;
  if (display.n === 0) {
    return <p className="legende text-statut-erreur">Cadence d'affichage : aucune image (fenêtre masquée ?).</p>;
  }
  const throttled = looksThrottled(display);
  return (
    <p className={throttled ? "legende text-statut-erreur" : "legende text-muted-foreground"}>
      Cadence d'affichage au repos : médiane {ms(display.medianMs)}, p95 {ms(display.p95Ms)} ({display.n} images).{" "}
      {throttled
        ? `Plus de ${THROTTLED_MEDIAN_MS} ms : affichage bridé (mode Économie d'énergie, chaleur) ou images lentes. Les mesures « affichage » suivent cette cadence.`
        : "Pas de bridage visible."}
    </p>
  );
}

/** « Files, text/uri-list (2 fichiers) »: the types of a drop and its file count, never a name or a path. */
function DropTypes({ drop }: { drop: FileDropBlocked | undefined }) {
  if (!drop) return <span className="text-muted-foreground">aucun</span>;
  const files = drop.files > 0 ? ` (${drop.files} fichier${drop.files > 1 ? "s" : ""})` : "";
  return (
    <span className="mono-petit break-all">
      {drop.types.length > 0 ? drop.types.join(", ") : "(aucun type)"}
      {files}
    </span>
  );
}

function ClipboardPreview({ label, value }: { label: string; value: string }) {
  const preview = useMemo(() => clipboardPreview(value), [value]);
  return (
    <div className="legende flex flex-col gap-1">
      {label}
      <section
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the preview scrolls, so the keyboard must be able to reach it.
        tabIndex={0}
        aria-label={`Aperçu ${label}`}
        className="max-h-40 overflow-auto rounded-moyen border border-border bg-background p-2"
      >
        <pre className="mono-petit whitespace-pre-wrap break-all">{preview || "(vide)"}</pre>
      </section>
    </div>
  );
}

export function DiagnosticPanel(props: Props) {
  const { latency, autosave, lastPaste: paste, drags } = props;
  return (
    <aside
      id={props.id}
      aria-label="Diagnostic"
      className="flex w-96 shrink-0 flex-col overflow-y-auto border-l border-border bg-surface-barre-laterale"
    >
      <Section title="Latence de frappe (touche → affichage)">
        <table className="legende w-full">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th scope="col">Position</th>
              <th scope="col">n</th>
              <th scope="col" title="Traitement : touche → travail de l'éditeur et mise en page forcée">
                trait. p95
              </th>
              <th scope="col">aff. p50</th>
              <th scope="col">aff. p95</th>
              <th scope="col">aff. max</th>
            </tr>
          </thead>
          <tbody className="mono-petit">
            {latency.rows.map(({ position, processing, paint }) => (
              <tr key={position}>
                <th scope="row" className="legende text-left">
                  {POSITION_LABELS[position]}
                </th>
                <td>{paint.n}</td>
                <td>{paint.n ? num(processing.p95) : "—"}</td>
                <td>{paint.n ? num(paint.p50) : "—"}</td>
                <td className={paint.n && paint.p95 >= TARGET_MS ? "text-statut-erreur" : undefined}>
                  {paint.n ? num(paint.p95) : "—"}
                </td>
                <td>{paint.n ? num(paint.max) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="legende text-muted-foreground">
          En ms. « trait. » : touche → fin du travail de l'éditeur (mise en page forcée). « aff. » : touche → juste
          après l'affichage de l'image suivante. Cible : aff. p95 &lt; {TARGET_MS} ms. Frappes ignorées pendant une
          composition (IME) : {latency.composing}. Sans rendu (fenêtre masquée), exclues : {latency.timedOut}.
        </p>
        <DisplayRate display={props.display} />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={props.onResetLatency}>
            Réinitialiser
          </Button>
          <Button variant="outline" size="sm" onClick={props.onMeasureDisplay} disabled={props.measuringDisplay}>
            {props.measuringDisplay ? "Mesure en cours…" : "Mesurer la cadence d'affichage"}
          </Button>
        </div>
      </Section>

      <Section title={`Sauvegarde automatique simulée (${AUTOSAVE_DELAY_MS} ms)`}>
        {autosave ? (
          <dl className="legende grid grid-cols-2 gap-1">
            <dt className="text-muted-foreground">Sauvegardes</dt>
            <dd>{autosave.runs}</dd>
            <dt className="text-muted-foreground">JSON</dt>
            <dd>{bytes(autosave.jsonBytes)}</dd>
            <dt className="text-muted-foreground">Texte brut</dt>
            <dd>{bytes(autosave.textBytes)}</dd>
            <dt className="text-muted-foreground">Sérialisation</dt>
            <dd>{ms(autosave.serialiseMs)}</dd>
          </dl>
        ) : (
          <p className="legende text-muted-foreground">Aucune modification depuis l'ouverture.</p>
        )}
      </Section>

      <Section title="Glisser-déposer">
        <dl className="legende grid grid-cols-2 gap-1">
          <dt className="text-muted-foreground">Glissements commencés</dt>
          <dd>{drags.dragStarts}</dd>
          <dt className="text-muted-foreground">Dépôts reçus par la page</dt>
          <dd>{drags.drops}</dd>
          <dt className="text-muted-foreground">Dépôts de fichiers bloqués</dt>
          <dd>{drags.fileDropsBlocked}</dd>
          <dt className="text-muted-foreground">Bloc déplacé</dt>
          <dd>{drags.blockMoved === undefined ? "—" : drags.blockMoved ? "oui" : "non"}</dd>
          <dt className="text-muted-foreground">Types du dernier dépôt</dt>
          <dd>
            <DropTypes drop={drags.lastDrop} />
          </dd>
          <dt className="text-muted-foreground">Types du dernier fichier bloqué</dt>
          <dd>
            <DropTypes drop={drags.lastBlockedDrop} />
          </dd>
        </dl>
        <p className="legende text-muted-foreground">
          Le gestionnaire natif de Tauri est désactivé dans le spike (
          <span className="mono-petit">dragDropEnabled</span>: false) : la page reçoit les glissements de WebKit. Faites
          glisser un bloc par sa poignée (⋮⋮), du texte sélectionné, puis un fichier depuis le Finder (même sur
          l'en-tête ou ce panneau). « Dépôts reçus » à 0 après un glissement veut dire qu'il a échoué. Seuls les types
          et le nombre de fichiers sont notés, jamais un nom ni un chemin.
        </p>
      </Section>

      {props.rejectedLinks.length > 0 && (
        <Section title="Liens refusés">
          <ul className="mono-petit break-all">
            {props.rejectedLinks.map((href, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the same href can be refused twice.
              <li key={index}>{href || "(vide)"}</li>
            ))}
          </ul>
        </Section>
      )}

      {props.showClipboard && (
        <Section title="Presse-papiers (dernier collage)">
          {paste ? (
            <>
              <dl className="legende grid grid-cols-2 gap-1">
                <dt className="text-muted-foreground">Collage (jusqu'à l'affichage)</dt>
                <dd>{paste.timedOut ? "sans rendu" : ms(paste.pasteMs)}</dd>
                <dt className="text-muted-foreground">Filtre HTML</dt>
                <dd>{ms(paste.filterMs)}</dd>
                <dt className="text-muted-foreground">HTML filtré</dt>
                <dd>{paste.filteredHtmlBytes === undefined ? "non filtré" : bytes(paste.filteredHtmlBytes)}</dd>
                <dt className="text-muted-foreground">Blocs ajoutés</dt>
                <dd>{paste.blocksAdded}</dd>
              </dl>
              <ul className="legende" aria-label="Types du presse-papiers">
                {paste.types.length === 0 && <li>(aucun type)</li>}
                {paste.types.map(({ type, bytes: size }) => (
                  <li key={type}>
                    <span className="mono-petit">{type}</span> : {bytes(size)}
                  </li>
                ))}
              </ul>
              <ClipboardPreview label="text/html" value={paste.html} />
              <ClipboardPreview label="text/plain" value={paste.text} />
              <p className="legende text-muted-foreground">
                Aperçu limité, images data: remplacées par leur taille. Les boutons copient le texte complet (sans les
                data:), à enregistrer avec pbpaste.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => props.onCopyClipboard("text/html")}>
                  Copier text/html
                </Button>
                <Button variant="outline" size="sm" onClick={() => props.onCopyClipboard("text/plain")}>
                  Copier text/plain
                </Button>
              </div>
            </>
          ) : (
            <p className="legende text-muted-foreground">Collez quelque chose dans l'éditeur (⌘V).</p>
          )}
        </Section>
      )}

      <Section title="Rapport des vérifications automatiques">
        {props.report ? (
          <textarea
            className="mono-petit h-96 rounded-moyen border border-border bg-background p-2"
            readOnly
            aria-label="Rapport JSON"
            value={props.report}
          />
        ) : (
          <p className="legende text-muted-foreground">Lancez les vérifications pour produire le rapport.</p>
        )}
      </Section>
    </aside>
  );
}
