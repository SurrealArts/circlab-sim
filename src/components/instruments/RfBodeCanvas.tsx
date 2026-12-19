import { useEffect, useRef, useState } from 'react';
import { readCanvasTheme } from '../../canvas/colors';
import type { AcResult } from '../../engine/solver/acRfSolver';
import type { NoiseResult } from '../../engine/solver/noiseSolver';
import { formatSiValue } from '../../engine/utils/si';

type RfView = 'bode' | 'smith' | 'sparam' | 'nyquist' | 'nichols' | 'noise';

interface RfBodeCanvasProps {
  acResult: AcResult | null;
  noiseResult: NoiseResult | null;
  onRunAc: () => void;
  onRunNoise: () => void;
}

export function RfBodeCanvas({ acResult, noiseResult, onRunAc, onRunNoise }: RfBodeCanvasProps) {
  const [view, setView] = useState<RfView>('bode');
  const [hoverIdx, setHoverIdx] = useState<number>(0);
  const [showAdmittance, setShowAdmittance] = useState(true);
  const [sParamMask, setSParamMask] = useState({ s11: true, s21: true, s12: false, s22: false });
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [stageCountRender, setStageCountRender] = useState(0);
  const [resizeTick, setResizeTick] = useState(0);
  useEffect(() => {
    const obs = new MutationObserver(() => setStageCountRender((n) => n + 1));
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) obs.observe(meta, { attributes: true, attributeFilter: ['content'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => setResizeTick((n) => n + 1));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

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

    if (view === 'noise') {
      if (!noiseResult || noiseResult.freqs.length === 0) {
        drawEmpty(ctx, w, h, theme, 'Click "Run Noise" to compute output PSD & contributor breakdown');
        return;
      }
      drawNoisePlot(ctx, w, h, noiseResult, hoverIdx, theme);
      return;
    }

    if (!acResult || acResult.freqs.length === 0) {
      drawEmpty(ctx, w, h, theme, 'Click "Run .ac / RF" to sweep Bode, Smith Chart & S-Parameters');
      return;
    }

    if (view === 'smith') {
      drawSmithChart(ctx, w, h, acResult, hoverIdx, showAdmittance, theme);
    } else if (view === 'sparam') {
      drawSParamPlot(ctx, w, h, acResult, sParamMask, hoverIdx, theme);
    } else if (view === 'nyquist') {
      drawNyquist(ctx, w, h, acResult, theme);
    } else if (view === 'nichols') {
      drawNichols(ctx, w, h, acResult, theme);
    } else {
      drawBode(ctx, w, h, acResult, hoverIdx, theme);
    }
  }, [view, acResult, noiseResult, hoverIdx, showAdmittance, sParamMask, stageCountRender, resizeTick]);

  const handleMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const len = view === 'noise' ? (noiseResult?.freqs.length ?? 0) : (acResult?.freqs.length ?? 0);
    if (len < 2) return;
    const rect = canvas.getBoundingClientRect();
    const padR = view === 'bode' ? 42 : 14;
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left - 44) / Math.max(1, rect.width - 44 - padR)));
    setHoverIdx(Math.round(frac * (len - 1)));
  };

  const idx = acResult ? Math.min(hoverIdx, Math.max(0, acResult.freqs.length - 1)) : 0;
  const fCur = acResult?.freqs[idx] ?? 0;
  const zRe = acResult?.rf1Port?.zRe[idx] ?? 0;
  const zIm = acResult?.rf1Port?.zIm[idx] ?? 0;
  const vswr = acResult?.rf1Port?.vswr[idx] ?? 1;
  const rl = acResult?.rf1Port?.returnLossDb[idx] ?? 0;

  return (
    <div className="dock-body">
      <div className="dock-canvas-wrap">
        <canvas ref={canvasRef} className="canvas-layer" onMouseMove={handleMove} />
      </div>

      <div className="dock-controls">
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="btn btn-primary" style={{ flex: 1, minBlockSize: 26 }} onClick={onRunAc}>
            Run .ac / RF
          </button>
          <button type="button" className="btn" style={{ flex: 1, minBlockSize: 26 }} onClick={() => { setView('noise'); onRunNoise(); }}>
            Run .noise
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
          {(['bode', 'smith', 'sparam', 'nyquist', 'nichols', 'noise'] as RfView[]).map((v) => (
            <button
              key={v}
              type="button"
              className="btn"
              style={{ minBlockSize: 24, fontSize: 11 }}
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              {v === 'sparam' ? 'S-Param' : v === 'smith' ? 'Smith' : v.toUpperCase()}
            </button>
          ))}
        </div>

        {view === 'smith' && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
            <input type="checkbox" checked={showAdmittance} onChange={(e) => setShowAdmittance(e.target.checked)} />
            Show Admittance (Y) Circles
          </label>
        )}

        {view === 'sparam' && (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {(['s11', 's21', 's12', 's22'] as const).map((k) => (
              <button
                key={k}
                type="button"
                className="btn"
                style={{ minBlockSize: 22, padding: '0 6px', fontSize: 10.5 }}
                aria-pressed={sParamMask[k]}
                onClick={() => setSParamMask((m) => ({ ...m, [k]: !m[k] }))}
              >
                {k.toUpperCase()}
              </button>
            ))}
          </div>
        )}

        {acResult && view !== 'noise' && (
          <div className="mono" style={{ fontSize: 11, display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div>f: <strong>{formatSiValue(fCur, 'Hz', 4)}</strong></div>
            {view === 'sparam' && acResult.rf2Port ? (
              <>
                {sParamMask.s11 && <div>S11: {(20 * Math.log10(Math.max(1e-6, Math.hypot(acResult.rf2Port.s11Re[idx], acResult.rf2Port.s11Im[idx])))).toFixed(2)} dB</div>}
                {sParamMask.s21 && <div>S21: {(20 * Math.log10(Math.max(1e-6, Math.hypot(acResult.rf2Port.s21Re[idx], acResult.rf2Port.s21Im[idx])))).toFixed(2)} dB</div>}
                {sParamMask.s12 && <div>S12: {(20 * Math.log10(Math.max(1e-6, Math.hypot(acResult.rf2Port.s12Re[idx], acResult.rf2Port.s12Im[idx])))).toFixed(2)} dB</div>}
                {sParamMask.s22 && <div>S22: {(20 * Math.log10(Math.max(1e-6, Math.hypot(acResult.rf2Port.s22Re[idx], acResult.rf2Port.s22Im[idx])))).toFixed(2)} dB</div>}
              </>
            ) : view === 'sparam' && acResult.rf1Port ? (
              <div>S11: {(-rl).toFixed(2)} dB · RL: {rl.toFixed(1)} dB</div>
            ) : (
              <div>|H|: {(acResult.magDb[idx] ?? 0).toFixed(2)} dB · ∠ {(acResult.phaseDeg[idx] ?? 0).toFixed(1)}°</div>
            )}
            {acResult.metrics.f3dBHz && <div>-3dB BW: {formatSiValue(acResult.metrics.f3dBHz, 'Hz', 3)}</div>}
            {acResult.metrics.phaseMarginDeg !== null && <div>PM: {acResult.metrics.phaseMarginDeg.toFixed(1)}°</div>}
            {acResult.rf1Port && (
              <>
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 4, marginTop: 2 }}>
                  Z = {zRe.toFixed(1)} {zIm >= 0 ? '+' : '−'} j{Math.abs(zIm).toFixed(1)} Ω
                </div>
                <div>VSWR: {vswr.toFixed(2)} · RL: {rl.toFixed(1)} dB</div>
              </>
            )}
          </div>
        )}

        {view === 'noise' && noiseResult && (
          <div className="mono" style={{ fontSize: 11 }}>
            <div>RMS Noise: {formatSiValue(noiseResult.integratedRmsV, 'V', 3)}</div>
            <div style={{ marginTop: 4, fontWeight: 700 }}>Top Contributors:</div>
            {noiseResult.contributors.slice(0, 5).map((c) => (
              <div key={c.label} style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{c.label}</span>
                <span>{c.percent.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function drawEmpty(ctx: CanvasRenderingContext2D, w: number, h: number, theme: ReturnType<typeof readCanvasTheme>, msg: string) {
  ctx.fillStyle = theme.textMuted;
  ctx.font = '500 12.5px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(msg, w / 2, h / 2);
}

function drawBode(ctx: CanvasRenderingContext2D, w: number, h: number, ac: AcResult, hoverIdx: number, theme: ReturnType<typeof readCanvasTheme>) {
  const padL = 46;
  const padR = 42;
  const padT = 14;
  const padB = 22;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const fMin = Math.log10(ac.freqs[0]);
  const fSpan = Math.max(0.1, Math.log10(ac.freqs[ac.freqs.length - 1]) - fMin);

  let minDb = Infinity;
  let maxDb = -Infinity;
  for (const d of ac.magDb) {
    if (d < minDb) minDb = d;
    if (d > maxDb) maxDb = d;
  }
  minDb = Math.floor(Math.max(-100, minDb - 5) / 10) * 10;
  maxDb = Math.ceil(Math.min(60, maxDb + 5) / 10) * 10;
  if (maxDb <= minDb) maxDb = minDb + 20;

  // Grid
  ctx.strokeStyle = theme.gridLine;
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const y = padT + (i / 4) * ph;
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
  }
  ctx.stroke();

  // Magnitude (dB)
  ctx.strokeStyle = theme.chColors[1];
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < ac.freqs.length; i++) {
    const x = padL + ((Math.log10(ac.freqs[i]) - fMin) / fSpan) * pw;
    const y = padT + ((maxDb - ac.magDb[i]) / (maxDb - minDb)) * ph;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Phase (°) overlaid subtly
  ctx.strokeStyle = theme.chColors[0];
  ctx.lineWidth = 1.4;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  for (let i = 0; i < ac.freqs.length; i++) {
    const x = padL + ((Math.log10(ac.freqs[i]) - fMin) / fSpan) * pw;
    const y = padT + ((180 - Math.max(-270, Math.min(180, ac.phaseDeg[i]))) / 450) * ph;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Cursor
  const ci = Math.min(hoverIdx, ac.freqs.length - 1);
  const cx = padL + ((Math.log10(ac.freqs[ci]) - fMin) / fSpan) * pw;
  ctx.strokeStyle = theme.accent;
  ctx.beginPath();
  ctx.moveTo(cx, padT);
  ctx.lineTo(cx, h - padB);
  ctx.stroke();

  // Left magnitude labels
  ctx.fillStyle = theme.textSecondary;
  ctx.font = '500 10px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${maxDb} dB`, padL - 4, padT + 8);
  ctx.fillText(`${minDb} dB`, padL - 4, h - padB);

  // Right phase ticks
  ctx.textAlign = 'left';
  ctx.fillStyle = theme.chColors[0];
  for (const deg of [180, 0, -180]) {
    const y = padT + ((180 - deg) / 450) * ph;
    ctx.fillText(`${deg > 0 ? '+' : ''}${deg}°`, w - padR + 4, y + 3);
  }

  // Legend
  ctx.font = '600 10px monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = theme.chColors[1];
  ctx.fillText('— |H| (dB)', w - padR - 74, padT + 10);
  ctx.fillStyle = theme.chColors[0];
  ctx.fillText('--- Phase (°)', w - padR - 4, padT + 10);

  // X frequency labels
  ctx.fillStyle = theme.textSecondary;
  ctx.font = '500 10px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(formatSiValue(ac.freqs[0], 'Hz', 2), padL, h - 6);
  ctx.fillText(formatSiValue(ac.freqs[ac.freqs.length - 1], 'Hz', 2), w - padR - 18, h - 6);
}

function drawSmithChart(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  ac: AcResult,
  hoverIdx: number,
  showY: boolean,
  theme: ReturnType<typeof readCanvasTheme>
) {
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.max(40, Math.min(w, h) * 0.43);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();

  // Constant-Resistance circles: center (r/(1+r), 0), radius 1/(1+r)
  ctx.strokeStyle = theme.borderStrong;
  ctx.lineWidth = 1;
  for (const r of [0, 0.2, 0.5, 1, 2, 5]) {
    const cr = R / (1 + r);
    const x0 = cx + (r / (1 + r)) * R;
    ctx.beginPath();
    ctx.arc(x0, cy, cr, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Constant-Reactance arcs: center (1, 1/x), radius 1/|x|
  for (const xVal of [0.2, 0.5, 1, 2, 5, -0.2, -0.5, -1, -2, -5]) {
    const xr = R / Math.abs(xVal);
    ctx.beginPath();
    ctx.arc(cx + R, cy - (1 / xVal) * R, xr, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Optional Admittance mirror grid
  if (showY) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
    for (const g of [0.5, 1, 2]) {
      const cr = R / (1 + g);
      const x0 = cx - (g / (1 + g)) * R;
      ctx.beginPath();
      ctx.arc(x0, cy, cr, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Horizontal real axis
  ctx.strokeStyle = theme.borderStrong;
  ctx.beginPath();
  ctx.moveTo(cx - R, cy);
  ctx.lineTo(cx + R, cy);
  ctx.stroke();

  // Plot Gamma trajectory
  const gRe = ac.rf1Port?.gammaRe ?? ac.rf2Port?.s11Re;
  const gIm = ac.rf1Port?.gammaIm ?? ac.rf2Port?.s11Im;
  if (gRe && gIm) {
    ctx.strokeStyle = theme.chColors[0];
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < gRe.length; i++) {
      const px = cx + gRe[i] * R;
      const py = cy - gIm[i] * R;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    const ci = Math.min(hoverIdx, gRe.length - 1);
    const mx = cx + gRe[ci] * R;
    const my = cy - gIm[ci] * R;
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Constant VSWR circle through active cursor
    const gMag = Math.hypot(gRe[ci], gIm[ci]);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.45)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(cx, cy, gMag * R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();

  // Outer circle border
  ctx.strokeStyle = theme.textSecondary;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
}

function drawSParamPlot(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  ac: AcResult,
  mask: { s11: boolean; s21: boolean; s12: boolean; s22: boolean },
  hoverIdx: number,
  theme: ReturnType<typeof readCanvasTheme>
) {
  const padL = 44;
  const padR = 14;
  const padT = 14;
  const padB = 22;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const fMin = Math.log10(ac.freqs[0]);
  const fSpan = Math.max(0.1, Math.log10(ac.freqs[ac.freqs.length - 1]) - fMin);

  ctx.strokeStyle = theme.gridLine;
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const y = padT + (i / 4) * ph;
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
  }
  ctx.stroke();

  const legendItems: Array<[string, string]> = [];
  if (ac.rf2Port) {
    const s = ac.rf2Port;
    const series: Array<[boolean, string, Float64Array, Float64Array, string]> = [
      [mask.s11, 'S11', s.s11Re, s.s11Im, theme.chColors[0]],
      [mask.s21, 'S21', s.s21Re, s.s21Im, theme.chColors[1]],
      [mask.s12, 'S12', s.s12Re, s.s12Im, theme.chColors[2]],
      [mask.s22, 'S22', s.s22Re, s.s22Im, theme.chColors[3]]
    ];
    for (const [on, lbl, rr, ii, col] of series) {
      if (!on) continue;
      legendItems.push([lbl, col]);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < ac.freqs.length; k++) {
        const db = 20 * Math.log10(Math.max(1e-6, Math.hypot(rr[k], ii[k])));
        const x = padL + ((Math.log10(ac.freqs[k]) - fMin) / fSpan) * pw;
        const y = padT + ((5 - Math.max(-60, Math.min(5, db))) / 65) * ph;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (ac.rf1Port) {
    const p = ac.rf1Port;
    legendItems.push(['S11', theme.chColors[0]]);
    ctx.strokeStyle = theme.chColors[0];
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < ac.freqs.length; k++) {
      const db = -p.returnLossDb[k];
      const x = padL + ((Math.log10(ac.freqs[k]) - fMin) / fSpan) * pw;
      const y = padT + ((5 - Math.max(-60, Math.min(5, db))) / 65) * ph;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else {
    drawEmpty(ctx, w, h, theme, 'Add 1 or 2 RF Port components to measure S-Parameters');
    return;
  }

  // Cursor
  const ci = Math.min(hoverIdx, ac.freqs.length - 1);
  const cx = padL + ((Math.log10(ac.freqs[ci]) - fMin) / fSpan) * pw;
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, padT);
  ctx.lineTo(cx, h - padB);
  ctx.stroke();

  // Legend
  ctx.font = '600 10px monospace';
  ctx.textAlign = 'left';
  legendItems.forEach(([lbl, col], i) => {
    ctx.fillStyle = col;
    ctx.fillText(`— ${lbl}`, padL + 8 + i * 48, padT + 10);
  });

  ctx.fillStyle = theme.textSecondary;
  ctx.font = '500 10px monospace';
  ctx.textAlign = 'right';
  ctx.fillText('+5 dB', padL - 4, padT + 8);
  ctx.fillText('-60 dB', padL - 4, h - padB);
  ctx.textAlign = 'center';
  ctx.fillText(formatSiValue(ac.freqs[0], 'Hz', 2), padL, h - 6);
  ctx.fillText(formatSiValue(ac.freqs[ac.freqs.length - 1], 'Hz', 2), w - padR - 18, h - 6);
}

function drawNyquist(ctx: CanvasRenderingContext2D, w: number, h: number, ac: AcResult, theme: ReturnType<typeof readCanvasTheme>) {
  let minRe = -1.2;
  let maxRe = 1.2;
  let minIm = -1.0;
  let maxIm = 1.0;
  for (let i = 0; i < ac.re.length; i++) {
    minRe = Math.min(minRe, ac.re[i]);
    maxRe = Math.max(maxRe, ac.re[i]);
    minIm = Math.min(minIm, ac.im[i]);
    maxIm = Math.max(maxIm, ac.im[i]);
  }
  const pad = 26;
  const pw = Math.max(40, w - pad * 2);
  const ph = Math.max(40, h - pad * 2);
  const spanRe = Math.max(1e-3, maxRe - minRe) * 1.15;
  const spanIm = Math.max(1e-3, maxIm - minIm) * 1.15;
  const scale = Math.min(pw / spanRe, ph / spanIm);
  const cx = pad + pw * 0.5 - ((minRe + maxRe) * 0.5) * scale;
  const cy = pad + ph * 0.5 + ((minIm + maxIm) * 0.5) * scale;

  ctx.strokeStyle = theme.gridLine;
  ctx.beginPath();
  ctx.moveTo(0, cy);
  ctx.lineTo(w, cy);
  ctx.moveTo(cx, 0);
  ctx.lineTo(cx, h);
  ctx.stroke();

  ctx.fillStyle = theme.danger;
  ctx.beginPath();
  ctx.arc(cx - scale, cy, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = theme.chColors[1];
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < ac.re.length; i++) {
    const x = cx + ac.re[i] * scale;
    const y = cy - ac.im[i] * scale;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawNichols(ctx: CanvasRenderingContext2D, w: number, h: number, ac: AcResult, theme: ReturnType<typeof readCanvasTheme>) {
  ctx.strokeStyle = theme.chColors[2];
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < ac.freqs.length; i++) {
    const x = ((ac.phaseDeg[i] + 270) / 360) * w;
    const y = ((40 - Math.max(-60, Math.min(40, ac.magDb[i]))) / 100) * h;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawNoisePlot(ctx: CanvasRenderingContext2D, w: number, h: number, nr: NoiseResult, _hoverIdx: number, theme: ReturnType<typeof readCanvasTheme>) {
  const padL = 62;
  const padR = 14;
  const padT = 14;
  const padB = 20;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const fMin = Math.log10(nr.freqs[0]);
  const fSpan = Math.max(0.1, Math.log10(nr.freqs[nr.freqs.length - 1]) - fMin);

  let maxV = 1e-12;
  for (const v of nr.vOnoise) if (v > maxV) maxV = v;
  ctx.strokeStyle = theme.chColors[3];
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < nr.freqs.length; i++) {
    const x = padL + ((Math.log10(nr.freqs[i]) - fMin) / fSpan) * pw;
    const y = padT + (1 - nr.vOnoise[i] / (maxV * 1.15)) * ph;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.fillStyle = theme.textSecondary;
  ctx.font = '500 10px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(formatSiValue(maxV, 'V/√Hz', 2), padL - 4, padT + 10);
}
