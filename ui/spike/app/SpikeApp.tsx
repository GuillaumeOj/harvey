import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { type AutosaveSnapshot, createAutosave } from "../editor/autosave";
import type { ClipboardCapture } from "../editor/guards";
import { FILE_DROP_BLOCKED_EVENT } from "../editor/guards";
import { HarveyEditor } from "../editor/HarveyEditor";
import type { HarveyEditor as Editor } from "../editor/schema";
import type { SerialisableBlock } from "../editor/serialise";
import { SAMPLE_DOCUMENT } from "../fixtures/sample";
import { attachLiveLatency, type LiveLatency } from "../perf/live";
import type { LatencyRow, SelfTestReport } from "../self-test/report";
import { loadFixture, runSelfTest } from "../self-test/run";
import "../spike.css";
import { DiagnosticPanel, type DragCounts } from "./DiagnosticPanel";

type ThemePreference = "system" | "light" | "dark";

const THEME_LABELS: Record<ThemePreference, string> = { system: "système", light: "clair", dark: "sombre" };

function useSystemDark(): boolean {
  const query = useMemo(() => window.matchMedia("(prefers-color-scheme: dark)"), []);
  const [dark, setDark] = useState(query.matches);
  useEffect(() => {
    const onChange = () => setDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [query]);
  return dark;
}

const NO_DRAGS: DragCounts = { dragStarts: 0, drops: 0, fileDropsBlocked: 0 };

export function SpikeApp() {
  const [themePreference, setThemePreference] = useState<ThemePreference>("system");
  const systemDark = useSystemDark();
  const theme = themePreference === "system" ? (systemDark ? "dark" : "light") : themePreference;
  useEffect(() => {
    const root = document.documentElement;
    if (themePreference === "system") delete root.dataset.theme;
    else root.dataset.theme = themePreference;
  }, [themePreference]);

  const editorRef = useRef<Editor | null>(null);
  const liveRef = useRef<LiveLatency | null>(null);
  const [autosaveSnapshot, setAutosaveSnapshot] = useState<AutosaveSnapshot>();
  const autosave = useMemo(
    () =>
      createAutosave(
        () => (editorRef.current?.document ?? []) as unknown as SerialisableBlock[],
        (snapshot) => setAutosaveSnapshot(snapshot),
      ),
    [],
  );
  const [latency, setLatency] = useState<LatencyRow[]>([]);
  const [composing, setComposing] = useState(0);
  const [clipboard, setClipboard] = useState<ClipboardCapture>();
  const [showClipboard, setShowClipboard] = useState(false);
  const [rejectedLinks, setRejectedLinks] = useState<string[]>([]);
  const [drags, setDrags] = useState<DragCounts>(NO_DRAGS);
  const [panelOpen, setPanelOpen] = useState(true);
  const [status, setStatus] = useState("Prêt.");
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<SelfTestReport>();

  const onReady = useCallback((editor: Editor) => {
    editorRef.current = editor;
    const view = editor.prosemirrorView;
    if (!view) return undefined;
    const live = attachLiveLatency(view, () => {
      setLatency(live.rows());
      setComposing(live.composing());
    });
    liveRef.current = live;
    const controller = new AbortController();
    const count = (key: keyof DragCounts) => () => setDrags((counts) => ({ ...counts, [key]: counts[key] + 1 }));
    // Side-menu block drags start outside the contenteditable: listen on the whole editor container.
    const container = view.dom.closest(".bn-container") ?? view.dom;
    container.addEventListener("dragstart", count("dragStarts"), { signal: controller.signal });
    container.addEventListener("drop", count("drops"), { capture: true, signal: controller.signal });
    view.dom.addEventListener(FILE_DROP_BLOCKED_EVENT, count("fileDropsBlocked"), { signal: controller.signal });
    return () => {
      controller.abort();
      live.detach();
      liveRef.current = null;
    };
  }, []);

  const onLinkRejected = useCallback((href: string) => {
    setRejectedLinks((links) => [href, ...links].slice(0, 5));
    setStatus(`Lien refusé : « ${href} » (seuls https, mailto, tel et harvey sont autorisés).`);
  }, []);

  const emptyDocument = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.replaceBlocks(editor.document, [{ type: "paragraph" }]);
    setStatus("Document vide.");
  };

  const loadBigDocument = async () => {
    const editor = editorRef.current;
    if (!editor || running) return;
    setRunning(true);
    setStatus("Chargement du document de 50 pages…");
    try {
      const stats = await loadFixture(editor);
      setStatus(
        `Document de 50 pages : ${stats.words} mots, ${stats.blocks} blocs, JSON ${stats.jsonBytes} o (gzip ${stats.jsonGzipBytes} o), rendu ${stats.renderMs} ms.`,
      );
    } catch (error) {
      setStatus(`Le chargement a échoué : ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setRunning(false);
    }
  };

  const runChecks = async () => {
    const editor = editorRef.current;
    if (!editor || running) return;
    setRunning(true);
    setPanelOpen(true);
    try {
      const result = await runSelfTest(editor, autosave, setStatus);
      setReport(result);
      const failed = result.paste.filter((paste) => !paste.pass).map((paste) => paste.source);
      setStatus(
        `Vérifications terminées : ${result.csp.violations.length} violation(s) CSP, collages en échec : ${failed.length > 0 ? failed.join(", ") : "aucun"}.`,
      );
    } catch (error) {
      setStatus(`Les vérifications ont échoué : ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setRunning(false);
    }
  };

  const reportText = report ? JSON.stringify(report, null, 2) : "";

  const copyReport = async () => {
    if (!reportText) return;
    try {
      await navigator.clipboard.writeText(reportText);
      setStatus("Rapport copié dans le presse-papiers.");
    } catch {
      setStatus("Copie refusée : sélectionnez le texte du rapport et copiez-le avec ⌘C.");
    }
  };

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <h1 className="titre-carte mr-4">Spike BlockNote</h1>
        <Button variant="outline" size="sm" onClick={emptyDocument} disabled={running}>
          Document vide
        </Button>
        <Button variant="outline" size="sm" onClick={loadBigDocument} disabled={running}>
          Charger le document de 50 pages
        </Button>
        <Button size="sm" onClick={runChecks} disabled={running}>
          Lancer les vérifications automatiques
        </Button>
        <Button variant="outline" size="sm" onClick={copyReport} disabled={!reportText}>
          Copier le rapport
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            setThemePreference((current) => (current === "system" ? "light" : current === "light" ? "dark" : "system"))
          }
        >
          Thème : {THEME_LABELS[themePreference]}
        </Button>
        <Button
          variant={showClipboard ? "secondary" : "outline"}
          size="sm"
          aria-pressed={showClipboard}
          onClick={() => {
            setShowClipboard((shown) => !shown);
            setPanelOpen(true);
          }}
        >
          Afficher le presse-papiers
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          aria-expanded={panelOpen}
          aria-controls="spike-diagnostic"
          onClick={() => setPanelOpen((open) => !open)}
        >
          {panelOpen ? "Masquer le diagnostic" : "Afficher le diagnostic"}
        </Button>
      </header>
      <p className="legende border-b border-border px-3 py-2 text-muted-foreground" role="status">
        {status}
      </p>
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-y-auto">
          <HarveyEditor
            theme={theme}
            initialContent={SAMPLE_DOCUMENT}
            onReady={onReady}
            onChange={() => autosave.schedule()}
            onClipboard={setClipboard}
            onLinkRejected={onLinkRejected}
          />
        </main>
        {panelOpen && (
          <DiagnosticPanel
            id="spike-diagnostic"
            latency={latency}
            composing={composing}
            onResetLatency={() => liveRef.current?.reset()}
            autosave={autosaveSnapshot}
            autosaveRuns={autosave.runs}
            clipboard={showClipboard ? clipboard : undefined}
            showClipboard={showClipboard}
            rejectedLinks={rejectedLinks}
            drags={drags}
            report={reportText}
          />
        )}
      </div>
    </div>
  );
}
