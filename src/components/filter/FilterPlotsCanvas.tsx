import { useEffect, useRef, useState } from 'react';
import type { FilterModel } from '../../engine/filter/transforms';
import {
  evalFilterBode,
  evalFilterGroupDelay,
  evalFilterStepImpulse
} from '../../engine/filter/transforms';
import type { AcResult } from '../../engine/solver/acRfSolver';
import { readCanvasTheme } from '../../canvas/colors';
import { useThemeVersion } from '../../hooks/useThemeVersion';
import { formatSiValue } from '../../engine/utils/si';

export type FilterPlotKind = 'bode' | 'groupDelay' | 'stepImpulse';

interface FilterPlotsCanvasProps {
  kind: FilterPlotKind;
  model: FilterModel;
  mnaAcResult?: AcResult | null;
  probeFreqHz: number | null;
  onProbeFreqChange?: (fHz: number | null) => void;
}

export function FilterPlotsCanvas({
  kind,
  model,
  mnaAcResult,
  probeFreqHz,
  onProbeFreqChange
}: FilterPlotsCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [readout, setReadout] = useState<string | null>(null);
  const themeVersion = useThemeVersion();

  const fMin = Math.max(1, model.fcHz / 50);
  const fMax = Math.max(fMin * 100, model.fcHz * 50);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const pal = readCanvasTheme();
      const w = rect.width;
      const h = rect.height;
      ctx.fillStyle = pal.bgCanvas;
      ctx.fillRect(0, 0, w, h);

      const padL = 46;
      const padR = 14;
      const padT = 14;
      const padB = 22;
      const pw = Math.max(20, w - padL - padR);
      const ph = Math.max(20, h - padT - padB);

      if (kind === 'stepImpulse') {
        const dur = Math.max(1e-5, 4.5 / Math.max(1, model.fcHz));
        const { times, step, impulse } = evalFilterStepImpulse(model, dur, 240);
        let maxImp = 1e-12;
        for (let i = 0; i < impulse.length; i++) maxImp = Math.max(maxImp, Math.abs(impulse[i]));
        let yMin = -0.3;
        let yMax = 1.25;
        for (let i = 0; i < step.length; i++) {
          const impScaled = (impulse[i] / maxImp) * 0.85;
          yMin = Math.min(yMin, step[i], impScaled);
          yMax = Math.max(yMax, step[i], impScaled);
        }
        const yPad = (yMax - yMin) * 0.08;
        yMin -= yPad;
        yMax += yPad;

        ctx.strokeStyle = pal.gridDot;
        ctx.lineWidth = 1;
        for (let g = 0; g <= 4; g++) {
          const y = padT + (ph * g) / 4;
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(w - padR, y);
          ctx.stroke();
        }
        const toX = (t: number) => padL + (t / dur) * pw;
        const toY = (v: number) => padT + ph - ((v - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

        // 1.0 target reference
        const yOne = toY(1.0);
        ctx.save();
        ctx.strokeStyle = pal.gridLine;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(padL, yOne);
        ctx.lineTo(w - padR, yOne);
        ctx.stroke();
        ctx.restore();

        // Impulse (normalized)
        ctx.strokeStyle = '#f5b841';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let i = 0; i < times.length; i++) {
          const px = toX(times[i]);
          const py = toY((impulse[i] / maxImp) * 0.85);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        // Step response
        ctx.strokeStyle = '#4ea6ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < times.length; i++) {
          const px = toX(times[i]);
          const py = toY(step[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        ctx.fillStyle = pal.textMuted;
        ctx.font = '10px monospace';
        ctx.fillText(yMax.toFixed(2), 4, padT + 9);
        ctx.fillText('0.00', 4, toY(0) + 3);
        ctx.fillText(yMin.toFixed(2), 4, h - padB);
        ctx.fillText(`0`, padL, h - 6);
        ctx.fillText(formatSiValue(dur * 0.5, 's'), padL + pw * 0.5 - 14, h - 6);
        ctx.fillText(formatSiValue(dur, 's'), w - padR - 36, h - 6);
        return;
      }

      // Log-frequency grid
      const logMin = Math.log10(fMin);
      const logMax = Math.log10(fMax);
      const freqToX = (f: number) => padL + ((Math.log10(f) - logMin) / (logMax - logMin)) * pw;

      ctx.strokeStyle = pal.gridDot;
      ctx.lineWidth = 1;
      for (let dec = Math.floor(logMin); dec <= Math.ceil(logMax); dec++) {
        const f = Math.pow(10, dec);
        if (f >= fMin && f <= fMax) {
          const x = freqToX(f);
          ctx.beginPath();
          ctx.moveTo(x, padT);
          ctx.lineTo(x, h - padB);
          ctx.stroke();
          ctx.fillStyle = pal.textMuted;
          ctx.font = '9.5px monospace';
          ctx.fillText(formatSiValue(f, 'Hz'), x - 12, h - 6);
        }
      }

      const N = 200;
      const freqs = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        freqs[i] = Math.pow(10, logMin + (i / (N - 1)) * (logMax - logMin));
      }

      if (kind === 'groupDelay') {
        const gd = new Float64Array(N);
        let maxGd = 1e-9;
        for (let i = 0; i < N; i++) {
          gd[i] = Math.max(0, evalFilterGroupDelay(model, freqs[i]));
          if (gd[i] > maxGd) maxGd = gd[i];
        }
        const yMax = maxGd * 1.15;
        for (let g = 0; g <= 4; g++) {
          const y = padT + (ph * g) / 4;
          ctx.strokeStyle = pal.gridDot;
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(w - padR, y);
          ctx.stroke();
        }
        ctx.strokeStyle = '#c880ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < N; i++) {
          const px = freqToX(freqs[i]);
          const py = padT + ph - (gd[i] / yMax) * ph;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        ctx.fillStyle = pal.textMuted;
        ctx.font = '10px monospace';
        ctx.fillText(formatSiValue(yMax, 's'), 2, padT + 9);
        ctx.fillText('0s', 4, h - padB);
      } else {
        // Bode Magnitude + Phase + Actual MNA overlay
        const dbMin = -80;
        const dbMax = 15;
        const dbToY = (db: number) => padT + ((dbMax - Math.max(dbMin, Math.min(dbMax, db))) / (dbMax - dbMin)) * ph;

        for (const db of [0, -20, -40, -60]) {
          const y = dbToY(db);
          ctx.strokeStyle = db === 0 ? pal.gridLine : pal.gridDot;
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(w - padR, y);
          ctx.stroke();
          ctx.fillStyle = pal.textMuted;
          ctx.font = '9.5px monospace';
          ctx.fillText(`${db}dB`, 4, y + 3);
        }

        // Cutoff vertical guide
        if (model.fcHz >= fMin && model.fcHz <= fMax) {
          const fx = freqToX(model.fcHz);
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 184, 65, 0.35)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(fx, padT);
          ctx.lineTo(fx, h - padB);
          ctx.stroke();
          ctx.restore();
        }

        // Ideal Phase (dashed subtle)
        ctx.save();
        ctx.strokeStyle = 'rgba(245, 184, 65, 0.45)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 0; i < N; i++) {
          const { phaseDeg } = evalFilterBode(model, freqs[i]);
          const py = padT + ((180 - phaseDeg) / 360) * ph;
          if (i === 0) ctx.moveTo(freqToX(freqs[i]), py);
          else ctx.lineTo(freqToX(freqs[i]), py);
        }
        ctx.stroke();
        ctx.restore();

        // Ideal Magnitude (solid blue)
        ctx.strokeStyle = '#4ea6ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < N; i++) {
          const { magDb } = evalFilterBode(model, freqs[i]);
          const py = dbToY(magDb);
          if (i === 0) ctx.moveTo(freqToX(freqs[i]), py);
          else ctx.lineTo(freqToX(freqs[i]), py);
        }
        ctx.stroke();

        // MNA Actual Circuit Overlay (green)
        if (mnaAcResult && mnaAcResult.freqs.length > 0 && mnaAcResult.magDb.length > 0) {
          ctx.strokeStyle = '#4fd986';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < mnaAcResult.freqs.length; i++) {
            const f = mnaAcResult.freqs[i];
            if (f < fMin || f > fMax) continue;
            const px = freqToX(f);
            const py = dbToY(mnaAcResult.magDb[i]);
            if (!started) {
              ctx.moveTo(px, py);
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
          }
          ctx.stroke();
        }
      }

      // Synced probe crosshair
      if (probeFreqHz !== null && probeFreqHz >= fMin && probeFreqHz <= fMax) {
        const px = freqToX(probeFreqHz);
        ctx.strokeStyle = '#f5b841';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, padT);
        ctx.lineTo(px, h - padB);
        ctx.stroke();
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [kind, model, mnaAcResult, probeFreqHz, fMin, fMax, themeVersion]);

  const handlePointerMove = (e: React.PointerEvent) => {
    if (kind === 'stepImpulse') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const padL = 46;
    const padR = 14;
    const pw = Math.max(20, rect.width - padL - padR);
    const x = e.clientX - rect.left;
    const t = Math.max(0, Math.min(1, (x - padL) / pw));
    const logMin = Math.log10(fMin);
    const logMax = Math.log10(fMax);
    const f = Math.pow(10, logMin + t * (logMax - logMin));
    onProbeFreqChange?.(f);
    if (kind === 'bode') {
      const b = evalFilterBode(model, f);
      setReadout(`${formatSiValue(f, 'Hz')} | ${b.magDb.toFixed(2)} dB | ${b.phaseDeg.toFixed(1)}°`);
    } else {
      const gd = evalFilterGroupDelay(model, f);
      setReadout(`${formatSiValue(f, 'Hz')} | τg=${formatSiValue(gd, 's')}`);
    }
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative', flex: 1, minHeight: 0 }}>
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block', cursor: kind === 'stepImpulse' ? 'default' : 'crosshair' }}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => {
          setReadout(null);
          onProbeFreqChange?.(null);
        }}
      />
      {readout && (
        <div
          style={{
            position: 'absolute',
            right: 8,
            top: 6,
            padding: '2px 6px',
            borderRadius: 4,
            background: 'rgba(15, 19, 26, 0.85)',
            color: '#e5e9f0',
            fontSize: 10.5,
            fontFamily: 'var(--font-mono)',
            pointerEvents: 'none'
          }}
        >
          {readout}
        </div>
      )}
    </div>
  );
}
