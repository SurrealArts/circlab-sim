import { useEffect, useRef, useState } from 'react';
import { readCanvasTheme } from '../../canvas/colors';
import type { CircuitDocument } from '../../engine/model/types';
import { formatSiValue } from '../../engine/utils/si';
import type { SimStore } from '../../store/simStore';

interface DmmLogicPanelProps {
  doc: CircuitDocument;
  store: SimStore;
  selectedCompId: string | null;
}

export function DmmLogicPanel({ doc, store, selectedCompId }: DmmLogicPanelProps) {
  const [subTab, setSubTab] = useState<'dmm' | 'logic'>('dmm');
  const [trigEdge, setTrigEdge] = useState<'free' | 'rising' | 'falling'>('free');
  const [trigCh, setTrigCh] = useState<number>(0);
  const [logicWin, setLogicWin] = useState<number>(256);
  const [nodeA, setNodeA] = useState<string>(store.nodeNames[1] ?? 'GND');
  const [nodeB, setNodeB] = useState<string>('GND');
  const [dmmCompId, setDmmCompId] = useState<string>(selectedCompId ?? '');
  const [dmmVal, setDmmVal] = useState({ vDiff: 0, compI: 0, compP: 0 });
  const logicCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (selectedCompId) setDmmCompId(selectedCompId);
  }, [selectedCompId]);

  const activeCompId = dmmCompId || selectedCompId || doc.components.find((c) => c.type !== 'ground')?.id || '';

  useEffect(() => {
    const id = setInterval(() => {
      const ia = store.nodeNames.indexOf(nodeA);
      const ib = store.nodeNames.indexOf(nodeB);
      const va = ia >= 0 ? (store.nodeVoltages[ia] ?? 0) : 0;
      const vb = ib >= 0 ? (store.nodeVoltages[ib] ?? 0) : 0;
      setDmmVal({
        vDiff: va - vb,
        compI: activeCompId ? (store.componentCurrents.get(activeCompId) ?? 0) : 0,
        compP: activeCompId ? (store.componentPowers.get(activeCompId) ?? 0) : 0
      });
    }, 85);
    return () => clearInterval(id);
  }, [store, nodeA, nodeB, activeCompId]);

  useEffect(() => {
    if (subTab !== 'logic') return;
    let raf = 0;
    const draw = () => {
      const canvas = logicCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const theme = readCanvasTheme();
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (ctx && w > 0 && h > 0) {
          if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = theme.isDark ? '#070b12' : '#f1f5f9';
          ctx.fillRect(0, 0, w, h);

          // Sample top 8 non-ground nodes as digital channels (>2.0V = 1) + 4-bit hex bus decode strip
          const chCount = Math.min(8, Math.max(1, store.nodeNames.length - 1));
          const busStripH = 18;
          const rowH = (h - busStripH) / chCount;
          const samples = Math.min(logicWin, Math.max(8, store.logicSampleCount || logicWin));
          const ptr = store.logicWritePtr;
          const N = store.logicSize;
          const plotLeft = 58;
          const plotW = w - plotLeft - 8;

          // Edge trigger alignment offset in ring buffer
          let endOffset = 0;
          if (trigEdge !== 'free' && trigCh < chCount && store.logicSampleCount > 2) {
            const tBuf = store.logicBuffers[trigCh];
            for (let back = 1; back < store.logicSampleCount - samples; back++) {
              const cur = tBuf[(ptr - back + N) % N];
              const prev = tBuf[(ptr - back - 1 + N) % N];
              if ((trigEdge === 'rising' && prev === 0 && cur === 1) ||
                  (trigEdge === 'falling' && prev === 1 && cur === 0)) {
                endOffset = back - 1;
                break;
              }
            }
          }

          // Top Hex Bus D3..D0 Decode Strip
          ctx.fillStyle = theme.isDark ? 'rgba(78, 166, 255, 0.10)' : 'rgba(30, 64, 175, 0.08)';
          ctx.fillRect(plotLeft, 0, plotW, busStripH);
          ctx.fillStyle = theme.textMuted;
          ctx.font = '600 10px monospace';
          ctx.fillText('BUS[3:0]', 6, 13);

          const sampleAt = (ch: number, s: number) =>
            store.logicBuffers[ch][(ptr - endOffset - samples + s + N * 2) % N];

          let prevHex = -1;
          for (let s = 0; s < samples; s++) {
            const nibble =
              (sampleAt(0, s) & 1) |
              ((sampleAt(1, s) & 1) << 1) |
              ((sampleAt(2, s) & 1) << 2) |
              ((sampleAt(3, s) & 1) << 3);
            if (s === 0 || nibble !== prevHex) {
              const x = plotLeft + (s / (samples - 1)) * plotW;
              ctx.strokeStyle = theme.borderStrong;
              ctx.beginPath();
              ctx.moveTo(x, 1);
              ctx.lineTo(x, busStripH - 1);
              ctx.stroke();
              ctx.fillStyle = theme.accent;
              ctx.fillText(nibble.toString(16).toUpperCase(), x + 3, 13);
              prevHex = nibble;
            }
          }

          for (let ch = 0; ch < chCount; ch++) {
            const yBase = busStripH + ch * rowH;
            ctx.fillStyle = theme.textSecondary;
            ctx.font = '600 10.5px monospace';
            ctx.fillText(store.nodeNames[ch + 1] ?? `D${ch}`, 6, yBase + rowH * 0.65);

            ctx.strokeStyle = theme.chColors[ch % 4];
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            for (let s = 0; s < samples; s++) {
              const bit = sampleAt(ch, s);
              const x = plotLeft + (s / (samples - 1)) * plotW;
              const y = bit ? yBase + 4 : yBase + rowH - 5;
              if (s === 0) ctx.moveTo(x, y);
              else {
                const prevBit = sampleAt(ch, s - 1);
                const prevY = prevBit ? yBase + 4 : yBase + rowH - 5;
                if (prevY !== y) ctx.lineTo(x, prevY);
                ctx.lineTo(x, y);
              }
            }
            ctx.stroke();
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [subTab, store, trigEdge, trigCh, logicWin]);

  const measurableComps = doc.components.filter((c) => c.type !== 'ground' && c.type !== 'noConnect');

  return (
    <div className="dock-body" style={{ gridTemplateColumns: '1fr' }}>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div style={{ display: 'flex', gap: 6, padding: '6px 10px', borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn" aria-pressed={subTab === 'dmm'} onClick={() => setSubTab('dmm')}>
            Digital Multimeter (DMM)
          </button>
          <button type="button" className="btn" aria-pressed={subTab === 'logic'} onClick={() => setSubTab('logic')}>
            8-Ch Logic Analyzer
          </button>
          {subTab === 'logic' && (
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center', fontSize: 11, flexWrap: 'wrap' }}>
              <span>Horiz:</span>
              <input
                type="range"
                min={64}
                max={1024}
                step={32}
                value={logicWin}
                onChange={(e) => setLogicWin(Number(e.target.value))}
                style={{ width: 84 }}
                title="Logic Analyzer horizontal sample window"
              />
              <span>Trigger:</span>
              <select className="text-input" style={{ width: 'auto' }} value={trigEdge} onChange={(e) => setTrigEdge(e.target.value as 'free' | 'rising' | 'falling')}>
                <option value="free">Free Run</option>
                <option value="rising">Rising ↑</option>
                <option value="falling">Falling ↓</option>
              </select>
              <select className="text-input" style={{ width: 'auto' }} value={trigCh} onChange={(e) => setTrigCh(Number(e.target.value))}>
                {Array.from({ length: 8 }, (_, i) => (
                  <option key={i} value={i}>D{i} ({store.nodeNames[i + 1] ?? `D${i}`})</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {subTab === 'dmm' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, padding: 12, alignItems: 'center' }}>
            <div className="card card-accent">
              <div className="card-header">
                <h4 className="card-title">Voltmeter V(A − B)</h4>
                <span className="badge badge-ok">True RMS / DC</span>
              </div>
              <div className="mono" style={{ fontSize: 24, fontWeight: 700, color: 'var(--accent)', marginBottom: 8 }}>
                {formatSiValue(dmmVal.vDiff, 'V', 4)}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <select className="text-input" value={nodeA} onChange={(e) => setNodeA(e.target.value)}>
                  {store.nodeNames.map((n) => <option key={n} value={n}>+ {n}</option>)}
                </select>
                <select className="text-input" value={nodeB} onChange={(e) => setNodeB(e.target.value)}>
                  {store.nodeNames.map((n) => <option key={n} value={n}>− {n}</option>)}
                </select>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h4 className="card-title">Branch Ammeter &amp; Wattmeter</h4>
                <select className="text-input" style={{ width: 'auto', minWidth: 90, padding: '2px 6px' }} value={activeCompId} onChange={(e) => setDmmCompId(e.target.value)}>
                  {measurableComps.map((c) => (
                    <option key={c.id} value={c.id}>{c.refDes} ({c.type})</option>
                  ))}
                </select>
              </div>
              <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--wire-pos)' }}>
                I = {formatSiValue(dmmVal.compI, 'A', 4)}
              </div>
              <div className="mono" style={{ fontSize: 16, fontWeight: 600, color: 'var(--warn)', marginTop: 4 }}>
                P = {formatSiValue(dmmVal.compP, 'W', 4)}
              </div>
            </div>
          </div>
        ) : (
          <div className="dock-canvas-wrap" style={{ flex: 1 }}>
            <canvas ref={logicCanvasRef} className="canvas-layer" />
          </div>
        )}
      </div>
    </div>
  );
}
