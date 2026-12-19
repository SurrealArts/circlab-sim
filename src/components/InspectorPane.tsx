import { RotateCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { OPAMP_PRESETS } from '../engine/devices/analogIcs';
import { BJT_PRESETS, DIODE_PRESETS, MOS_PRESETS } from '../engine/devices/semiconductors';
import { COMPONENT_CATALOG } from '../engine/model/catalog';
import type { AnalysisConfig, CircuitDocument, ComponentInstance, TuneSliderDef } from '../engine/model/types';
import { DEFAULT_ANALYSIS_CONFIG } from '../engine/model/types';
import { formatSiValue, parseSiValue } from '../engine/utils/si';
import type { AppMode } from './Toolbar';

export interface LiveComponentTelemetry {
  currentA: number;
  powerW: number;
  region?: string;
  blown?: boolean;
}

interface InspectorPaneProps {
  doc: CircuitDocument;
  selectedComp: ComponentInstance | null;
  telemetry: LiveComponentTelemetry | null;
  mode: AppMode;
  onUpdateComponent: (id: string, patch: Partial<ComponentInstance>, liveOnly?: boolean) => void;
  onCommitHistory?: () => void;
  onRotateComponent: (id: string) => void;
  onDeleteSelected: () => void;
  onAddTuneSlider: (compId: string, paramKey: string) => void;
  onUpdateTuneSlider: (id: string, patch: Partial<TuneSliderDef>) => void;
  onChangeTuneSlider: (slider: TuneSliderDef, value: number) => void;
  onCommitTuneSlider: (slider: TuneSliderDef) => void;
  onRemoveTuneSlider: (id: string) => void;
  onUpdateAnalysis: (patch: Partial<AnalysisConfig>) => void;
  onRunAnalysis: () => void;
  onUpdateDirectives: (directives: string[], params: Record<string, number>) => void;
}

export function InspectorPane({
  doc,
  selectedComp,
  telemetry,
  mode,
  onUpdateComponent,
  onCommitHistory,
  onRotateComponent,
  onDeleteSelected,
  onAddTuneSlider,
  onUpdateTuneSlider,
  onChangeTuneSlider,
  onCommitTuneSlider,
  onRemoveTuneSlider,
  onUpdateAnalysis,
  onRunAnalysis,
  onUpdateDirectives
}: InspectorPaneProps) {
  const [tab, setTab] = useState<'inspector' | 'tune' | 'analysis'>('inspector');
  const [directiveText, setDirectiveText] = useState(() => doc.directives.join('\n'));
  void onCommitTuneSlider;

  useEffect(() => {
    setDirectiveText(doc.directives.join('\n'));
  }, [doc.directives]);

  const analysisCfg: AnalysisConfig = { ...DEFAULT_ANALYSIS_CONFIG, ...doc.analysis };
  const entry = selectedComp ? COMPONENT_CATALOG[selectedComp.type] : null;

  const parseDirectiveBlock = (raw: string) => {
    setDirectiveText(raw);
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const nextParams: Record<string, number> = {};
    const analysisPatch: Partial<AnalysisConfig> = {};
    for (const line of lines) {
      const mParam = line.match(/^\.param\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i);
      if (mParam) {
        const val = parseSiValue(mParam[2], nextParams);
        if (val !== null) nextParams[mParam[1]] = val;
        continue;
      }
      const mTemp = line.match(/^\.temp\s+(\S+)/i);
      if (mTemp) {
        const temp = parseSiValue(mTemp[1], nextParams);
        if (temp !== null) analysisPatch.tempC = temp;
        continue;
      }
      const mTran = line.match(/^\.tran\s+(\S+)(?:\s+(\S+))?(?:\s+(uic))?/i);
      if (mTran) {
        const stop = parseSiValue(mTran[1], nextParams);
        if (stop !== null && stop > 0) analysisPatch.tranStop = stop;
        if (mTran[2]) {
          if (mTran[2].toLowerCase() === 'uic') {
            analysisPatch.tranUic = true;
          } else {
            const maxStep = parseSiValue(mTran[2], nextParams);
            if (maxStep !== null && maxStep > 0) analysisPatch.tranMaxStep = maxStep;
          }
        }
        if (mTran[3]) analysisPatch.tranUic = true;
        continue;
      }
      const mAc = line.match(/^\.ac\s+(dec|lin)\s+(\S+)\s+(\S+)\s+(\S+)/i);
      if (mAc) {
        const pts = parseSiValue(mAc[2], nextParams);
        const fStart = parseSiValue(mAc[3], nextParams);
        const fStop = parseSiValue(mAc[4], nextParams);
        if (pts !== null && pts >= 2) analysisPatch.acPointsPerDecade = Math.round(pts);
        if (fStart !== null && fStart > 0) analysisPatch.acStartHz = fStart;
        if (fStop !== null && fStop > 0) analysisPatch.acStopHz = fStop;
        continue;
      }
      const mDc = line.match(/^\.dc\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/i);
      if (mDc) {
        analysisPatch.dcSourceId = mDc[1];
        const start = parseSiValue(mDc[2], nextParams);
        const stop = parseSiValue(mDc[3], nextParams);
        const step = parseSiValue(mDc[4], nextParams);
        if (start !== null) analysisPatch.dcStart = start;
        if (stop !== null) analysisPatch.dcStop = stop;
        if (step !== null && step > 0) analysisPatch.dcStep = step;
      }
    }
    onUpdateDirectives(lines, nextParams);
    if (Object.keys(analysisPatch).length > 0) {
      onUpdateAnalysis(analysisPatch);
    }
  };

  return (
    <aside className="side-pane" aria-label="Inspector and Analysis Setup">
      <div className="side-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          className="tab-btn"
          aria-selected={tab === 'inspector'}
          onClick={() => setTab('inspector')}
        >
          Inspector
        </button>
        <button
          type="button"
          role="tab"
          className="tab-btn"
          aria-selected={tab === 'tune'}
          onClick={() => setTab('tune')}
        >
          Live Tune ({doc.sliders.length})
        </button>
        <button
          type="button"
          role="tab"
          className="tab-btn"
          aria-selected={tab === 'analysis'}
          onClick={() => setTab('analysis')}
        >
          SPICE Setup
        </button>
      </div>

      <div className="side-body">
        {tab === 'inspector' && (
          <div className="panel-stack">
            {!selectedComp || !entry ? (
              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">{doc.title}</h3>
                  <span className="badge badge-accent">{doc.components.length} parts</span>
                </div>
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 12.5 }}>
                  Click any component to inspect parameters, tolerances, physical DIP pinouts, or attach a Live Tune Slider.
                  Click wires to probe <code className="mono">V(n)</code>, drag A→B for differential <code className="mono">V(a,b)</code>, or Alt+click for power <code className="mono">P</code>.
                </p>
              </div>
            ) : (
              <>
                <div className="card card-accent">
                  <div className="card-header">
                    <div>
                      <strong className="mono" style={{ fontSize: 14 }}>{selectedComp.refDes}</strong>{' '}
                      <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{entry.name}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button type="button" className="btn btn-icon" onClick={() => onRotateComponent(selectedComp.id)} title="Rotate 90° (R)">
                        <RotateCw size={13} />
                      </button>
                      <button type="button" className="btn btn-icon btn-danger" onClick={onDeleteSelected} title="Delete">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {telemetry && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                      <span className="badge badge-accent mono">I = {formatSiValue(telemetry.currentA, 'A')}</span>
                      <span className="badge badge-warn mono">P = {formatSiValue(telemetry.powerW, 'W')}</span>
                      {telemetry.region && <span className="badge badge-ok mono">{telemetry.region}</span>}
                      {telemetry.blown && <span className="badge badge-danger">BLOWN (SOA)</span>}
                    </div>
                  )}

                  <div className="field-group">
                    <label className="field-label">Reference Designator</label>
                    <input
                      type="text"
                      className="text-input"
                      value={selectedComp.refDes}
                      onChange={(e) => onUpdateComponent(selectedComp.id, { refDes: e.target.value })}
                    />
                  </div>

                  {entry.presets && entry.presets.length > 0 && (
                    <div className="field-group">
                      <label className="field-label">Part Model Preset</label>
                      <select
                        className="text-input"
                        value={selectedComp.modelPreset ?? entry.defaultPreset ?? entry.presets[0]}
                        onChange={(e) => {
                          const preset = e.target.value;
                          let extra: Record<string, number | string> = {};
                          if (selectedComp.type === 'diode' || selectedComp.type === 'zener' || selectedComp.type === 'led') {
                            if (DIODE_PRESETS[preset]) extra = { ...DIODE_PRESETS[preset] };
                          } else if (selectedComp.type === 'npn' || selectedComp.type === 'pnp') {
                            if (BJT_PRESETS[preset]) extra = { ...BJT_PRESETS[preset] };
                          } else if (selectedComp.type === 'nmos' || selectedComp.type === 'pmos') {
                            if (MOS_PRESETS[preset]) extra = { ...MOS_PRESETS[preset] };
                          } else if (selectedComp.type === 'opamp') {
                            if (OPAMP_PRESETS[preset]) extra = { ...OPAMP_PRESETS[preset], ideal: preset === 'Ideal' ? 1 : 0 };
                            else if (preset === 'Ideal') extra = { ideal: 1 };
                          }
                          onUpdateComponent(selectedComp.id, {
                            modelPreset: preset,
                            params: { ...selectedComp.params, ...extra }
                          });
                        }}
                      >
                        {entry.presets.map((pr) => (
                          <option key={pr} value={pr}>{pr}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  {entry.paramSchema.map((schema) => {
                    const curVal = selectedComp.params[schema.key] ?? entry.defaultParams[schema.key] ?? '';
                    const parsedPreview = schema.kind === 'si' ? parseSiValue(curVal, doc.params) : null;
                    return (
                      <div className="field-group" key={schema.key}>
                        <div className="field-label">
                          <span>{schema.label}</span>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {parsedPreview !== null && (
                              <span className="mono" style={{ color: 'var(--accent)' }}>
                                {formatSiValue(parsedPreview, schema.unit ?? '')}
                              </span>
                            )}
                            {(schema.kind === 'si' || schema.kind === 'number') && (
                              <button
                                type="button"
                                className="btn"
                                style={{ minBlockSize: 20, padding: '0 6px', fontSize: 10.5 }}
                                onClick={() => onAddTuneSlider(selectedComp.id, schema.key)}
                                title="Pin to Live Tune Sliders"
                              >
                                <SlidersHorizontal size={10} /> Tune
                              </button>
                            )}
                          </span>
                        </div>
                        {schema.kind === 'select' ? (
                          <select
                            className="text-input"
                            value={String(curVal)}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const num = Number(raw);
                              onUpdateComponent(selectedComp.id, {
                                params: {
                                  ...selectedComp.params,
                                  [schema.key]: Number.isFinite(num) && raw !== '' && !isNaN(num) && typeof entry.defaultParams[schema.key] === 'number' ? num : raw
                                }
                              });
                            }}
                          >
                            {schema.options?.map((opt) => (
                              <option key={String(opt.value)} value={String(opt.value)}>{opt.label}</option>
                            ))}
                          </select>
                        ) : schema.kind === 'boolean' ? (
                          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={Number(curVal) === 1}
                              onChange={(e) =>
                                onUpdateComponent(selectedComp.id, {
                                  params: { ...selectedComp.params, [schema.key]: e.target.checked ? 1 : 0 }
                                })
                              }
                            />
                            <span>{Number(curVal) === 1 ? 'Enabled' : 'Disabled'}</span>
                          </label>
                        ) : schema.kind === 'text' ? (
                          <input
                            type="text"
                            className="text-input"
                            value={String(curVal)}
                            onChange={(e) => {
                              onUpdateComponent(selectedComp.id, {
                                params: {
                                  ...selectedComp.params,
                                  [schema.key]: e.target.value
                                }
                              }, true);
                            }}
                            onBlur={() => onCommitHistory?.()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') onCommitHistory?.();
                            }}
                          />
                        ) : (
                          <input
                            type="text"
                            className={`text-input ${schema.kind === 'si' && parsedPreview === null ? 'error' : ''}`}
                            value={String(curVal)}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const num = Number(raw);
                              onUpdateComponent(selectedComp.id, {
                                params: {
                                  ...selectedComp.params,
                                  [schema.key]: schema.kind === 'number' && Number.isFinite(num) && raw.trim() !== '' ? num : raw
                                }
                              }, true);
                            }}
                            onBlur={() => onCommitHistory?.()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') onCommitHistory?.();
                            }}
                          />
                        )}
                      </div>
                    );
                  })}

                  <div className="field-group">
                    <label className="field-label">Monte Carlo Tolerance</label>
                    <select
                      className="text-input"
                      value={String(selectedComp.tolerance ?? 0.05)}
                      onChange={(e) => onUpdateComponent(selectedComp.id, { tolerance: Number(e.target.value) })}
                    >
                      <option value="0.001">0.1% (Precision)</option>
                      <option value="0.01">1% (E96)</option>
                      <option value="0.02">2% (E24)</option>
                      <option value="0.05">5% (E24)</option>
                      <option value="0.1">10% (E12)</option>
                      <option value="0.2">20%</option>
                    </select>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'tune' && (
          <div className="panel-stack">
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Live Tune Sliders</h3>
                <span className="badge badge-accent">{mode === 'analysis' ? '15–30Hz Re-Solve' : 'Real-Time'}</span>
              </div>
              {doc.sliders.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 12 }}>
                  Select any component in Inspector and click <strong>Tune</strong> to bind a parameter slider here.
                </p>
              ) : (
                doc.sliders.map((sl) => {
                  const comp = doc.components.find((c) => c.id === sl.componentId);
                  const curVal = comp ? (parseSiValue(comp.params[sl.paramKey], doc.params) ?? sl.min) : sl.min;
                  return (
                    <div key={sl.id} className="field-group" style={{ paddingBottom: 8, borderBottom: '1px solid var(--border-subtle)' }}>
                      <div className="field-label">
                        <span>{sl.label}</span>
                        <span className="mono">{formatSiValue(curVal)}</span>
                      </div>
                      <input
                        type="range"
                        min={sl.logScale ? Math.log10(Math.max(1e-12, sl.min)) : sl.min}
                        max={sl.logScale ? Math.log10(Math.max(1e-11, sl.max)) : sl.max}
                        step="any"
                        value={sl.logScale ? Math.log10(Math.max(1e-12, curVal)) : curVal}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          const val = sl.logScale ? Math.pow(10, raw) : raw;
                          onChangeTuneSlider(sl, val);
                        }}
                      />
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', fontSize: 11 }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <span style={{ color: 'var(--text-secondary)' }}>Min</span>
                          <input
                            type="number"
                            step="any"
                            className="text-input mono"
                            style={{ width: 62, minBlockSize: 22, padding: '1px 4px', fontSize: 11 }}
                            value={sl.min}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v)) onUpdateTuneSlider(sl.id, { min: v });
                            }}
                          />
                        </label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <span style={{ color: 'var(--text-secondary)' }}>Max</span>
                          <input
                            type="number"
                            step="any"
                            className="text-input mono"
                            style={{ width: 62, minBlockSize: 22, padding: '1px 4px', fontSize: 11 }}
                            value={sl.max}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v)) onUpdateTuneSlider(sl.id, { max: v });
                            }}
                          />
                        </label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={sl.logScale}
                            onChange={(e) => onUpdateTuneSlider(sl.id, { logScale: e.target.checked })}
                          />
                          <span>Log</span>
                        </label>
                        <button type="button" className="btn btn-danger" style={{ minBlockSize: 22, fontSize: 11, marginLeft: 'auto' }} onClick={() => onRemoveTuneSlider(sl.id)}>
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {tab === 'analysis' && (
          <div className="panel-stack">
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Analysis Parameters</h3>
                <button type="button" className="btn btn-primary" style={{ minBlockSize: 24, fontSize: 11.5 }} onClick={onRunAnalysis}>
                  Run Analysis
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="field-group">
                  <label className="field-label">.tran Stop (s)</label>
                  <input type="number" step="any" className="text-input" value={analysisCfg.tranStop} onChange={(e) => onUpdateAnalysis({ tranStop: Number(e.target.value) })} />
                </div>
                <div className="field-group">
                  <label className="field-label">.tran MaxStep (s)</label>
                  <input type="number" step="any" className="text-input" value={analysisCfg.tranMaxStep} onChange={(e) => onUpdateAnalysis({ tranMaxStep: Number(e.target.value) })} />
                </div>
                <div className="field-group" style={{ gridColumn: '1 / -1' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(analysisCfg.tranUic)}
                      onChange={(e) => onUpdateAnalysis({ tranUic: e.target.checked })}
                    />
                    <span>.tran UIC (Use Initial Conditions — skip DC .op pre-init)</span>
                  </label>
                </div>
                <div className="field-group">
                  <label className="field-label">.ac Start (Hz)</label>
                  <input type="number" step="any" className="text-input" value={analysisCfg.acStartHz} onChange={(e) => onUpdateAnalysis({ acStartHz: Number(e.target.value) })} />
                </div>
                <div className="field-group">
                  <label className="field-label">.ac Stop (Hz)</label>
                  <input type="number" step="any" className="text-input" value={analysisCfg.acStopHz} onChange={(e) => onUpdateAnalysis({ acStopHz: Number(e.target.value) })} />
                </div>
                <div className="field-group">
                  <label className="field-label">RF Ref Z0 (Ω)</label>
                  <input type="number" step="any" className="text-input" value={analysisCfg.rfZ0} onChange={(e) => onUpdateAnalysis({ rfZ0: Number(e.target.value) })} />
                </div>
                <div className="field-group">
                  <label className="field-label">MC Runs</label>
                  <input type="number" className="text-input" value={analysisCfg.monteCarloRuns} onChange={(e) => onUpdateAnalysis({ monteCarloRuns: Math.max(5, Number(e.target.value)) })} />
                </div>
                <div className="field-group">
                  <label className="field-label">.dc Source Ref</label>
                  <input type="text" className="text-input" value={analysisCfg.dcSourceId} onChange={(e) => onUpdateAnalysis({ dcSourceId: e.target.value })} />
                </div>
                <div className="field-group">
                  <label className="field-label">.dc Start → Stop</label>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <input type="number" step="any" className="text-input" value={analysisCfg.dcStart} onChange={(e) => onUpdateAnalysis({ dcStart: Number(e.target.value) })} />
                    <input type="number" step="any" className="text-input" value={analysisCfg.dcStop} onChange={(e) => onUpdateAnalysis({ dcStop: Number(e.target.value) })} />
                  </div>
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h3 className="card-title">SPICE Directives &amp; .param</h3>
              </div>
              <textarea
                rows={4}
                className="text-input"
                placeholder={'.param R_load = 1k\n.temp 27'}
                value={directiveText}
                onChange={(e) => parseDirectiveBlock(e.target.value)}
              />
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
