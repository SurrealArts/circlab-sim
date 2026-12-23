import {
  Activity,
  BookOpen,
  Download,
  Flame,
  Hand,
  Maximize2,
  Moon,
  MousePointer2,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  StepForward,
  Sun,
  Trash2,
  Undo2,
  Upload,
  Waypoints
} from 'lucide-react';
import type { ComponentType } from '../engine/model/types';

export type AppMode = 'live' | 'analysis' | 'filter';
export type EditorTool = 'select' | 'pan' | 'wire' | 'probe' | 'delete' | { place: ComponentType } | 'netLabel';

export interface PresetMeta {
  id: string;
  name: string;
  category: string;
}

interface ToolbarProps {
  mode: AppMode;
  onModeChange: (m: AppMode) => void;
  running: boolean;
  onToggleRunning: () => void;
  onStepOnce: () => void;
  onResetSim: () => void;
  onResetBlown: () => void;
  tool: EditorTool;
  onToolChange: (t: EditorTool) => void;
  presetId: string;
  presets: PresetMeta[];
  onSelectPreset: (id: string) => void;
  onNewBlank: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFitView: () => void;
  onOpenImportExport: (tab: 'import' | 'export') => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenReference: () => void;
}

export function Toolbar({
  mode,
  onModeChange,
  running,
  onToggleRunning,
  onStepOnce,
  onResetSim,
  onResetBlown,
  tool,
  onToolChange,
  presetId,
  presets,
  onSelectPreset,
  onNewBlank,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onFitView,
  onOpenImportExport,
  isDark,
  onToggleTheme,
  onOpenReference
}: ToolbarProps) {
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">CLB</div>
        <div className="brand-text">
          <div className="brand-title-row">
            <span className="brand-title">CircLab Sim</span>
            <span className="brand-version">v{__APP_VERSION__}</span>
          </div>
          <span className="brand-sub">Circuit, SPICE, Filter &amp; Mixed-Signal Lab</span>
        </div>
      </div>

      <div className="toolbar-main" role="toolbar" aria-label="Simulator controls">
        <div className="view-switch" role="group" aria-label="Lab Mode">
          <button
            type="button"
            className="btn"
            aria-pressed={mode === 'live'}
            onClick={() => onModeChange('live')}
          >
            <Activity size={13} aria-hidden="true" />
            Live Bench
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={mode === 'analysis'}
            onClick={() => onModeChange('analysis')}
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
            Analysis
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={mode === 'filter'}
            onClick={() => onModeChange('filter')}
          >
            Filter Studio
          </button>
        </div>

        <span className="toolbar-sep" role="separator" />

        <div className="toolbar-group" role="group" aria-label="Presets">
          <select
            className="preset-select"
            aria-label="Load circuit preset"
            value={presetId}
            onChange={(e) => onSelectPreset(e.target.value)}
          >
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {presetId === 'custom' && <option value="custom">Custom / Synthesized</option>}
          </select>
          <button type="button" className="btn" onClick={onNewBlank} title="New blank schematic">
            <Plus size={13} aria-hidden="true" />
            New
          </button>
        </div>

        <span className="toolbar-sep" role="separator" />

        <div className="toolbar-group" role="group" aria-label="Simulation transport">
          <button
            type="button"
            className={`btn ${running ? 'btn-ok' : 'btn-primary'}`}
            aria-pressed={running}
            onClick={onToggleRunning}
            title={running ? 'Pause live simulation' : 'Run live simulation'}
          >
            {running ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            {running ? 'Pause' : 'Run'}
          </button>
          <button type="button" className="btn btn-icon" onClick={onStepOnce} title="Single step">
            <StepForward size={13} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-icon" onClick={onResetSim} title="Reset simulation">
            <RotateCcw size={13} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-icon" onClick={onResetBlown} title="Reset blown LEDs/Fuses">
            <Flame size={13} aria-hidden="true" />
          </button>
        </div>

        <span className="toolbar-sep" role="separator" />

        <div className="toolbar-group" role="group" aria-label="Schematic tools">
          <button
            type="button"
            className="btn btn-icon"
            aria-pressed={tool === 'select'}
            onClick={() => onToolChange('select')}
            title="Select / Interact (V)"
          >
            <MousePointer2 size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-pressed={tool === 'pan'}
            onClick={() => onToolChange('pan')}
            title="Pan canvas (H or Space+drag)"
          >
            <Hand size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={tool === 'wire'}
            onClick={() => onToolChange('wire')}
            title="Draw Manhattan wire (W)"
          >
            <Waypoints size={13} aria-hidden="true" />
            Wire
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={tool === 'probe'}
            onClick={() => onToolChange('probe')}
            title="Probe node/diff to Scope & Analysis (P)"
          >
            Probe
          </button>
          <button
            type="button"
            className="btn btn-icon btn-danger"
            aria-pressed={tool === 'delete'}
            onClick={() => onToolChange('delete')}
            title="Delete tool (X)"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>

        <span className="toolbar-sep" role="separator" />

        <div className="toolbar-group" role="group" aria-label="History and view">
          <button type="button" className="btn btn-icon" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl+Z)">
            <Undo2 size={14} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-icon" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl+Y)">
            <Redo2 size={14} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-icon" onClick={onFitView} title="Fit view (F)">
            <Maximize2 size={14} aria-hidden="true" />
          </button>
        </div>

        <span className="toolbar-sep" role="separator" />

        <div className="toolbar-group" role="group" aria-label="Utilities">
          <button type="button" className="btn btn-icon" onClick={() => onOpenImportExport('import')} title="Import SPICE / Falstad / JSON">
            <Upload size={14} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-icon" onClick={() => onOpenImportExport('export')} title="Export SPICE / BOM / SVG / PNG">
            <Download size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={onToggleTheme}
            title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {isDark ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
          </button>
          <button type="button" className="btn" onClick={onOpenReference} title="Reference, Shortcuts & 74xx Pinouts">
            <BookOpen size={13} aria-hidden="true" />
            Ref
          </button>
        </div>
      </div>
    </header>
  );
}
