import { Button } from "@/components/ui/button";
import type { AutosaveSnapshot } from "../editor/autosave";
import { AUTOSAVE_DELAY_MS } from "../editor/autosave";
import type { ClipboardCapture } from "../editor/guards";
import type { LiveLatencySnapshot } from "../perf/live";
import type { LatencyRow } from "../self-test/report";

export type DragCounts = { dragStarts: number; drops: number; fileDropsBlocked: number };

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
  autosave: AutosaveSnapshot | undefined;
  clipboard: ClipboardCapture | undefined;
  showClipboard: boolean;
  rejectedLinks: string[];
  drags: DragCounts;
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
const ms = (n: number) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ms`;

export function DiagnosticPanel(props: Props) {
  const { latency, autosave, clipboard, drags } = props;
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
              <th scope="col">p50</th>
              <th scope="col">p95</th>
              <th scope="col">max</th>
            </tr>
          </thead>
          <tbody className="mono-petit">
            {latency.rows.map((row) => (
              <tr key={row.position}>
                <th scope="row" className="legende text-left">
                  {POSITION_LABELS[row.position]}
                </th>
                <td>{row.n}</td>
                <td>{row.n ? ms(row.p50) : "—"}</td>
                <td className={row.n && row.p95 >= TARGET_MS ? "text-statut-erreur" : undefined}>
                  {row.n ? ms(row.p95) : "—"}
                </td>
                <td>{row.n ? ms(row.max) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="legende text-muted-foreground">
          Cible : p95 &lt; {TARGET_MS} ms. Frappes ignorées pendant une composition (IME) : {latency.composing}. Sans
          rendu (fenêtre masquée), exclues : {latency.timedOut}.
        </p>
        <Button variant="outline" size="sm" className="self-start" onClick={props.onResetLatency}>
          Réinitialiser
        </Button>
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
        </dl>
        <p className="legende text-muted-foreground">
          Faites glisser un bloc par sa poignée (⋮⋮), du texte sélectionné, puis un fichier depuis le Finder. Avec le
          gestionnaire natif de Tauri actif, la page ne reçoit aucun dépôt.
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
          {clipboard ? (
            <>
              <p className="legende">
                Types : <span className="mono-petit">{clipboard.types.join(", ") || "(aucun)"}</span>
              </p>
              <label className="legende flex flex-col gap-1">
                text/html
                <textarea
                  className="mono-petit h-40 rounded-moyen border border-border bg-background p-2"
                  readOnly
                  value={clipboard.html}
                />
              </label>
              <label className="legende flex flex-col gap-1">
                text/plain
                <textarea
                  className="mono-petit h-24 rounded-moyen border border-border bg-background p-2"
                  readOnly
                  value={clipboard.text}
                />
              </label>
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
