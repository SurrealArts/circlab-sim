import { useEffect, useMemo, useRef, useState } from 'react';
import {
  designFilterPrototype,
  type FilterFamily
} from '../../engine/filter/prototypes';
import {
  buildSecondOrderSections,
  transformFilter,
  type FilterModel,
  type FilterResponseType
} from '../../engine/filter/transforms';
import {
  synthesizeFilterCircuit,
  type ESeries,
  type FilterTopology
} from '../../engine/filter/synthesis';
import type { Complex } from '../../engine/math/complex';
import type { CircuitDocument } from '../../engine/model/types';
import type { AcResult } from '../../engine/solver/acRfSolver';
import { runAcAnalysis } from '../../engine/solver/acRfSolver';
import { AnalysisClient } from '../../workers/analysisClient';
import { AudioBridge, type AuditionSourceKind } from '../../store/audioBridge';
import { SPlaneCanvas } from './SPlaneCanvas';
import { FilterPlotsCanvas } from './FilterPlotsCanvas';
import { formatSiValue } from '../../engine/utils/si';

interface FilterStudioProps {
  workerClient: AnalysisClient | null;
  onDropToCanvas: (doc: CircuitDocument) => void;
}

const OP_AMP_PRESETS: Array<{ label: string; gbwHz: number }> = [
  { label: 'Ideal (∞ GBW)', gbwHz: 1e12 },
  { label: 'LM358 (1 MHz)', gbwHz: 1e6 },
  { label: 'TL072 (3 MHz)', gbwHz: 3e6 },
  { label: 'OPA2134 (8 MHz)', gbwHz: 8e6 },
  { label: 'LM4562 (55 MHz)', gbwHz: 55e6 }
];

export function FilterStudio({ workerClient, onDropToCanvas }: FilterStudioProps) {
  const [family, setFamily] = useState<FilterFamily>('butterworth');
  const [response, setResponse] = useState<FilterResponseType>('lp');
  const [order, setOrder] = useState(4);
  const [fcHz, setFcHz] = useState(1000);
  const [bwHz, setBwHz] = useState(300);
  const [rippleDb, setRippleDb] = useState(1.0);
  const [stopAttenDb, setStopAttenDb] = useState(45);
  const [topology, setTopology] = useState<FilterTopology>('sallen-key');
  const [eSeries, setESeries] = useState<ESeries>('E24');
  const [opAmpIdx, setOpAmpIdx] = useState(2); // TL072 default
  const [probeFreqHz, setProbeFreqHz] = useState<number | null>(null);

  // Custom editable pole/zero override when user drags on s-plane
  const [customPoles, setCustomPoles] = useState<Complex[] | null>(null);
  const [customZeros, setCustomZeros] = useState<Complex[] | null>(null);

  // Actual MNA verification result (green overlay)
  const [mnaAcResult, setMnaAcResult] = useState<AcResult | null>(null);

  // Web Audio audition state
  const audioRef = useRef<AudioBridge | null>(null);
  const [auditionPlaying, setAuditionPlaying] = useState(false);
  const [auditionSource, setAuditionSource] = useState<AuditionSourceKind>('saw');
  const [auditionFreq, setAuditionFreq] = useState(220);
  const [syncPitch, setSyncPitch] = useState(true);

  useEffect(() => {
    const ab = new AudioBridge();
    audioRef.current = ab;
    return () => {
      ab.dispose();
    };
  }, []);

  const model: FilterModel = useMemo(() => {
    if (family === 'custom' && customPoles && customZeros) {
      return {
        family: 'custom',
        response,
        order: customPoles.length,
        fcHz,
        bwHz,
        poles: customPoles,
        zeros: customZeros,
        gain: 1,
        sections: buildSecondOrderSections(customPoles, customZeros, 1)
      };
    }
    const proto = designFilterPrototype(family === 'custom' ? 'butterworth' : family, {
      order,
      rippleDb,
      stopAttenDb
    });
    return transformFilter(proto, response, fcHz, bwHz);
  }, [family, response, order, fcHz, bwHz, rippleDb, stopAttenDb, customPoles, customZeros]);

  // Apply chosen op-amp GBW to synthesized circuit
  const synthesizedDoc = useMemo(() => {
    const doc = synthesizeFilterCircuit(model, topology, {
      eSeries,
      opAmpPreset: OP_AMP_PRESETS[opAmpIdx].label.split(' ')[0]
    });
    const gbw = OP_AMP_PRESETS[opAmpIdx].gbwHz;
    for (const c of doc.components) {
      if (c.type === 'opamp') {
        c.params.gbw = gbw;
        c.params.aol = gbw > 1e11 ? 1e7 : 100000;
        c.params.ideal = gbw > 1e11 ? 1 : 0;
      }
    }
    doc.title = `${family.toUpperCase()} ${response.toUpperCase()} O${model.order} @ ${formatSiValue(fcHz, 'Hz')}`;
    return doc;
  }, [model, topology, eSeries, opAmpIdx, family, response, fcHz]);

  // Keep AudioWorklet biquads updated smoothly as user drags poles or sliders
  useEffect(() => {
    if (auditionPlaying && audioRef.current) {
      audioRef.current.updateFilterSections(model.sections);
    }
  }, [model, auditionPlaying]);

  useEffect(() => {
    if (auditionPlaying && audioRef.current) {
      const targetFreq =
        syncPitch && probeFreqHz !== null && probeFreqHz > 0
          ? Math.max(20, Math.min(18000, probeFreqHz))
          : auditionFreq;
      audioRef.current.updateAuditionSource(auditionSource, targetFreq, 0.24);
    }
  }, [auditionSource, auditionFreq, probeFreqHz, syncPitch, auditionPlaying]);

  // Verify synthesized MNA circuit via Worker (or synchronous fallback in headless tests)
  useEffect(() => {
    let cancelled = false;
    const fStart = Math.max(1, fcHz / 50);
    const fStop = Math.max(fStart * 100, fcHz * 50);
    const cfg = { acStartHz: fStart, acStopHz: fStop, acPointsPerDecade: 22 };

    const timer = setTimeout(async () => {
      try {
        if (workerClient) {
          const res = await workerClient.runAc(synthesizedDoc, cfg, 'OUT');
          if (!cancelled && res) setMnaAcResult(res);
        } else {
          const res = runAcAnalysis(synthesizedDoc, cfg, 'OUT');
          if (!cancelled) setMnaAcResult(res);
        }
      } catch {
        // Ignore transient invalid states during pole dragging
      }
    }, 60);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [synthesizedDoc, fcHz, workerClient]);

  const handleEditPolesZeros = (poles: Complex[], zeros: Complex[]) => {
    setFamily('custom');
    setCustomPoles(poles);
    setCustomZeros(zeros);
  };

  const handleToggleAudition = async () => {
    const ab = audioRef.current;
    if (!ab) return;
    if (auditionPlaying) {
      ab.stop();
      setAuditionPlaying(false);
    } else {
      const ok = await ab.startFilterAudition(model.sections, auditionSource, auditionFreq, 0.24);
      setAuditionPlaying(ok);
    }
  };

  const handleAddCustomBiquad = () => {
    const wc = 2 * Math.PI * fcHz;
    const p1: Complex = { re: -0.5 * wc, im: 0.866 * wc };
    const p2: Complex = { re: -0.5 * wc, im: -0.866 * wc };
    handleEditPolesZeros([...model.poles, p1, p2], model.zeros);
  };

  const handleResetCustom = () => {
    setFamily('butterworth');
    setCustomPoles(null);
    setCustomZeros(null);
  };

  return (
    <div className="filter-studio-grid">
      {/* Left Control Column */}
      <aside className="dock-controls filter-sidebar" style={{ borderLeft: 'none', borderRight: '1px solid var(--border-subtle)', padding: '12px', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 13 }}>Analog Filter Studio</strong>
          <button
            className="btn-primary"
            style={{ fontSize: 11.5, padding: '4px 10px' }}
            onClick={() => {
              if (auditionPlaying) {
                audioRef.current?.stop();
                setAuditionPlaying(false);
              }
              onDropToCanvas(synthesizedDoc);
            }}
          >
            Drop onto Canvas →
          </button>
        </div>

        <label className="insp-field">
          <span>Approximation Family</span>
          <select
            className="text-input"
            value={family}
            onChange={(e) => {
              const f = e.target.value as FilterFamily;
              if (f !== 'custom') {
                setCustomPoles(null);
                setCustomZeros(null);
              }
              setFamily(f);
            }}
          >
            <option value="butterworth">Butterworth (Maximally Flat)</option>
            <option value="chebyshev1">Chebyshev Type I (Passband Ripple)</option>
            <option value="chebyshev2">Inverse Chebyshev (Type II)</option>
            <option value="bessel">Bessel–Thomson (Linear Phase)</option>
            <option value="elliptic">Elliptic / Cauer (Sharpest Cutoff)</option>
            <option value="custom">Custom (Drag s-Plane Poles/Zeros)</option>
          </select>
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label className="insp-field">
            <span>Response</span>
            <select
              className="text-input"
              value={response}
              onChange={(e) => {
                if (family === 'custom') setFamily('butterworth');
                setResponse(e.target.value as FilterResponseType);
              }}
            >
              <option value="lp">Lowpass</option>
              <option value="hp">Highpass</option>
              <option value="bp">Bandpass</option>
              <option value="bs">Bandstop (Notch)</option>
              <option value="ap">Allpass (Delay)</option>
            </select>
          </label>

          <label className="insp-field">
            <span>Order ({order})</span>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={order}
              onChange={(e) => {
                if (family === 'custom') setFamily('butterworth');
                setOrder(Number(e.target.value));
              }}
            />
          </label>
        </div>

        <label className="insp-field">
          <span>Cutoff / Center Freq ({formatSiValue(fcHz, 'Hz')})</span>
          <input
            type="range"
            min={Math.log10(20)}
            max={Math.log10(200000)}
            step={0.01}
            value={Math.log10(Math.max(20, Math.min(200000, fcHz)))}
            onChange={(e) => setFcHz(Math.round(Math.pow(10, Number(e.target.value))))}
          />
          <input
            type="number"
            className="text-input"
            min={1}
            value={fcHz}
            onChange={(e) => setFcHz(Math.max(1, Number(e.target.value) || 1000))}
          />
        </label>

        {(response === 'bp' || response === 'bs') && (
          <label className="insp-field">
            <span>Bandwidth ({formatSiValue(bwHz, 'Hz')})</span>
            <input
              type="number"
              className="text-input"
              min={1}
              value={bwHz}
              onChange={(e) => setBwHz(Math.max(1, Number(e.target.value) || 100))}
            />
          </label>
        )}

        {(family === 'chebyshev1' || family === 'elliptic') && (
          <label className="insp-field">
            <span>Passband Ripple ({rippleDb.toFixed(1)} dB)</span>
            <input
              type="range"
              min={0.1}
              max={6}
              step={0.1}
              value={rippleDb}
              onChange={(e) => setRippleDb(Number(e.target.value))}
            />
          </label>
        )}

        {(family === 'chebyshev2' || family === 'elliptic') && (
          <label className="insp-field">
            <span>Stopband Attenuation ({stopAttenDb} dB)</span>
            <input
              type="range"
              min={20}
              max={85}
              step={1}
              value={stopAttenDb}
              onChange={(e) => setStopAttenDb(Number(e.target.value))}
            />
          </label>
        )}

        <hr style={{ border: 0, borderTop: '1px solid var(--border-subtle)', width: '100%' }} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label className="insp-field">
            <span>Topology</span>
            <select className="text-input" value={topology} onChange={(e) => setTopology(e.target.value as FilterTopology)}>
              <option value="sallen-key">Sallen-Key</option>
              <option value="mfb">Multiple Feedback (MFB)</option>
              <option value="khn">State Variable (KHN)</option>
              <option value="twin-t">Twin-T Active Notch</option>
              <option value="allpass">Allpass Equalizer</option>
              <option value="lc-ladder">Passive LC Ladder (50Ω)</option>
            </select>
          </label>

          <label className="insp-field">
            <span>R/C E-Series</span>
            <select className="text-input" value={eSeries} onChange={(e) => setESeries(e.target.value as ESeries)}>
              <option value="exact">Exact Ideal</option>
              <option value="E12">E12 (10%)</option>
              <option value="E24">E24 (5%)</option>
              <option value="E96">E96 (1%)</option>
            </select>
          </label>
        </div>

        {topology !== 'lc-ladder' && (
          <label className="insp-field">
            <span>Op-Amp Model (Finite GBW)</span>
            <select className="text-input" value={opAmpIdx} onChange={(e) => setOpAmpIdx(Number(e.target.value))}>
              {OP_AMP_PRESETS.map((p, idx) => (
                <option key={p.label} value={idx}>{p.label}</option>
              ))}
            </select>
          </label>
        )}

        <hr style={{ border: 0, borderTop: '1px solid var(--border-subtle)', width: '100%' }} />

        {/* Live Web Audio Audition */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 12 }}>Web Audio Audition</strong>
            <button
              className={auditionPlaying ? 'btn-danger' : 'btn-ghost'}
              style={{ fontSize: 11, padding: '3px 8px' }}
              onClick={() => { void handleToggleAudition(); }}
            >
              {auditionPlaying ? 'Stop Audio' : 'Play Filter'}
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <select
              className="text-input"
              value={auditionSource}
              onChange={(e) => setAuditionSource(e.target.value as AuditionSourceKind)}
            >
              <option value="saw">Sawtooth Sweep</option>
              <option value="square">Square Harmonic</option>
              <option value="sine">Pure Sine</option>
              <option value="noise">White Noise</option>
              <option value="file">Audio File…</option>
            </select>
            <input
              type="number"
              className="text-input"
              min={20}
              max={12000}
              value={auditionFreq}
              onChange={(e) => setAuditionFreq(Math.max(20, Number(e.target.value) || 220))}
              title="Generator frequency (Hz)"
            />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-secondary)' }}>
            <input type="checkbox" checked={syncPitch} onChange={(e) => setSyncPitch(e.target.checked)} />
            <span>Sync Pitch to Plot/S-Plane Cursor</span>
          </label>
          {auditionSource === 'file' && (
            <label className="btn" style={{ fontSize: 11, width: 'fit-content' }}>
              Choose Audio File…
              <input
                type="file"
                accept="audio/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file && audioRef.current) {
                    void audioRef.current.loadAudioFile(file);
                  }
                }}
              />
            </label>
          )}
        </div>

        {/* Section summary */}
        <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginTop: 4 }}>
          <div>{model.sections.length} stage(s) • {synthesizedDoc.components.length} parts</div>
          {model.sections.map((s, i) => (
            <div key={i}>
              S{i + 1}: f0={formatSiValue(s.w0 / (2 * Math.PI), 'Hz')} Q={s.q.toFixed(2)}
            </div>
          ))}
        </div>
      </aside>

      {/* Right 2x2 Plots */}
      <div className="filter-plots-col">
        <section className="plot-card">
          <div className="plot-card-head">
            <span>s-Plane Poles (×) & Zeros (○) — Drag Live</span>
            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
              <button className="btn-ghost" style={{ fontSize: 10.5, padding: '2px 7px', whiteSpace: 'nowrap' }} onClick={handleAddCustomBiquad}>
                + Pole Pair
              </button>
              {family === 'custom' && (
                <button className="btn-ghost" style={{ fontSize: 10, padding: '1px 6px' }} onClick={handleResetCustom}>
                  Reset
                </button>
              )}
            </div>
          </div>
          <SPlaneCanvas
            model={model}
            probeFreqHz={probeFreqHz}
            onProbeFreqChange={setProbeFreqHz}
            onEditPolesZeros={handleEditPolesZeros}
          />
        </section>

        <section className="plot-card">
          <div className="plot-card-head">
            <span>Bode Response — Ideal (Blue) vs MNA {OP_AMP_PRESETS[opAmpIdx].label.split(' ')[0]} / {eSeries} (Green)</span>
          </div>
          <FilterPlotsCanvas
            kind="bode"
            model={model}
            mnaAcResult={mnaAcResult}
            probeFreqHz={probeFreqHz}
            onProbeFreqChange={setProbeFreqHz}
          />
        </section>

        <section className="plot-card">
          <div className="plot-card-head">
            <span>Analytical Group Delay τg(ω)</span>
          </div>
          <FilterPlotsCanvas
            kind="groupDelay"
            model={model}
            probeFreqHz={probeFreqHz}
            onProbeFreqChange={setProbeFreqHz}
          />
        </section>

        <section className="plot-card">
          <div className="plot-card-head">
            <span>Step (Blue) & Impulse (Amber) Response</span>
          </div>
          <FilterPlotsCanvas
            kind="stepImpulse"
            model={model}
            probeFreqHz={probeFreqHz}
          />
        </section>
      </div>
    </div>
  );
}
