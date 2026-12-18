import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ComponentRail } from './components/ComponentRail';
import { InspectorPane, type LiveComponentTelemetry } from './components/InspectorPane';
import { SchematicCanvas } from './components/SchematicCanvas';
import { Toolbar, type AppMode, type EditorTool, type PresetMeta } from './components/Toolbar';
import { InstrumentDock, type InstrumentTab } from './components/instruments/InstrumentDock';
import { RfBodeCanvas } from './components/instruments/RfBodeCanvas';
import { DcFftCanvas } from './components/instruments/DcFftCanvas';
import { FilterStudio } from './components/filter/FilterStudio';
import { ImportExportDialog } from './components/dialogs/ImportExportDialog';
import { ReferenceDialog } from './components/dialogs/ReferenceDialog';
import { PRESET_LIBRARY } from './data/presets';
import type { ErcDiagnostic } from './engine/compiler/topology';
import { compileTopology } from './engine/compiler/topology';
import type { CircuitDocument, ComponentInstance, Point, TuneSliderDef } from './engine/model/types';
import type { AcResult } from './engine/solver/acRfSolver';
import type { NoiseResult } from './engine/solver/noiseSolver';
import type { StepMcResult } from './engine/solver/stepMcSolver';
import { LiveSimEngine } from './engine/solver/liveEngine';
import { runOpAnalysis } from './engine/solver/opSolver';
import { AnalysisClient, type DcWorkerOutput, type TranWorkerOutput } from './workers/analysisClient';

const STORAGE_KEY = 'circlab-sim:state:v1';
const MAX_HISTORY = 50;

const STARTER_DOC: CircuitDocument = PRESET_LIBRARY[0].doc;

const BLANK_DOC: CircuitDocument = {
  version: 1,
  title: 'Untitled Circuit',
  components: [{ id: 'g1', refDes: 'GND1', type: 'ground', x: 160, y: 240, rotation: 0, params: {} }],
  wires: [],
  netLabels: [],
  probes: [],
  sliders: [],
  params: {},
  directives: [],
  subcircuits: []
};

const PRESET_METAS: PresetMeta[] = PRESET_LIBRARY.map((p) => ({
  id: p.id,
  name: p.name,
  category: p.category
}));

function loadSavedState(): { doc: CircuitDocument; presetId: string } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.doc && Array.isArray(parsed.doc.components)) {
        return { doc: parsed.doc, presetId: parsed.presetId ?? PRESET_LIBRARY[0].id };
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return { doc: STARTER_DOC, presetId: PRESET_LIBRARY[0].id };
}

export function App() {
  const initial = useMemo(() => loadSavedState(), []);
  const [doc, setDoc] = useState<CircuitDocument>(initial.doc);
  const [presetId, setPresetId] = useState<string>(initial.presetId);
  const [mode, setMode] = useState<AppMode>('live');
  const [tool, setTool] = useState<EditorTool>('select');
  const [running, setRunning] = useState(true);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [showOpOverlays, setShowOpOverlays] = useState(false);
  const [instrumentTab, setInstrumentTab] = useState<InstrumentTab>('charts');
  const [fitSignal, setFitSignal] = useState(1);
  const [focusPoint, setFocusPoint] = useState<Point | null>(null);
  const [telemetry, setTelemetry] = useState<LiveComponentTelemetry | null>(null);
  const [acResult, setAcResult] = useState<AcResult | null>(null);
  const [noiseResult, setNoiseResult] = useState<NoiseResult | null>(null);
  const [tranResult, setTranResult] = useState<TranWorkerOutput | null>(null);
  const [dcResult, setDcResult] = useState<DcWorkerOutput | null>(null);
  const [mcResult, setMcResult] = useState<StepMcResult | null>(null);
  const [importExportTab, setImportExportTab] = useState<'import' | 'export' | null>(null);
  const [refOpen, setRefOpen] = useState(false);
  const [simRate, setSimRate] = useState<number>(0.02);
  const [isSmallViewport, setIsSmallViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 900 : false
  );
  const [advisoryDismissed, setAdvisoryDismissed] = useState(false);
  const [mobileDrawer, setMobileDrawer] = useState<'none' | 'parts' | 'inspector'>('none');

  useEffect(() => {
    const onResize = () => setIsSmallViewport(window.innerWidth < 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const historyRef = useRef<{ past: CircuitDocument[]; future: CircuitDocument[] }>({ past: [], future: [] });
  const engineRef = useRef<LiveSimEngine | null>(null);
  if (!engineRef.current) engineRef.current = new LiveSimEngine();
  const engine = engineRef.current;

  const workerRef = useRef<AnalysisClient | null>(null);
  if (!workerRef.current) workerRef.current = new AnalysisClient();
  const lastTuneRef = useRef(0);

  useEffect(() => () => workerRef.current?.dispose(), []);

  const compiled = useMemo(() => compileTopology(doc), [doc]);

  // Reload engine when topology or parameters change
  useEffect(() => {
    engine.loadCircuit(doc, true);
    engine.setSimRate(simRate);
    engine.store.running = running;
  }, [compiled.topologyKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    engine.setSimRate(simRate);
  }, [simRate, engine]);

  useEffect(() => {
    engine.store.running = running;
  }, [running, engine]);

  // Debounced localStorage persistence
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ doc, presetId }));
      } catch {
        // ignore quota errors
      }
    }, 300);
    return () => clearTimeout(t);
  }, [doc, presetId]);

  // Cross-tab color-scheme sync
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute('content', e.newValue ?? 'light dark');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleTheme = () => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) return;
    const sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const cur = meta.getAttribute('content') ?? 'light dark';
    const isCurrentlyDark = cur === 'dark' || (cur === 'light dark' && sysDark);
    const target = isCurrentlyDark ? 'light' : 'dark';
    const matchesSys = (target === 'dark') === sysDark;
    if (matchesSys) {
      localStorage.removeItem('color-scheme');
      meta.setAttribute('content', 'light dark');
    } else {
      localStorage.setItem('color-scheme', target);
      meta.setAttribute('content', target);
    }
  };

  const commitDoc = useCallback((next: CircuitDocument, recordHistory = true) => {
    if (recordHistory) {
      historyRef.current.past = [...historyRef.current.past.slice(-(MAX_HISTORY - 1)), doc];
      historyRef.current.future = [];
    }
    setDoc(next);
  }, [doc]);

  const handleUndo = useCallback(() => {
    const past = historyRef.current.past;
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    historyRef.current.past = past.slice(0, -1);
    historyRef.current.future = [doc, ...historyRef.current.future];
    setDoc(prev);
  }, [doc]);

  const handleRedo = useCallback(() => {
    const future = historyRef.current.future;
    if (future.length === 0) return;
    const next = future[0];
    historyRef.current.future = future.slice(1);
    historyRef.current.past = [...historyRef.current.past, doc];
    setDoc(next);
  }, [doc]);

  // Poll selected component telemetry at 12Hz
  const selectedCompId = selectedIds.size === 1 ? Array.from(selectedIds)[0] : null;
  const selectedComp = useMemo(
    () => doc.components.find((c) => c.id === selectedCompId) ?? null,
    [doc.components, selectedCompId]
  );

  useEffect(() => {
    if (!selectedCompId) {
      setTelemetry(null);
      return;
    }
    const id = setInterval(() => {
      const vis = engine.store.visualStates.get(selectedCompId);
      setTelemetry({
        currentA: engine.store.componentCurrents.get(selectedCompId) ?? 0,
        powerW: engine.store.componentPowers.get(selectedCompId) ?? 0,
        region: vis?.operatingRegion,
        blown: vis?.blown
      });
    }, 85);
    return () => clearInterval(id);
  }, [selectedCompId, engine]);

  // Global Ctrl+Z / Ctrl+Y
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo]);

  const handleToggleLiveSwitch = (compId: string) => {
    engine.toggleInteractive(compId);
    setDoc((prev) => ({
      ...prev,
      components: prev.components.map((c) => {
        if (c.id !== compId) return c;
        const p = { ...c.params };
        if (c.type === 'spst') p.closed = Number(p.closed ?? 0) === 1 ? 0 : 1;
        else if (c.type === 'spdt' || c.type === 'dpdt' || c.type === 'mbbSwitch') p.position = Number(p.position ?? 0) === 1 ? 0 : 1;
        else if (c.type === 'crossSwitch') p.crossed = Number(p.crossed ?? 0) === 1 ? 0 : 1;
        else if (c.type === 'logicInput') p.state = Number(p.state ?? 0) === 1 ? 0 : 1;
        return { ...c, params: p };
      })
    }));
  };

  const triggerAnalysisSuite = useCallback(async (targetDoc: CircuitDocument) => {
    const cli = workerRef.current;
    if (!cli) return;
    const targetCompiled = compileTopology(targetDoc);
    const op = runOpAnalysis(targetCompiled, targetDoc);
    if (engine.store.nodeVoltages.length !== op.nodeVoltages.length) {
      engine.store.resize(targetCompiled.nodeCount, targetCompiled.wireSegments.length);
    }
    engine.store.nodeVoltages.set(op.nodeVoltages);
    const [ac, tr] = await Promise.all([
      cli.runAc(targetDoc),
      cli.runTran(targetDoc)
    ]);
    if (ac) setAcResult(ac);
    if (tr) setTranResult(tr);
  }, [engine]);

  const handleSetLiveParam = (compId: string, key: string, val: number | string) => {
    engine.setParam(compId, key, val);
    const nextDoc: CircuitDocument = {
      ...doc,
      components: doc.components.map((c) => (c.id === compId ? { ...c, params: { ...c.params, [key]: val } } : c))
    };
    setDoc(nextDoc);
    if (mode === 'analysis') {
      const now = performance.now();
      if (now - lastTuneRef.current >= 45) {
        lastTuneRef.current = now;
        void workerRef.current?.runAc(nextDoc).then((res) => { if (res) setAcResult(res); });
      }
    }
  };

  const handleUpdateComponent = (id: string, patch: Partial<ComponentInstance>) => {
    const next = {
      ...doc,
      components: doc.components.map((c) => (c.id === id ? { ...c, ...patch } : c))
    };
    commitDoc(next, true);
    engine.loadCircuit(next, true);
  };

  const handleAddProbe = (kind: 'voltage' | 'diff' | 'current' | 'power', targetA: string, targetB?: string) => {
    const nextCh = ((doc.probes.length % 4) + 1) as 1 | 2 | 3 | 4;
    const label = kind === 'diff' ? `V(${targetA},${targetB})` : kind === 'voltage' ? `V(${targetA})` : `${kind.toUpperCase()}(${targetA})`;
    const next: CircuitDocument = {
      ...doc,
      probes: [
        ...doc.probes.filter((p) => p.channel !== nextCh),
        { id: `pr_${Date.now().toString(36)}`, channel: nextCh, kind, targetA, targetB, label }
      ]
    };
    commitDoc(next, true);
    engine.loadCircuit(next, false);
  };

  const handleRemoveProbe = (channel: number) => {
    const next: CircuitDocument = {
      ...doc,
      probes: doc.probes.filter((p) => p.channel !== channel)
    };
    commitDoc(next, true);
    engine.loadCircuit(next, false);
  };

  const handleAddTuneSlider = (compId: string, paramKey: string) => {
    const comp = doc.components.find((c) => c.id === compId);
    if (!comp) return;
    const cur = Number(comp.params[paramKey] ?? 1000) || 1000;
    const sl: TuneSliderDef = {
      id: `sl_${Date.now().toString(36)}`,
      componentId: compId,
      paramKey,
      label: `${comp.refDes}.${paramKey}`,
      min: cur > 0 ? cur * 0.1 : 0,
      max: cur > 0 ? cur * 10 : 10,
      logScale: cur > 0 && paramKey !== 'position'
    };
    commitDoc({ ...doc, sliders: [...doc.sliders, sl] }, true);
  };

  const handleFocusErc = (d: ErcDiagnostic) => {
    if (d.x !== undefined && d.y !== undefined) {
      setFocusPoint({ x: d.x, y: d.y });
    }
    if (d.componentId) setSelectedIds(new Set([d.componentId]));
  };

  return (
    <div className="app-shell">
      <Toolbar
        mode={mode}
        onModeChange={(nextMode) => {
          setMode(nextMode);
          if (nextMode === 'analysis') {
            if (instrumentTab === 'charts' || instrumentTab === 'scope' || instrumentTab === 'dmm') setInstrumentTab('bode');
            void triggerAnalysisSuite(doc);
          }
        }}
        running={running}
        onToggleRunning={() => setRunning((r) => !r)}
        onStepOnce={() => { setRunning(false); engine.advanceSteps(1); }}
        onResetSim={() => engine.reset()}
        onResetBlown={() => engine.resetBlownParts()}
        tool={tool}
        onToolChange={setTool}
        presetId={presetId}
        presets={PRESET_METAS}
        onSelectPreset={(id) => {
          const entry = PRESET_LIBRARY.find((p) => p.id === id);
          if (!entry) return;
          setPresetId(id);
          commitDoc(entry.doc, true);
          setSelectedIds(new Set());
          setFitSignal((s) => s + 1);
          if (mode === 'analysis') void triggerAnalysisSuite(entry.doc);
        }}
        onNewBlank={() => {
          commitDoc(BLANK_DOC, true);
          setSelectedIds(new Set());
          setFitSignal((s) => s + 1);
        }}
        canUndo={historyRef.current.past.length > 0}
        canRedo={historyRef.current.future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onFitView={() => setFitSignal((s) => s + 1)}
        onOpenImportExport={(tab) => setImportExportTab(tab)}
        onToggleTheme={toggleTheme}
        onOpenReference={() => setRefOpen(true)}
      />

      {isSmallViewport && mode !== 'filter' && (
        <div className="mobile-advisory" role="status">
          {!advisoryDismissed ? (
            <span>
              <strong>Small Screen Mode:</strong> Full schematic authoring is best on a desktop screen (≥1024px). Touch pinch-zoom, live switches &amp; scopes work here.
            </span>
          ) : (
            <span style={{ color: 'var(--text-secondary)' }}>Mobile Bench Drawers:</span>
          )}
          <div style={{ display: 'flex', gap: 4, flexShrink: 0, marginLeft: 'auto' }}>
            <button type="button" className="btn" onClick={() => setMobileDrawer((d) => (d === 'parts' ? 'none' : 'parts'))}>
              Parts
            </button>
            <button type="button" className="btn" onClick={() => setMobileDrawer((d) => (d === 'inspector' ? 'none' : 'inspector'))}>
              Inspector
            </button>
            {!advisoryDismissed && (
              <button type="button" className="btn btn-icon" onClick={() => setAdvisoryDismissed(true)} aria-label="Dismiss advisory">
                ✕
              </button>
            )}
          </div>
        </div>
      )}

      {mode === 'filter' ? (
        <FilterStudio
          workerClient={workerRef.current}
          onDropToCanvas={(nextDoc) => {
            setPresetId('custom');
            commitDoc(nextDoc, true);
            setMode('analysis');
            setInstrumentTab('bode');
            void triggerAnalysisSuite(nextDoc);
            requestAnimationFrame(() => setFitSignal((s) => s + 1));
          }}
        />
      ) : (
        <main className={`workbench ${railCollapsed ? 'rail-collapsed' : ''} ${mobileDrawer !== 'none' ? `drawer-${mobileDrawer}` : ''}`}>
          {mobileDrawer !== 'none' && (
            <div className="mobile-drawer-backdrop" onClick={() => setMobileDrawer('none')} />
          )}
          <ComponentRail
            collapsed={railCollapsed}
            onToggleCollapse={() => setRailCollapsed((c) => !c)}
            tool={tool}
            onSelectTool={(t) => {
              setTool(t);
              if (mobileDrawer === 'parts') setMobileDrawer('none');
            }}
            ercDiagnostics={compiled.ercDiagnostics}
            onFocusErc={handleFocusErc}
          />

        <div className="center-stack">
          <SchematicCanvas
            doc={doc}
            compiled={compiled}
            engine={engine}
            tool={tool}
            onToolChange={setTool}
            selectedIds={selectedIds}
            onSelectIds={setSelectedIds}
            onChangeDoc={commitDoc}
            onToggleLiveSwitch={handleToggleLiveSwitch}
            onSetLiveParam={handleSetLiveParam}
            onAddProbe={handleAddProbe}
            showOpOverlays={showOpOverlays}
            onToggleOpOverlays={() => setShowOpOverlays((v) => !v)}
            simRate={simRate}
            onSimRateChange={setSimRate}
            fitSignal={fitSignal}
            focusPoint={focusPoint}
          />

          <InstrumentDock
            doc={doc}
            store={engine.store}
            selectedCompId={selectedCompId}
            activeTab={instrumentTab}
            onChangeTab={setInstrumentTab}
            tranOverlay={mode === 'analysis' ? tranResult : null}
            onRemoveProbe={handleRemoveProbe}
            bodePanel={
              <RfBodeCanvas
                acResult={acResult}
                noiseResult={noiseResult}
                onRunAc={() => { void workerRef.current?.runAc(doc).then((r) => { if (r) setAcResult(r); }); }}
                onRunNoise={() => { void workerRef.current?.runNoise(doc).then((r) => { if (r) setNoiseResult(r); }); }}
              />
            }
            dcFftPanel={
              <DcFftCanvas
                dcResult={dcResult}
                mcResult={mcResult}
                tranResult={tranResult}
                onRunDc={() => { void workerRef.current?.runDc(doc).then((r) => { if (r) setDcResult(r); }); }}
                onRunMc={() => {
                  const preferred = doc.probes[0]?.targetA ?? ['VOUT', 'OUT', 'VLED', 'MATCH', 'VCAP'].find((n) => compiled.nodeNames.includes(n));
                  const targetNet = preferred ?? compiled.nodeNames[compiled.nodeNames.length - 1] ?? 'GND';
                  void workerRef.current?.runStepMc(doc, { kind: 'montecarlo', runs: doc.analysis?.monteCarloRuns ?? 30, targetNet }).then((r) => { if (r) setMcResult(r); });
                }}
                onRunTran={() => { void workerRef.current?.runTran(doc).then((r) => { if (r) setTranResult(r); }); }}
              />
            }
          />
        </div>

        <InspectorPane
          doc={doc}
          selectedComp={selectedComp}
          telemetry={telemetry}
          mode={mode}
          onUpdateComponent={handleUpdateComponent}
          onRotateComponent={(id) => {
            const comp = doc.components.find((c) => c.id === id);
            if (!comp) return;
            handleUpdateComponent(id, { rotation: (((comp.rotation + 90) % 360) as 0 | 90 | 180 | 270) });
          }}
          onDeleteSelected={() => {
            if (selectedIds.size === 0) return;
            commitDoc({
              ...doc,
              components: doc.components.filter((c) => !selectedIds.has(c.id)),
              wires: doc.wires.filter((w) => !selectedIds.has(w.id))
            }, true);
            setSelectedIds(new Set());
          }}
          onAddTuneSlider={handleAddTuneSlider}
          onChangeTuneSlider={(sl, val) => handleSetLiveParam(sl.componentId, sl.paramKey, val)}
          onCommitTuneSlider={() => commitDoc({ ...doc, sliders: [...doc.sliders] }, true)}
          onRemoveTuneSlider={(id) => commitDoc({ ...doc, sliders: doc.sliders.filter((s) => s.id !== id) }, true)}
          onUpdateAnalysis={(patch) => commitDoc({ ...doc, analysis: { ...doc.analysis, ...patch } }, false)}
          onRunAnalysis={() => {
            setShowOpOverlays(true);
            void triggerAnalysisSuite(doc);
          }}
          onUpdateDirectives={(directives, params) => commitDoc({ ...doc, directives, params }, false)}
        />
        </main>
      )}

      <ImportExportDialog
        openTab={importExportTab}
        onClose={() => setImportExportTab(null)}
        doc={doc}
        acResult={acResult}
        tranResult={tranResult}
        onImportDoc={(nextDoc) => {
          commitDoc(nextDoc, true);
          setSelectedIds(new Set());
          setFitSignal((s) => s + 1);
          if (mode === 'analysis') void triggerAnalysisSuite(nextDoc);
        }}
      />

      <ReferenceDialog open={refOpen} onClose={() => setRefOpen(false)} />
    </div>
  );
}
