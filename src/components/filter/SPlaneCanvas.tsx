import { useEffect, useRef, useState } from 'react';
import type { Complex } from '../../engine/math/complex';
import type { FilterModel } from '../../engine/filter/transforms';
import { readCanvasTheme } from '../../canvas/colors';
import { useThemeVersion } from '../../hooks/useThemeVersion';

interface SPlaneCanvasProps {
  model: FilterModel;
  probeFreqHz: number | null;
  onProbeFreqChange: (fHz: number | null) => void;
  onEditPolesZeros: (poles: Complex[], zeros: Complex[]) => void;
}

interface HitTarget {
  kind: 'pole' | 'zero';
  index: number;
  cx: number;
  cy: number;
}

export function SPlaneCanvas({
  model,
  probeFreqHz,
  onProbeFreqChange,
  onEditPolesZeros
}: SPlaneCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverInfo, setHoverInfo] = useState<string | null>(null);
  const themeVersion = useThemeVersion();
  const dragRef = useRef<{ kind: 'pole' | 'zero'; index: number; partner: number } | null>(null);
  const targetsRef = useRef<HitTarget[]>([]);

  const wc = 2 * Math.PI * Math.max(1e-2, model.fcHz);

  const findPartner = (arr: Complex[], idx: number): number => {
    const p = arr[idx];
    if (!p || Math.abs(p.im) <= 1e-3 * wc) return -1;
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < arr.length; i++) {
      if (i === idx) continue;
      const d = Math.hypot(arr[i].re - p.re, arr[i].im + p.im);
      if (d < bestDist && d < 0.08 * wc) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 60) return;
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

      // Compute normalized view bounds around [-2.2, 0.7] x [-2.2, 2.2]
      let maxNorm = 2.2;
      for (const p of model.poles) {
        maxNorm = Math.max(maxNorm, Math.abs(p.re) / wc * 1.15, Math.abs(p.im) / wc * 1.15);
      }
      for (const z of model.zeros) {
        maxNorm = Math.max(maxNorm, Math.abs(z.re) / wc * 1.15, Math.abs(z.im) / wc * 1.15);
      }
      maxNorm = Math.min(8, maxNorm);
      const minRe = -maxNorm;
      const maxRe = maxNorm * 0.35;
      const minIm = -maxNorm;
      const maxIm = maxNorm;

      const pad = 24;
      const plotW = w - pad * 2;
      const plotH = h - pad * 2;
      if (plotW < 20 || plotH < 20) return;
      const scale = Math.max(8, Math.min(plotW / (maxRe - minRe), plotH / (maxIm - minIm)));
      const originX = pad + (-minRe) * scale + (plotW - (maxRe - minRe) * scale) * 0.5;
      const originY = h * 0.5;

      const toX = (normRe: number) => originX + normRe * scale;
      const toY = (normIm: number) => originY - normIm * scale;

      // RHP instability shading (sigma > 0)
      if (originX < w - pad * 0.5) {
        ctx.fillStyle = 'rgba(232, 85, 85, 0.11)';
        ctx.fillRect(originX, pad * 0.5, (w - pad * 0.5) - originX, h - pad);
        ctx.fillStyle = 'rgba(232, 85, 85, 0.78)';
        ctx.font = '10px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('RHP (Unstable)', originX + 6, pad * 0.5 + 12);
      }

      // Unit circle |s| = wc
      ctx.save();
      ctx.strokeStyle = pal.gridDot;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(originX, originY, Math.max(1, scale), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Axes & tick marks
      ctx.strokeStyle = pal.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad * 0.5, originY);
      ctx.lineTo(w - pad * 0.5, originY);
      ctx.moveTo(originX, pad * 0.5);
      ctx.lineTo(originX, h - pad * 0.5);
      ctx.stroke();

      ctx.fillStyle = pal.textMuted;
      ctx.font = '10px monospace';
      ctx.textAlign = 'right';
      ctx.fillText('jω/ωc', originX - 6, pad * 0.5 + 11);
      ctx.fillText('σ/ωc', w - pad * 0.5 - 2, originY - 5);
      ctx.textAlign = 'center';
      for (const tick of [-2, -1, 1, 2]) {
        const tx = toX(tick);
        if (tx > pad && tx < w - pad && tick < 0) ctx.fillText(String(tick), tx, originY + 12);
        const ty = toY(tick);
        if (ty > pad && ty < h - pad) ctx.fillText(`${tick > 0 ? '+' : ''}${tick}j`, originX - 16, ty + 3);
      }

      // Interactive jw probe point + full-width ±jw yellow guide lines (Falstad AFilter style)
      if (probeFreqHz !== null && probeFreqHz > 0) {
        const wNorm = (2 * Math.PI * probeFreqHz) / wc;
        const py = toY(wNorm);
        const pyConj = toY(-wNorm);
        if (py >= 0 && py <= h) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 184, 65, 0.55)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(pad * 0.5, py);
          ctx.lineTo(w - pad * 0.5, py);
          ctx.stroke();
          ctx.restore();
          ctx.fillStyle = '#f5b841';
          ctx.beginPath();
          ctx.arc(originX, py, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        if (pyConj >= 0 && pyConj <= h) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 184, 65, 0.32)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(pad * 0.5, pyConj);
          ctx.lineTo(w - pad * 0.5, pyConj);
          ctx.stroke();
          ctx.restore();
          ctx.fillStyle = 'rgba(245, 184, 65, 0.45)';
          ctx.beginPath();
          ctx.arc(originX, pyConj, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const newTargets: HitTarget[] = [];

      // Zeros (blue circles)
      model.zeros.forEach((z, idx) => {
        const cx = toX(z.re / wc);
        const cy = toY(z.im / wc);
        newTargets.push({ kind: 'zero', index: idx, cx, cy });
        ctx.strokeStyle = '#4ea6ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Poles (red/orange crosses)
      model.poles.forEach((p, idx) => {
        const cx = toX(p.re / wc);
        const cy = toY(p.im / wc);
        newTargets.push({ kind: 'pole', index: idx, cx, cy });
        ctx.strokeStyle = p.re > 1e-3 ? '#ff4444' : '#f07167';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx - 5, cy - 5);
        ctx.lineTo(cx + 5, cy + 5);
        ctx.moveTo(cx + 5, cy - 5);
        ctx.lineTo(cx - 5, cy + 5);
        ctx.stroke();
      });

      targetsRef.current = newTargets;
      // Store coordinate mapping onto canvas dataset for pointer events
      canvas.dataset.originX = String(originX);
      canvas.dataset.originY = String(originY);
      canvas.dataset.scale = String(scale);
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [model, probeFreqHz, wc, themeVersion]);

  const toPlaneCoords = (clientX: number, clientY: number): { x: number; y: number; re: number; im: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const ox = Number(canvas.dataset.originX || rect.width * 0.7);
    const oy = Number(canvas.dataset.originY || rect.height * 0.5);
    const scale = Number(canvas.dataset.scale || 60);
    return {
      x,
      y,
      re: ((x - ox) / scale) * wc,
      im: ((oy - y) / scale) * wc
    };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    const c = toPlaneCoords(e.clientX, e.clientY);
    if (!c) return;
    let best: HitTarget | null = null;
    let bestD = 14;
    for (const t of targetsRef.current) {
      const d = Math.hypot(t.cx - c.x, t.cy - c.y);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (best) {
      const arr = best.kind === 'pole' ? model.poles : model.zeros;
      const partner = findPartner(arr, best.index);
      dragRef.current = { kind: best.kind, index: best.index, partner };
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const c = toPlaneCoords(e.clientX, e.clientY);
    if (!c) return;

    if (dragRef.current) {
      const { kind, index, partner } = dragRef.current;
      const snapIm = Math.abs(c.im) < 0.04 * wc ? 0 : c.im;
      const updated = (kind === 'pole' ? model.poles : model.zeros).map((v) => ({ ...v }));
      updated[index] = { re: c.re, im: snapIm };
      if (partner >= 0 && partner < updated.length) {
        updated[partner] = { re: c.re, im: -snapIm };
      }
      const f0 = Math.hypot(c.re, snapIm) / (2 * Math.PI);
      const q = Math.abs(c.re) > 1e-6 ? Math.hypot(c.re, snapIm) / (2 * Math.abs(c.re)) : 999;
      setHoverInfo(`${kind === 'pole' ? 'Pole' : 'Zero'}: f0=${f0.toFixed(1)}Hz Q=${q.toFixed(2)}${c.re > 0 ? ' [UNSTABLE]' : ''}`);
      if (kind === 'pole') onEditPolesZeros(updated, model.zeros);
      else onEditPolesZeros(model.poles, updated);
      return;
    }

    // Hover readout or jw axis probe
    let near: HitTarget | null = null;
    let bestD = 12;
    for (const t of targetsRef.current) {
      const d = Math.hypot(t.cx - c.x, t.cy - c.y);
      if (d < bestD) {
        bestD = d;
        near = t;
      }
    }
    if (near) {
      const pt = (near.kind === 'pole' ? model.poles : model.zeros)[near.index];
      const f0 = Math.hypot(pt.re, pt.im) / (2 * Math.PI);
      const q = Math.abs(pt.re) > 1e-6 ? Math.hypot(pt.re, pt.im) / (2 * Math.abs(pt.re)) : 999;
      setHoverInfo(`${near.kind === 'pole' ? '× Pole' : '○ Zero'} f0=${f0.toFixed(1)} Hz, Q=${q.toFixed(2)}`);
    } else if (Math.abs(c.re) < 0.08 * wc && c.im >= 0) {
      const f = c.im / (2 * Math.PI);
      setHoverInfo(`jω probe: ${f.toFixed(1)} Hz`);
      onProbeFreqChange(f);
    } else {
      setHoverInfo(null);
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative', flex: 1, minHeight: 0, touchAction: 'none' }}>
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block', cursor: dragRef.current ? 'grabbing' : 'crosshair' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          dragRef.current = null;
          setHoverInfo(null);
        }}
      />
      {hoverInfo && (
        <div
          style={{
            position: 'absolute',
            left: 8,
            bottom: 6,
            padding: '2px 6px',
            borderRadius: 4,
            background: 'rgba(15, 19, 26, 0.85)',
            color: '#e5e9f0',
            fontSize: 10.5,
            fontFamily: 'var(--font-mono)',
            pointerEvents: 'none'
          }}
        >
          {hoverInfo}
        </div>
      )}
    </div>
  );
}
