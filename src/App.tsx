import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ComponentRail } from './components/ComponentRail';
import { InspectorPane, type LiveComponentTelemetry } from './components/InspectorPane';
import { SchematicCanvas } from './components/SchematicCanvas';
import { Toolbar, type AppMode, type EditorTool, type PresetMeta } from './components/Toolbar';
import { InstrumentDock, type InstrumentTab } from './components/instruments/InstrumentDock';
import { RfBodeCanvas } from './components/instruments/RfBodeCanvas';
import { DcFftCanvas } from './components/instruments/DcFftCanvas';
import { FilterStudio } from './components/filter/FilterStudio';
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

const STARTER_DOC: CircuitDocument = {
  version: 1,
  title: 'DC Voltage Divider & LED Lab',
  components: [
    { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 80, y: 160, rotation: 0, params: { voltage: 5 } },
    { id: 'g1', refDes: 'GND1', type: 'ground', x: 80, y: 224, rotation: 0, params: {} },
    { id: 'sw1', refDes: 'SW1', type: 'spst', x: 160, y: 128, rotation: 0, params: { closed: 1 } },
    { id: 'r1', refDes: 'R1', type: 'resistor', x: 256, y: 128, rotation: 0, params: { resistance: 220 } },
    { id: 'd1', refDes: 'D1', type: 'led', x: 336, y: 160, rotation: 90, params: { color: 'red', maxCurrent: 0.035, nomCurrent: 0.015 } }
  ],
  wires: [
    { id: 'w1', points: [{ x: 80, y: 128 }, { x: 128, y: 128 }] },
    { id: 'w2', points: [{ x: 192, y: 128 }, { x: 224, y: 128 }] },
    { id: 'w3', points: [{ x: 288, y: 128 }, { x: 336, y: 128 }] },
    { id: 'w4', points: [{ x: 80, y: 192 }, { x: 336, y: 192 }] }
  ],
  netLabels: [
    { id: 'nl1', name: 'VIN', x: 80, y: 128 },
    { id: 'nl2', name: 'VLED', x: 336, y: 128 }
  ],
  probes: [
    { id: 'pr1', channel: 1, kind: 'voltage', targetA: 'VLED', label: 'V(VLED)' }
  ],
  sliders: [],
  params: {},
  directives: [],
  subcircuits: []
};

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

const INITIAL_PRESETS: PresetMeta[] = [
  { id: 'starter-led', name: 'Starter: Switch + 220Ω + LED', category: 'Basics' }
];

function loadSavedState(): { doc: CircuitDocument; presetId: string } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.doc && Array.isArray(parsed.doc.components)) {
        return { doc: parsed.doc, presetId: parsed.presetId ?? 'starter-led' };
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return { doc: STARTER_DOC, presetId: 'starter-led' };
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
  const [showOpOverlays, setShowOpOverlays] = useState(true);
  const [instrumentTab, setInstrumentTab] = useState<InstrumentTab>('scope');
  const [fitSignal, setFitSignal] = useState(1);
  const [focusPoint, setFocusPoint] = useState<Point | null>(null);
  const [telemetry, setTelemetry] = useState<LiveComponentTelemetry | null>(null);
  const [acResult, setAcResult] = useState<AcResult | null>(null);
  const [noiseResult, setNoiseResult] = useState<NoiseResult | null>(null);
  const [tranResult, setTranResult] = useState<TranWorkerOutput | null>(null);
  const [dcResult, setDcResult] = useState<DcWorkerOutput | null>(null);
  const [mcResult, setMcResult] = useState<StepMcResult | null>(null);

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
    engine.store.running = running;
  }, [compiled.topologyKey]); // eslint-disable-line react-hooks/exhaustive-deps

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
        else if (c.type === 'spdt' || c.type === 'dpdt') p.position = Number(p.position ?? 0) === 1 ? 0 : 1;
        else if (c.type === 'logicInput') p.state = Number(p.state ?? 0) === 1 ? 0 : 1;
        return { ...c, params: p };
      })
    }));
  };

  const triggerAnalysisSuite = useCallback(async (targetDoc: CircuitDocument) => {
    const cli = workerRef.current;
    if (!cli) return;
    const op = runOpAnalysis(compileTopology(targetDoc), targetDoc);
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
        onModeChange={setMode}
        running={running}
        onToggleRunning={() => setRunning((r) => !r)}
        onStepOnce={() => { setRunning(false); engine.advanceSteps(1); }}
        onResetSim={() => engine.reset()}
        onResetBlown={() => engine.resetBlownParts()}
        tool={tool}
        onToolChange={setTool}
        presetId={presetId}
        presets={INITIAL_PRESETS}
        onSelectPreset={(id) => {
          setPresetId(id);
          commitDoc(STARTER_DOC, true);
          setFitSignal((s) => s + 1);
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
        onOpenImportExport={() => {}}
        onToggleTheme={toggleTheme}
        onOpenReference={() => {}}
      />

      {mode === 'filter' ? (
        <FilterStudio
          workerClient={workerRef.current}
          onDropToCanvas={(nextDoc) => {
            commitDoc(nextDoc, true);
            setMode('analysis');
            setInstrumentTab('bode');
            void triggerAnalysisSuite(nextDoc);
            setFitSignal((s) => s + 1);
          }}
        />
      ) : (
        <main className={`workbench ${railCollapsed ? 'rail-collapsed' : ''}`}>
        <ComponentRail
          collapsed={railCollapsed}
          onToggleCollapse={() => setRailCollapsed((c) => !c)}
          tool={tool}
          onSelectTool={setTool}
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
                  const targetNet = compiled.nodeNames.find((n) => n !== 'GND') ?? 'GND';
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
    </div>
  );
}
