import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { type AutosaveSnapshot, createAutosave } from "../editor/autosave";
import { copyText, elideDataUris } from "../editor/clipboard";
import type { ClipboardCapture } from "../editor/guards";
import { FILE_DROP_BLOCKED_EVENT } from "../editor/guards";
import { HarveyEditor } from "../editor/HarveyEditor";
import type { HarveyEditor as Editor } from "../editor/schema";
import { SAMPLE_DOCUMENT } from "../fixtures/sample";
import { attachLiveLatency, type LiveLatency, type LiveLatencySnapshot } from "../perf/live";
import { afterPaint, type FrameIntervals, measureFrameIntervals } from "../perf/stats";
import type { SelfTestReport } from "../self-test/report";
import { loadFixture, runSelfTest } from "../self-test/run";
import "../spike.css";
import { type ClipboardKind, DiagnosticPanel, type DragCounts, type PasteTiming } from "./DiagnosticPanel";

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
        () => editorRef.current?.document ?? [],
        (snapshot) => setAutosaveSnapshot(snapshot),
      ),
    [],
  );
  const [latency, setLatency] = useState<LiveLatencySnapshot>({ rows: [], composing: 0, timedOut: 0 });
  const [clipboard, setClipboard] = useState<ClipboardCapture>();
  const [lastPaste, setLastPaste] = useState<PasteTiming>();
  const [display, setDisplay] = useState<FrameIntervals>();
  const [measuringDisplay, setMeasuringDisplay] = useState(false);
  const [showClipboard, setShowClipboard] = useState(false);
  const [rejectedLinks, setRejectedLinks] = useState<string[]>([]);
  const [drags, setDrags] = useState<DragCounts>(NO_DRAGS);
  const [panelOpen, setPanelOpen] = useState(true);
  const [status, setStatus] = useState("Prêt.");
  const [running, setRunning] = useState(false);
  // Read by the paste callback (created once): the self-test's own pastes must not replace its progress line.
  const selfTestRunning = useRef(false);
  const [report, setReport] = useState<SelfTestReport>();

  const onReady = useCallback((editor: Editor) => {
    editorRef.current = editor;
    const view = editor.prosemirrorView;
    if (!view) return undefined;
    const live = attachLiveLatency(view, setLatency);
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

  // The paste is timed to the next paint before any state is set: re-rendering the panel stays out of the measure.
  const onClipboard = useCallback((capture: ClipboardCapture) => {
    void afterPaint().then(({ at, timedOut }) => {
      const pasteMs = at - capture.startedAt;
      setClipboard(capture);
      setLastPaste({
        filterMs: capture.filterMs,
        pasteMs,
        rawHtmlBytes: capture.rawHtmlBytes,
        filteredHtmlBytes: capture.filteredHtmlBytes,
        blocksAdded: capture.blocksAdded,
        timedOut,
      });
      if (selfTestRunning.current) return;
      const time = timedOut ? "sans rendu" : `en ${Math.round(pasteMs)} ms`;
      setStatus(`Collage : ${capture.blocksAdded} blocs ${time} (filtre ${Math.round(capture.filterMs)} ms).`);
    });
  }, []);

  const copyClipboard = async (kind: ClipboardKind) => {
    if (!clipboard) return;
    const text = elideDataUris(kind === "text/html" ? clipboard.html : clipboard.text);
    setStatus(
      (await copyText(text))
        ? `${kind} copié (${text.length} caractères, data: remplacés). Enregistrez-le avec pbpaste.`
        : `Copie de ${kind} refusée par WebKit.`,
    );
  };

  const measureDisplay = async () => {
    if (measuringDisplay) return;
    setMeasuringDisplay(true);
    try {
      setDisplay(await measureFrameIntervals());
    } finally {
      setMeasuringDisplay(false);
    }
  };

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
    selfTestRunning.current = true;
    try {
      const result = await runSelfTest(editor, autosave, setStatus);
      setReport(result);
      setDisplay(result.display.fixture);
      const failed = result.paste.filter((paste) => !paste.pass).map((paste) => paste.source);
      setStatus(
        `Vérifications terminées : ${result.csp.violations.length} violation(s) CSP, collages en échec : ${failed.length > 0 ? failed.join(", ") : "aucun"}.`,
      );
    } catch (error) {
      setStatus(`Les vérifications ont échoué : ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      selfTestRunning.current = false;
      setRunning(false);
    }
  };

  const reportText = useMemo(() => (report ? JSON.stringify(report, null, 2) : ""), [report]);

  const copyReport = async () => {
    if (!reportText) return;
    setStatus(
      (await copyText(reportText))
        ? "Rapport copié dans le presse-papiers."
        : "Copie refusée : sélectionnez le texte du rapport et copiez-le avec ⌘C.",
    );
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
      <p className="corps border-b border-border px-3 py-2 text-muted-foreground" role="status">
        {status}
      </p>
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-y-auto">
          <HarveyEditor
            theme={theme}
            initialContent={SAMPLE_DOCUMENT}
            onReady={onReady}
            onChange={autosave.schedule}
            onClipboard={onClipboard}
            onLinkRejected={onLinkRejected}
          />
        </main>
        {panelOpen && (
          <DiagnosticPanel
            id="spike-diagnostic"
            latency={latency}
            onResetLatency={() => liveRef.current?.reset()}
            display={display}
            measuringDisplay={measuringDisplay}
            onMeasureDisplay={measureDisplay}
            autosave={autosaveSnapshot}
            clipboard={clipboard}
            lastPaste={lastPaste}
            onCopyClipboard={copyClipboard}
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
