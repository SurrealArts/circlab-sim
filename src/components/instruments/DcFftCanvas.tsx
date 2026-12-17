import { useEffect, useMemo, useRef, useState } from 'react';
import { readCanvasTheme } from '../../canvas/colors';
import { computeFft, evaluateWaveformExpr, type FftWindow } from '../../engine/solver/fftMath';
import type { StepMcResult } from '../../engine/solver/stepMcSolver';
import { formatSiValue } from '../../engine/utils/si';
import type { DcWorkerOutput, TranWorkerOutput } from '../../workers/analysisClient';

type SubView = 'dc' | 'mc' | 'fft' | 'math';

interface DcFftCanvasProps {
  dcResult: DcWorkerOutput | null;
  mcResult: StepMcResult | null;
  tranResult: TranWorkerOutput | null;
  onRunDc: () => void;
  onRunMc: () => void;
  onRunTran: () => void;
}

export function DcFftCanvas({ dcResult, mcResult, tranResult, onRunDc, onRunMc, onRunTran }: DcFftCanvasProps) {
  const [view, setView] = useState<SubView>('fft');
  const [fftWin, setFftWin] = useState<FftWindow>('hann');
  const [mathExpr, setMathExpr] = useState('V(OUT)');
  const [, setThemeTick] = useState(0);
  useEffect(() => {
    const obs = new MutationObserver(() => setThemeTick((n) => n + 1));
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) obs.observe(meta, { attributes: true, attributeFilter: ['content'] });
    return () => obs.disconnect();
  }, []);

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const fftResult = useMemo(() => {
    if (!tranResult || tranResult.series.length === 0) return null;
    return computeFft(tranResult.times, tranResult.series[0].values, fftWin);
  }, [tranResult, fftWin]);

  const mathSeries = useMemo(() => {
    if (!tranResult || tranResult.series.length === 0) return null;
    const len = tranResult.times.length;
    const dt = len > 1 ? (tranResult.times[len - 1] - tranResult.times[0]) / (len - 1) : 1e-4;
    return evaluateWaveformExpr(mathExpr, {
      length: len,
      dt,
      getTrace: (token) => {
        const inner = token.replace(/^[VIP]\(|\)$/g, '').trim();
        const found = tranResult.series.find((s) => s.label === inner || `V(${s.label})` === token);
        return found ? found.values : null;
      }
    });
  }, [tranResult, mathExpr]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const theme = readCanvasTheme();
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme.isDark ? '#070b12' : '#f8fafd';
    ctx.fillRect(0, 0, w, h);

    const pad = 42;
    const pw = Math.max(20, w - pad - 14);
    const ph = Math.max(20, h - 34);

    ctx.strokeStyle = theme.gridLine;
    ctx.beginPath();
    for (let i = 0; i <= 4; i++) {
      const y = 12 + (i / 4) * ph;
      ctx.moveTo(pad, y);
      ctx.lineTo(w - 14, y);
    }
    ctx.stroke();

    if (view === 'dc' && dcResult && dcResult.series.length > 0) {
      let minY = Infinity;
      let maxY = -Infinity;
      for (const s of dcResult.series) {
        for (const v of s.values) {
          if (v < minY) minY = v;
          if (v > maxY) maxY = v;
        }
      }
      if (maxY <= minY) maxY = minY + 1;
      dcResult.series.slice(0, 4).forEach((s, idx) => {
        ctx.strokeStyle = theme.chColors[idx];
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < s.values.length; i++) {
          const x = pad + (i / Math.max(1, s.values.length - 1)) * pw;
          const y = 12 + ((maxY - s.values[i]) / (maxY - minY)) * ph;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      });
      ctx.fillStyle = theme.textSecondary;
      ctx.font = '500 10px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(formatSiValue(maxY, 'V', 2), pad - 4, 20);
      ctx.fillText(formatSiValue(minY, 'V', 2), pad - 4, 12 + ph);
      ctx.textAlign = 'center';
      ctx.fillText(dcResult.xLabel, pad + pw * 0.5, h - 6);
    } else if (view === 'mc' && mcResult) {
      const bins = 12;
      const counts = new Int32Array(bins);
      const span = Math.max(1e-9, mcResult.max - mcResult.min);
      for (const v of mcResult.scalarSamples) {
        const b = Math.min(bins - 1, Math.floor(((v - mcResult.min) / span) * bins));
        counts[b]++;
      }
      const maxC = Math.max(1, ...Array.from(counts));
      const bw = pw / bins;
      ctx.fillStyle = theme.accent;
      for (let b = 0; b < bins; b++) {
        const bh = (counts[b] / maxC) * ph;
        ctx.fillRect(pad + b * bw + 2, 12 + ph - bh, Math.max(4, bw - 4), bh);
      }
      ctx.fillStyle = theme.textSecondary;
      ctx.font = '500 10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${mcResult.min.toFixed(3)} V`, pad + 20, h - 6);
      ctx.fillText(`${mcResult.max.toFixed(3)} V`, w - 34, h - 6);
    } else if (view === 'fft' && fftResult) {
      ctx.strokeStyle = theme.chColors[0];
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let k = 0; k < fftResult.magDb.length; k++) {
        const x = pad + (k / Math.max(1, fftResult.magDb.length - 1)) * pw;
        const db = Math.max(-100, Math.min(20, fftResult.magDb[k]));
        const y = 12 + ((20 - db) / 120) * ph;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.fillStyle = theme.textSecondary;
      ctx.font = '500 10px monospace';
      ctx.textAlign = 'right';
      ctx.fillText('+20 dB', pad - 4, 20);
      ctx.fillText('-100 dB', pad - 4, 12 + ph);
      ctx.textAlign = 'center';
      const maxF = fftResult.freqs[fftResult.freqs.length - 1] ?? 1000;
      ctx.fillText('0 Hz', pad + 14, h - 6);
      ctx.fillText(formatSiValue(maxF, 'Hz', 2), w - 34, h - 6);
    } else if (view === 'math' && mathSeries && mathSeries.length > 0) {
      let minY = Infinity;
      let maxY = -Infinity;
      for (const v of mathSeries) {
        if (v < minY) minY = v;
        if (v > maxY) maxY = v;
      }
      if (maxY <= minY) maxY = minY + 1;
      ctx.strokeStyle = theme.chColors[2];
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < mathSeries.length; i++) {
        const x = pad + (i / Math.max(1, mathSeries.length - 1)) * pw;
        const y = 12 + ((maxY - mathSeries[i]) / (maxY - minY)) * ph;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.fillStyle = theme.textSecondary;
      ctx.font = '500 10px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(maxY.toFixed(2), pad - 4, 20);
      ctx.fillText(minY.toFixed(2), pad - 4, 12 + ph);
    } else {
      ctx.fillStyle = theme.textMuted;
      ctx.font = '500 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Run .tran, .dc, or Monte Carlo to populate plots', w / 2, h / 2);
    }
  }, [view, dcResult, mcResult, fftResult, mathSeries]);

  return (
    <div className="dock-body">
      <div className="dock-canvas-wrap">
        <canvas ref={canvasRef} className="canvas-layer" />
      </div>

      <div className="dock-controls">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
          <button type="button" className="btn" style={{ minBlockSize: 24, fontSize: 11 }} aria-pressed={view === 'fft'} onClick={() => { setView('fft'); if (!tranResult) onRunTran(); }}>
            FFT
          </button>
          <button type="button" className="btn" style={{ minBlockSize: 24, fontSize: 11 }} aria-pressed={view === 'dc'} onClick={() => { setView('dc'); onRunDc(); }}>
            .dc Sweep
          </button>
          <button type="button" className="btn" style={{ minBlockSize: 24, fontSize: 11 }} aria-pressed={view === 'mc'} onClick={() => { setView('mc'); onRunMc(); }}>
            Monte Carlo
          </button>
          <button type="button" className="btn" style={{ minBlockSize: 24, fontSize: 11 }} aria-pressed={view === 'math'} onClick={() => { setView('math'); if (!tranResult) onRunTran(); }}>
            Wave Math
          </button>
        </div>

        {view === 'fft' && (
          <>
            <select className="text-input" value={fftWin} onChange={(e) => setFftWin(e.target.value as FftWindow)}>
              <option value="hann">Hann Window</option>
              <option value="blackman-harris">Blackman-Harris</option>
              <option value="flat-top">Flat-Top</option>
              <option value="rectangular">Rectangular</option>
            </select>
            {fftResult && (
              <div className="mono" style={{ fontSize: 11 }}>
                <div>f₁: {formatSiValue(fftResult.fundamentalHz, 'Hz', 3)}</div>
                <div>THD: {fftResult.thdPercent.toFixed(2)}% · SNR: {fftResult.snrDb.toFixed(1)} dB</div>
              </div>
            )}
          </>
        )}

        {view === 'math' && (
          <div className="field-group">
            <label className="field-label">Expression (V(a,b), db(), d(), rms())</label>
            <input type="text" className="text-input" value={mathExpr} onChange={(e) => setMathExpr(e.target.value)} />
          </div>
        )}

        {view === 'mc' && mcResult && (
          <div className="mono" style={{ fontSize: 11 }}>
            <div>Mean: {formatSiValue(mcResult.mean, 'V', 4)}</div>
            <div>σ: {formatSiValue(mcResult.stdDev, 'V', 3)}</div>
            <div>Range: {mcResult.min.toFixed(3)}..{mcResult.max.toFixed(3)}</div>
          </div>
        )}
      </div>
    </div>
  );
}
