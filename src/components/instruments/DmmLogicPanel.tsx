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
  const [logicThresh, setLogicThresh] = useState<number>(store.logicThresholdV || 2.0);
  const [nodeA, setNodeA] = useState<string>(store.nodeNames[1] ?? 'GND');
  const [nodeB, setNodeB] = useState<string>('GND');
  const [dmmCompId, setDmmCompId] = useState<string>(selectedCompId ?? '');
  const [dmmVal, setDmmVal] = useState({ vAvg: 0, vRms: 0, vpp: 0, compI: 0, compP: 0 });
  const logicCanvasRef = useRef<HTMLCanvasElement>(null);
  const lastGenRef = useRef(store.circuitGeneration);

  useEffect(() => {
    if (selectedCompId) setDmmCompId(selectedCompId);
  }, [selectedCompId]);

  // Keep DMM nodes valid & synced to store rolling buffer on circuit/node changes
  useEffect(() => {
    const names = store.nodeNames;
    let nextA = nodeA;
    let nextB = nodeB;
    if (names.length > 0) {
      if (!names.includes(nextA)) nextA = names[1] ?? names[0] ?? 'GND';
      if (!names.includes(nextB)) nextB = names.includes('GND') ? 'GND' : (names[0] ?? 'GND');
    }
    if (nextA !== nodeA) setNodeA(nextA);
    if (nextB !== nodeB) setNodeB(nextB);
    store.dmmNodeA = Math.max(0, names.indexOf(nextA));
    store.dmmNodeB = Math.max(0, names.indexOf(nextB));
    store.clearDmm();
    lastGenRef.current = store.circuitGeneration;
  }, [store, store.circuitGeneration, store.nodeNames, nodeA, nodeB]);

  const activeCompId = dmmCompId || selectedCompId || doc.components.find((c) => c.type !== 'ground')?.id || '';

  useEffect(() => {
    const id = setInterval(() => {
      if (store.circuitGeneration !== lastGenRef.current) {
        lastGenRef.current = store.circuitGeneration;
        const names = store.nodeNames;
        const nextA = names.includes(nodeA) ? nodeA : (names[1] ?? names[0] ?? 'GND');
        const nextB = names.includes(nodeB) ? nodeB : (names.includes('GND') ? 'GND' : (names[0] ?? 'GND'));
        if (nextA !== nodeA) setNodeA(nextA);
        if (nextB !== nodeB) setNodeB(nextB);
        store.dmmNodeA = Math.max(0, names.indexOf(nextA));
        store.dmmNodeB = Math.max(0, names.indexOf(nextB));
        store.clearDmm();
      }
      const ia = store.nodeNames.indexOf(nodeA);
      const ib = store.nodeNames.indexOf(nodeB);
      store.dmmNodeA = ia >= 0 ? ia : 0;
      store.dmmNodeB = ib >= 0 ? ib : 0;

      const count = store.dmmSampleCount;
      let vAvg = 0;
      let vRms = 0;
      let vpp = 0;
      if (count > 0) {
        const size = store.dmmSize;
        const wPtr = store.dmmWritePtr;
        let sum = 0;
        let sumSq = 0;
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 0; i < count; i++) {
          const idx = (((wPtr - count + i) % size) + size) % size;
          const v = store.dmmSamples[idx] ?? 0;
          sum += v;
          sumSq += v * v;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        vAvg = sum / count;
        vRms = Math.sqrt(sumSq / count);
        vpp = hi - lo;
      } else {
        const va = ia >= 0 ? (store.nodeVoltages[ia] ?? 0) : 0;
        const vb = ib >= 0 ? (store.nodeVoltages[ib] ?? 0) : 0;
        vAvg = va - vb;
        vRms = Math.abs(vAvg);
        vpp = 0;
      }

      setDmmVal({
        vAvg,
        vRms,
        vpp,
        compI: activeCompId ? (store.componentCurrents.get(activeCompId) ?? 0) : 0,
        compP: activeCompId ? (store.componentPowers.get(activeCompId) ?? 0) : 0
      });
    }, 85);
    return () => clearInterval(id);
  }, [store, nodeA, nodeB, activeCompId]);

  const maxLogicWin = Math.max(64, Math.min(768, store.logicSize - 64));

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

          // Sample top 8 non-ground nodes as digital channels (> threshold = 1) + 4-bit hex bus decode strip
          const chCount = Math.min(8, Math.max(1, store.nodeNames.length - 1));
          const busStripH = 18;
          const rowH = (h - busStripH) / chCount;
          const clampedWin = Math.min(logicWin, maxLogicWin);
          const samples = Math.min(clampedWin, Math.max(8, store.logicSampleCount || clampedWin));
          const ptr = store.logicWritePtr;
          const N = store.logicSize;
          const plotLeft = 58;
          const plotW = Math.max(20, w - plotLeft - 8);

          // Edge trigger alignment: place trigger edge at 25% from left
          const pre = Math.floor(samples * 0.25);
          const post = samples - pre;
          let endOffset = 0;
          let trigFound = false;
          if (trigEdge !== 'free' && trigCh < chCount && store.logicSampleCount > samples) {
            const tBuf = store.logicBuffers[trigCh];
            for (let back = post; back < store.logicSampleCount - pre; back++) {
              const cur = tBuf[(ptr - back + N) % N];
              const prev = tBuf[(ptr - back - 1 + N) % N];
              if ((trigEdge === 'rising' && prev === 0 && cur === 1) ||
                  (trigEdge === 'falling' && prev === 1 && cur === 0)) {
                endOffset = back - post;
                trigFound = true;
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
              const x = plotLeft + (s / Math.max(1, samples - 1)) * plotW;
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
              const x = plotLeft + (s / Math.max(1, samples - 1)) * plotW;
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

          if (trigEdge !== 'free' && trigFound) {
            const tx = plotLeft + (pre / Math.max(1, samples - 1)) * plotW;
            ctx.save();
            ctx.strokeStyle = theme.warn;
            ctx.lineWidth = 1.25;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(tx, 0);
            ctx.lineTo(tx, h);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [subTab, store, trigEdge, trigCh, logicWin, maxLogicWin]);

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
                max={maxLogicWin}
                step={32}
                value={Math.min(logicWin, maxLogicWin)}
                onChange={(e) => setLogicWin(Number(e.target.value))}
                style={{ width: 84 }}
                title="Logic Analyzer horizontal sample window"
              />
              <span>Thresh:</span>
              <select
                className="text-input"
                style={{ width: 'auto' }}
                value={String(logicThresh)}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setLogicThresh(v);
                  store.logicThresholdV = v;
                }}
              >
                <option value="1.4">1.4V</option>
                <option value="1.65">1.65V</option>
                <option value="2">2.0V</option>
                <option value="2.5">2.5V</option>
              </select>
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
              <div className="mono" style={{ fontSize: 22, fontWeight: 700, color: 'var(--accent)', marginBottom: 4 }}>
                {formatSiValue(dmmVal.vRms, 'V', 4)} <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>RMS</span>
              </div>
              <div className="mono" style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
                <span>DC: <strong>{formatSiValue(dmmVal.vAvg, 'V', 4)}</strong></span>
                <span>Vpp: <strong>{formatSiValue(dmmVal.vpp, 'V', 4)}</strong></span>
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
