import { useEffect, useRef, useState } from 'react';
import { readCanvasTheme } from '../../canvas/colors';
import { formatSiValue } from '../../engine/utils/si';
import type { SimStore } from '../../store/simStore';

interface ScopeCanvasProps {
  store: SimStore;
  externalTran?: { times: Float64Array; series: Array<{ label: string; values: Float64Array }> } | null;
}

export function ScopeCanvas({ store, externalTran }: ScopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [vPerDiv, setVPerDiv] = useState(2.0);
  const [winSamples, setWinSamples] = useState(512);
  const [triggerCh, setTriggerCh] = useState(0);
  const [triggerLevel, setTriggerLevel] = useState(1.0);
  const [triggerEdge, setTriggerEdge] = useState<'rising' | 'falling' | 'free'>('rising');
  const [acCoupled, setAcCoupled] = useState(false);
  const [xyMode, setXyMode] = useState(false);
  const [cursor1, setCursor1] = useState(0.25);
  const [cursor2, setCursor2] = useState(0.75);
  const [, setThemeTick] = useState(0);
  const [stats, setStats] = useState<{ vpp: number; vrms: number; dt: number; dv: number }>({
    vpp: 0,
    vrms: 0,
    dt: 0,
    dv: 0
  });

  useEffect(() => {
    const obs = new MutationObserver(() => setThemeTick((n) => n + 1));
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) obs.observe(meta, { attributes: true, attributeFilter: ['content'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    let lastStats = 0;

    const draw = (now: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const theme = readCanvasTheme();
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (w > 0 && h > 0 && ctx) {
          if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = theme.isDark ? '#070b12' : '#f1f5f9';
          ctx.fillRect(0, 0, w, h);

          // Graticule (10x8 divisions)
          ctx.strokeStyle = theme.gridLine;
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let i = 1; i < 10; i++) {
            const x = (i / 10) * w;
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
          }
          for (let j = 1; j < 8; j++) {
            const y = (j / 8) * h;
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
          }
          ctx.stroke();

          // Center axes
          ctx.strokeStyle = theme.borderStrong;
          ctx.beginPath();
          ctx.moveTo(0, h / 2);
          ctx.lineTo(w, h / 2);
          ctx.moveTo(w / 2, 0);
          ctx.lineTo(w / 2, h);
          ctx.stroke();

          const scaleY = h / (8 * vPerDiv);

          if (externalTran && externalTran.series.length > 0 && !xyMode) {
            const tArr = externalTran.times;
            const tMin = tArr[0] ?? 0;
            const tSpan = Math.max(1e-12, (tArr[tArr.length - 1] ?? 1) - tMin);
            externalTran.series.slice(0, 4).forEach((ser, ch) => {
              ctx.strokeStyle = theme.chColors[ch];
              ctx.lineWidth = 1.8;
              ctx.beginPath();
              for (let i = 0; i < ser.values.length; i++) {
                const x = ((tArr[i] - tMin) / tSpan) * w;
                const y = h / 2 - ser.values[i] * scaleY;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            });
          } else if (xyMode) {
            const N = store.scopeSize;
            const ptr = store.scopeWritePtr;
            ctx.strokeStyle = theme.chColors[0];
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            for (let i = 0; i < 512; i++) {
              const idx = (ptr - 512 + i + N) % N;
              const vx = store.scopeChannels[0][idx];
              const vy = store.scopeChannels[1][idx];
              const px = w / 2 + vx * scaleY;
              const py = h / 2 - vy * scaleY;
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.stroke();
          } else {
            // Live triggered ring buffer
            const N = store.scopeSize;
            const ptr = store.scopeWritePtr;
            const win = Math.min(N - 4, Math.max(32, winSamples));
            let trigIdx = (ptr - win + N) % N;
            let subShift = 0;

            if (triggerEdge !== 'free') {
              const buf = store.scopeChannels[triggerCh];
              for (let offset = win + 2; offset < N - 2; offset++) {
                const i1 = (ptr - offset + N) % N;
                const i0 = (i1 - 1 + N) % N;
                const a = buf[i0];
                const b = buf[i1];
                const hit =
                  triggerEdge === 'rising'
                    ? a < triggerLevel && b >= triggerLevel
                    : a > triggerLevel && b <= triggerLevel;
                if (hit) {
                  trigIdx = i0;
                  const denom = Math.abs(b - a);
                  subShift = denom > 1e-9 ? Math.abs(triggerLevel - a) / denom : 0;
                  break;
                }
              }
            }

            // Trigger level dashed line
            if (triggerEdge !== 'free') {
              const ty = h / 2 - triggerLevel * scaleY;
              ctx.save();
              ctx.strokeStyle = theme.chColors[triggerCh];
              ctx.setLineDash([4, 4]);
              ctx.beginPath();
              ctx.moveTo(0, ty);
              ctx.lineTo(w, ty);
              ctx.stroke();
              ctx.restore();
            }

            for (let ch = 0; ch < 4; ch++) {
              if (!store.scopeChannelActive[ch] && ch > 0) continue;
              const buf = store.scopeChannels[ch];
              let mean = 0;
              if (acCoupled) {
                for (let k = 0; k < win; k++) mean += buf[(trigIdx + k) % N];
                mean /= win;
              }
              ctx.strokeStyle = theme.chColors[ch];
              ctx.lineWidth = 1.8;
              ctx.beginPath();
              for (let k = 0; k < win; k++) {
                const idx = (trigIdx + k) % N;
                const x = ((k - subShift) / (win - 1)) * w;
                const y = h / 2 - (buf[idx] - mean) * scaleY;
                if (k === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }

            // Dual cursors C1 & C2
            ctx.save();
            ctx.strokeStyle = theme.accent;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(cursor1 * w, 0);
            ctx.lineTo(cursor1 * w, h);
            ctx.moveTo(cursor2 * w, 0);
            ctx.lineTo(cursor2 * w, h);
            ctx.stroke();
            ctx.restore();

            if (now - lastStats > 100) {
              lastStats = now;
              const buf = store.scopeChannels[triggerCh];
              let minV = Infinity;
              let maxV = -Infinity;
              let sumSq = 0;
              for (let k = 0; k < win; k++) {
                const v = buf[(trigIdx + k) % N];
                if (v < minV) minV = v;
                if (v > maxV) maxV = v;
                sumSq += v * v;
              }
              const v1 = buf[(trigIdx + Math.round(cursor1 * (win - 1))) % N];
              const v2 = buf[(trigIdx + Math.round(cursor2 * (win - 1))) % N];
              setStats({
                vpp: maxV - minV,
                vrms: Math.sqrt(sumSq / win),
                dt: Math.abs(cursor2 - cursor1) * win * store.scopeSampleDt,
                dv: v2 - v1
              });
            }
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [store, externalTran, vPerDiv, winSamples, triggerCh, triggerLevel, triggerEdge, acCoupled, xyMode, cursor1, cursor2]);

  const timePerDiv = (winSamples * store.scopeSampleDt) / 10;

  return (
    <div className="dock-body">
      <div className="dock-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="canvas-layer"
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY > 0 ? 1.25 : 0.8;
            setWinSamples((prev) => Math.max(64, Math.min(4096, Math.round(prev * factor))));
          }}
        />
      </div>
      <div className="dock-controls" style={{ gap: 5, padding: '6px 8px' }}>
        <div className="field-group" style={{ marginBottom: 0 }}>
          <div className="field-label">
            <span>Vert Scale</span>
            <span className="mono">{vPerDiv} V/div</span>
          </div>
          <input type="range" min={0.1} max={20} step={0.1} value={vPerDiv} onChange={(e) => setVPerDiv(Number(e.target.value))} />
        </div>

        <div className="field-group" style={{ marginBottom: 0 }}>
          <div className="field-label">
            <span>Horiz Sweep</span>
            <span className="mono">{formatSiValue(timePerDiv, 's', 2)}/div</span>
          </div>
          <input
            type="range"
            min={Math.log2(64)}
            max={Math.log2(4096)}
            step={0.1}
            value={Math.log2(winSamples)}
            onChange={(e) => setWinSamples(Math.round(Math.pow(2, Number(e.target.value))))}
          />
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          <select className="text-input" value={triggerEdge} onChange={(e) => setTriggerEdge(e.target.value as 'rising' | 'falling' | 'free')}>
            <option value="rising">Trig ↑</option>
            <option value="falling">Trig ↓</option>
            <option value="free">Free-Run</option>
          </select>
          <select className="text-input" value={triggerCh} onChange={(e) => setTriggerCh(Number(e.target.value))}>
            {[0, 1, 2, 3].map((i) => <option key={i} value={i}>CH{i + 1}</option>)}
          </select>
        </div>

        <div className="field-group" style={{ marginBottom: 0 }}>
          <div className="field-label">
            <span>Trig Level</span>
            <span className="mono">{triggerLevel.toFixed(1)} V</span>
          </div>
          <input type="range" min={-12} max={12} step={0.2} value={triggerLevel} onChange={(e) => setTriggerLevel(Number(e.target.value))} />
        </div>

        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="btn" style={{ flex: 1, minBlockSize: 22, fontSize: 11 }} aria-pressed={acCoupled} onClick={() => setAcCoupled((v) => !v)}>
            {acCoupled ? 'AC' : 'DC'}
          </button>
          <button type="button" className="btn" style={{ flex: 1, minBlockSize: 22, fontSize: 11 }} aria-pressed={xyMode} onClick={() => setXyMode((v) => !v)}>
            X-Y
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, fontSize: 10.5 }} className="mono">
          <span>Vpp: {formatSiValue(stats.vpp, 'V', 3)}</span>
          <span>Vrms: {formatSiValue(stats.vrms, 'V', 3)}</span>
          <span>Δt: {formatSiValue(stats.dt, 's', 3)}</span>
          <span>ΔV: {formatSiValue(stats.dv, 'V', 3)}</span>
        </div>

        <div style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 10.5 }}>
          <span>C1</span>
          <input type="range" min={0} max={1} step={0.01} value={cursor1} onChange={(e) => setCursor1(Number(e.target.value))} style={{ width: '100%' }} />
          <span>C2</span>
          <input type="range" min={0} max={1} step={0.01} value={cursor2} onChange={(e) => setCursor2(Number(e.target.value))} style={{ width: '100%' }} />
        </div>
      </div>
    </div>
  );
}
