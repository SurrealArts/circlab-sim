import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { CircuitDocument } from '../../engine/model/types';
import type { SimStore } from '../../store/simStore';
import { DmmLogicPanel } from './DmmLogicPanel';
import { ScopeCanvas } from './ScopeCanvas';

export type InstrumentTab = 'scope' | 'bode' | 'dcfft' | 'dmm';

interface InstrumentDockProps {
  doc: CircuitDocument;
  store: SimStore;
  selectedCompId: string | null;
  activeTab: InstrumentTab;
  onChangeTab: (t: InstrumentTab) => void;
  bodePanel?: ReactNode;
  dcFftPanel?: ReactNode;
  tranOverlay?: { times: Float64Array; series: Array<{ label: string; values: Float64Array }> } | null;
}

export function InstrumentDock({
  doc,
  store,
  selectedCompId,
  activeTab,
  onChangeTab,
  bodePanel,
  dcFftPanel,
  tranOverlay
}: InstrumentDockProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <section className={`instrument-dock ${collapsed ? 'collapsed' : ''}`} aria-label="Virtual Bench Instruments">
      <div className="dock-header">
        <div className="dock-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'scope'}
            onClick={() => { onChangeTab('scope'); setCollapsed(false); }}
          >
            Oscilloscope (4-Ch)
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'bode'}
            onClick={() => { onChangeTab('bode'); setCollapsed(false); }}
          >
            Bode / RF Smith / Noise
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'dcfft'}
            onClick={() => { onChangeTab('dcfft'); setCollapsed(false); }}
          >
            DC / MC / FFT &amp; Math
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'dmm'}
            onClick={() => { onChangeTab('dmm'); setCollapsed(false); }}
          >
            DMM &amp; Logic Analyzer
          </button>
        </div>

        <button
          type="button"
          className="btn btn-icon"
          style={{ minBlockSize: 24, minInlineSize: 24 }}
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? 'Expand Instruments' : 'Collapse Instruments'}
        >
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>

      {!collapsed && (
        <>
          {activeTab === 'scope' && <ScopeCanvas store={store} externalTran={tranOverlay} />}
          {activeTab === 'bode' && (bodePanel ?? <div style={{ padding: 14, color: 'var(--text-secondary)' }}>Run Analysis (.ac) to inspect Bode, Smith Chart, and .noise.</div>)}
          {activeTab === 'dcfft' && (dcFftPanel ?? <div style={{ padding: 14, color: 'var(--text-secondary)' }}>Run Analysis (.dc / .step / FFT) to inspect sweeps and harmonics.</div>)}
          {activeTab === 'dmm' && <DmmLogicPanel doc={doc} store={store} selectedCompId={selectedCompId} />}
        </>
      )}
    </section>
  );
}
