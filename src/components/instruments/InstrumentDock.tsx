import { ChevronDown, ChevronUp, Maximize2, Minimize2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CircuitDocument } from '../../engine/model/types';
import type { SimStore } from '../../store/simStore';
import type { TranWorkerOutput } from '../../workers/analysisClient';
import { DmmLogicPanel } from './DmmLogicPanel';
import { LiveChartCanvas } from './LiveChartCanvas';
import { ScopeCanvas } from './ScopeCanvas';

export type InstrumentTab = 'charts' | 'scope' | 'bode' | 'dcfft' | 'dmm';

interface InstrumentDockProps {
  doc: CircuitDocument;
  store: SimStore;
  selectedCompId: string | null;
  activeTab: InstrumentTab;
  onChangeTab: (t: InstrumentTab) => void;
  tranOverlay: TranWorkerOutput | null;
  onRemoveProbe?: (channel: number) => void;
  onSimRateChange?: (rate: number) => void;
  bodePanel: ReactNode;
  dcFftPanel: ReactNode;
}

const DEFAULT_DOCK_H = 290;
const MIN_DOCK_H = 170;

export function InstrumentDock({
  doc,
  store,
  selectedCompId,
  activeTab,
  onChangeTab,
  tranOverlay,
  onRemoveProbe,
  onSimRateChange,
  bodePanel,
  dcFftPanel
}: InstrumentDockProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [dockHeight, setDockHeight] = useState(DEFAULT_DOCK_H);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ y: number; h: number } | null>(null);

  const tabs: Array<{ id: InstrumentTab; label: string }> = [
    { id: 'scope', label: 'DSO Scope' },
    { id: 'charts', label: 'Live Charts' },
    { id: 'bode', label: 'Bode / RF Smith / Noise' },
    { id: 'dcfft', label: 'DC / MC / FFT & Math' },
    { id: 'dmm', label: 'DMM & Logic Analyzer' }
  ];

  const handleResizePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (collapsed) return;
    e.preventDefault();
    setMaximized(false);
    setDragging(true);
    dragStartRef.current = { y: e.clientY, h: dockHeight };
  }, [collapsed, dockHeight]);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const maxH = Math.max(320, Math.round(window.innerHeight * 0.76));
      const next = Math.max(MIN_DOCK_H, Math.min(maxH, start.h + (start.y - e.clientY)));
      setDockHeight(next);
    };
    const onUp = () => {
      setDragging(false);
      dragStartRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragging]);

  const effectiveHeight = collapsed
    ? undefined
    : maximized
      ? '62dvh'
      : `${dockHeight}px`;

  return (
    <section
      className={`instrument-dock ${collapsed ? 'collapsed' : ''}`}
      style={collapsed ? undefined : { height: effectiveHeight, maxHeight: '78dvh' }}
      aria-label="Virtual instruments dock"
    >
      {!collapsed && (
        <div
          className={`dock-resizer ${dragging ? 'dragging' : ''}`}
          role="separator"
          aria-orientation="horizontal"
          title="Drag to resize instrument dock"
          onPointerDown={handleResizePointerDown}
        />
      )}
      <div className="dock-header">
        <div className="dock-tabs" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              className="tab-btn"
              onClick={() => {
                onChangeTab(t.id);
                if (collapsed) setCollapsed(false);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {!collapsed && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ minBlockSize: 22, padding: '2px 7px', fontSize: 11 }}
              title={maximized ? 'Restore dock height' : 'Maximize dock height'}
              onClick={() => setMaximized((v) => !v)}
            >
              {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            style={{ minBlockSize: 22, padding: '2px 8px', fontSize: 11 }}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: collapsed ? 'none' : 'flex' }}>
        <div style={{ display: activeTab === 'scope' ? 'flex' : 'none', flex: 1, minHeight: 0, minWidth: 0 }}>
          <ScopeCanvas
            doc={doc}
            store={store}
            externalTran={tranOverlay}
            probes={doc.probes}
            onRemoveProbe={onRemoveProbe}
            onSimRateChange={onSimRateChange}
            isVisible={!collapsed && activeTab === 'scope'}
          />
        </div>
        <div style={{ display: activeTab === 'charts' ? 'flex' : 'none', flex: 1, minHeight: 0, minWidth: 0 }}>
          <LiveChartCanvas
            store={store}
            probes={doc.probes}
            onRemoveProbe={onRemoveProbe}
            isVisible={!collapsed && activeTab === 'charts'}
          />
        </div>
        {!collapsed && activeTab === 'bode' && bodePanel}
        {!collapsed && activeTab === 'dcfft' && dcFftPanel}
        {!collapsed && activeTab === 'dmm' && <DmmLogicPanel doc={doc} store={store} selectedCompId={selectedCompId} />}
      </div>
    </section>
  );
}
