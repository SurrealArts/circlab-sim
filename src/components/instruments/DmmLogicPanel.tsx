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
  const [nodeA, setNodeA] = useState<string>(store.nodeNames[1] ?? 'GND');
  const [nodeB, setNodeB] = useState<string>('GND');
  const [dmmVal, setDmmVal] = useState({ vDiff: 0, compI: 0, compP: 0 });
  const logicCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const id = setInterval(() => {
      const ia = store.nodeNames.indexOf(nodeA);
      const ib = store.nodeNames.indexOf(nodeB);
      const va = ia >= 0 ? (store.nodeVoltages[ia] ?? 0) : 0;
      const vb = ib >= 0 ? (store.nodeVoltages[ib] ?? 0) : 0;
      setDmmVal({
        vDiff: va - vb,
        compI: selectedCompId ? (store.componentCurrents.get(selectedCompId) ?? 0) : 0,
        compP: selectedCompId ? (store.componentPowers.get(selectedCompId) ?? 0) : 0
      });
    }, 85);
    return () => clearInterval(id);
  }, [store, nodeA, nodeB, selectedCompId]);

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

          // Sample top 8 non-ground nodes as digital channels (>2.0V = 1)
          const chCount = Math.min(8, Math.max(1, store.nodeNames.length - 1));
          const rowH = h / chCount;
          const samples = 256;
          const ptr = store.logicWritePtr;
          const N = store.logicSize;

          for (let ch = 0; ch < chCount; ch++) {
            const yBase = ch * rowH;
            ctx.fillStyle = theme.textSecondary;
            ctx.font = '600 10.5px monospace';
            ctx.fillText(store.nodeNames[ch + 1] ?? `D${ch}`, 6, yBase + rowH * 0.65);

            ctx.strokeStyle = theme.chColors[ch % 4];
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            const buf = store.logicBuffers[ch];
            const plotLeft = 58;
            const plotW = w - plotLeft - 8;
            for (let s = 0; s < samples; s++) {
              const bit = buf[(ptr - samples + s + N) % N];
              const x = plotLeft + (s / (samples - 1)) * plotW;
              const y = bit ? yBase + 4 : yBase + rowH - 5;
              if (s === 0) ctx.moveTo(x, y);
              else {
                const prevBit = buf[(ptr - samples + s - 1 + N) % N];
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
  }, [subTab, store]);

  const selComp = doc.components.find((c) => c.id === selectedCompId);

  return (
    <div className="dock-body" style={{ gridTemplateColumns: '1fr' }}>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div style={{ display: 'flex', gap: 6, padding: '6px 10px', borderBottom: '1px solid var(--border-subtle)' }}>
          <button type="button" className="btn" aria-pressed={subTab === 'dmm'} onClick={() => setSubTab('dmm')}>
            Digital Multimeter (DMM)
          </button>
          <button type="button" className="btn" aria-pressed={subTab === 'logic'} onClick={() => setSubTab('logic')}>
            8-Ch Logic Analyzer
          </button>
        </div>

        {subTab === 'dmm' ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: 12, alignItems: 'center' }}>
            <div className="card card-accent">
              <div className="card-header">
                <h4 className="card-title">Voltmeter V(A − B)</h4>
                <span className="badge badge-ok">True RMS / DC</span>
              </div>
              <div className="mono" style={{ fontSize: 26, fontWeight: 700, color: 'var(--accent)', marginBottom: 8 }}>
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
                <span className="mono">{selComp ? selComp.refDes : 'Select part'}</span>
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
