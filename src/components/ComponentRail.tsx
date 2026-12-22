import { AlertTriangle, ChevronLeft, ChevronRight, GripVertical, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ErcDiagnostic } from '../engine/compiler/topology';
import { COMPONENT_CATALOG } from '../engine/model/catalog';
import type { ComponentCategory, ComponentType } from '../engine/model/types';
import type { EditorTool } from './Toolbar';

export type PaletteDragItem = { kind: 'component'; type: ComponentType } | { kind: 'netLabel' };

let blankDragImage: HTMLCanvasElement | null = null;
function getBlankDragImage(): HTMLCanvasElement {
  if (!blankDragImage) {
    blankDragImage = document.createElement('canvas');
    blankDragImage.width = 1;
    blankDragImage.height = 1;
  }
  return blankDragImage;
}

const CATEGORY_ORDER: Array<{ id: ComponentCategory; label: string }> = [
  { id: 'wires', label: 'Power & Labels' },
  { id: 'passives', label: 'Passives' },
  { id: 'sources', label: 'Sources & RF' },
  { id: 'interactive', label: 'Switches & Outputs' },
  { id: 'meters', label: 'Meters & Notes' },
  { id: 'semiconductors', label: 'Semiconductors' },
  { id: 'analogIcs', label: 'Analog ICs' },
  { id: 'digital74xx', label: 'Digital & 74xx' }
];

interface ComponentRailProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  tool: EditorTool;
  onSelectTool: (t: EditorTool) => void;
  ercDiagnostics: ErcDiagnostic[];
  onFocusErc: (d: ErcDiagnostic) => void;
  onDragItemStart?: (item: PaletteDragItem) => void;
  onDragItemEnd?: () => void;
}

export function ComponentRail({
  collapsed,
  onToggleCollapse,
  tool,
  onSelectTool,
  ercDiagnostics,
  onFocusErc,
  onDragItemStart,
  onDragItemEnd
}: ComponentRailProps) {
  const [query, setQuery] = useState('');

  const handleDragStart = (e: React.DragEvent, item: PaletteDragItem) => {
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-circlab-item', JSON.stringify(item));
    e.dataTransfer.setData('text/plain', item.kind === 'component' ? item.type : 'netLabel');
    e.dataTransfer.setDragImage(getBlankDragImage(), 0, 0);
    onDragItemStart?.(item);
  };

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = Object.values(COMPONENT_CATALOG);
    return CATEGORY_ORDER.map((cat) => ({
      ...cat,
      items: all.filter((entry) => {
        if (entry.category !== cat.id) return false;
        if (!q) return true;
        return (
          entry.name.toLowerCase().includes(q) ||
          entry.shortName.toLowerCase().includes(q) ||
          entry.type.toLowerCase().includes(q)
        );
      })
    })).filter((g) => g.items.length > 0);
  }, [query]);

  if (collapsed) {
    return (
      <aside className="rail-pane collapsed" aria-label="Component Library">
        <button
          type="button"
          className="btn btn-icon"
          style={{ margin: 5 }}
          onClick={onToggleCollapse}
          title="Expand Component Palette"
        >
          <ChevronRight size={14} />
        </button>
      </aside>
    );
  }

  const activePlaceType: ComponentType | null =
    typeof tool === 'object' && 'place' in tool ? tool.place : null;

  return (
    <aside className="rail-pane" aria-label="Component Library">
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 8px', borderBottom: '1px solid var(--border-subtle)' }}>
        <Search size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
        <input
          type="search"
          className="text-input"
          style={{ padding: '4px 6px', fontSize: 12 }}
          placeholder="Filter parts (/)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="btn btn-icon" onClick={onToggleCollapse} title="Collapse panel">
          <ChevronLeft size={14} />
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 6px' }}>
        <button
          type="button"
          className="rail-item"
          draggable
          aria-pressed={tool === 'netLabel'}
          onClick={() => onSelectTool('netLabel')}
          onDragStart={(e) => handleDragStart(e, { kind: 'netLabel' })}
          onDragEnd={() => onDragItemEnd?.()}
          title="Place a named net label — Drag onto canvas or click to place"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
            <GripVertical size={11} className="rail-grip" aria-hidden="true" />
            <span>Net Label</span>
          </span>
          <span className="rail-hotkey">N</span>
        </button>

        {grouped.map((g) => (
          <div key={g.id} style={{ marginTop: 6 }}>
            <div className="rail-section-title">{g.label}</div>
            {g.items.map((item) => (
              <button
                key={item.type}
                type="button"
                className="rail-item"
                draggable
                aria-pressed={activePlaceType === item.type}
                onClick={() => onSelectTool({ place: item.type })}
                onDragStart={(e) => handleDragStart(e, { kind: 'component', type: item.type })}
                onDragEnd={() => onDragItemEnd?.()}
                title={`${item.description} — Drag onto canvas or click to place`}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, overflow: 'hidden' }}>
                  <GripVertical size={11} className="rail-grip" aria-hidden="true" />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.name}
                  </span>
                </span>
                {item.hotkey && <span className="rail-hotkey">{item.hotkey}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>

      {ercDiagnostics.length > 0 && (
        <div style={{ borderTop: '1px solid var(--border-subtle)', padding: 8, maxHeight: 145, overflowY: 'auto' }}>
          <div className="rail-section-title" style={{ padding: '0 0 4px', display: 'flex', alignItems: 'center', gap: 4 }}>
            <AlertTriangle size={12} style={{ color: 'var(--output-color)' }} />
            ERC ({ercDiagnostics.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {ercDiagnostics.slice(0, 6).map((d, idx) => (
              <button key={idx} type="button" className="erc-row" onClick={() => onFocusErc(d)}>
                <span className={`badge ${d.severity === 'error' ? 'badge-danger' : 'badge-warn'}`}>
                  {d.severity === 'error' ? 'ERR' : 'WRN'}
                </span>
                <span>{d.message}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
