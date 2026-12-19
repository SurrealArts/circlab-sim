import { Download, Image as ImageIcon, Pause, Play, RotateCcw, Settings, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readCanvasTheme } from '../../canvas/colors';
import { exportWaveformCsv, triggerDownload } from '../../engine/io/exporters';
import type { ProbeDef } from '../../engine/model/types';
import { extractValidChronological, measureWaveform } from '../../engine/solver/dsoTrigger';
import { formatSiValue } from '../../engine/utils/si';
import type { SimStore } from '../../store/simStore';

export interface LiveChartCanvasProps {
  store: SimStore;
  probes?: ProbeDef[];
  onRemoveProbe?: (channel: number) => void;
  isVisible?: boolean;
}

type ChartLayoutMode = 'strips' | 'stack' | 'combined';
type ChartRenderMode = 'auto' | 'line' | 'envelope';

interface ChartChannelConfig {
  visible: boolean;
  autoScale: boolean;
  maxRangeV: number;
  renderMode: ChartRenderMode;
  showZeroLine: boolean;
  showMax: boolean;
  showMin: boolean;
  showAvg: boolean;
  showRms: boolean;
  showVpp: boolean;
  showFreq: boolean;
  showDuty: boolean;
}

interface StripGearAnchor {
  ch: number;
  left: number;
  top: number;
  label: string;
}

interface RollingSnapshot {
  channels: Float64Array[];
  active: boolean[];
  labels: string[];
  units: string[];
  writePtr: number;
  sampleCount: number;
  dt: number;
  simTime: number;
}

const MIN_LOG_R = Math.log10(0.01);
const MAX_LOG_R = Math.log10(20000);

function defaultChartConfig(): ChartChannelConfig {
  return {
    visible: true,
    autoScale: true,
    maxRangeV: 10,
    renderMode: 'auto',
    showZeroLine: true,
    showMax: true,
    showMin: false,
    showAvg: false,
    showRms: true,
    showVpp: false,
    showFreq: false,
    showDuty: false
  };
}

function drawChartGrid(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  gridCol: string,
  borderCol: string
) {
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < 8; i++) {
    const gx = x0 + (w * i) / 8;
    ctx.moveTo(gx, y0);
    ctx.lineTo(gx, y0 + h);
  }
  for (let j = 1; j < 4; j++) {
    const gy = y0 + (h * j) / 4;
    ctx.moveTo(x0, gy);
    ctx.lineTo(x0 + w, gy);
  }
  ctx.stroke();
  ctx.strokeStyle = borderCol;
  ctx.strokeRect(x0, y0, w, h);
}

function drawRollingTrace(
  ctx: CanvasRenderingContext2D,
  samples: Float64Array,
  sx: number,
  sy: number,
  slotW: number,
  slotH: number,
  maxRangeV: number,
  color: string,
  useEnvelope: boolean
) {
  const n = samples.length;
  if (n === 0) return;
  const midY = sy + slotH * 0.5;
  const halfH = slotH * 0.44;
  const pxPerV = halfH / Math.max(1e-6, maxRangeV);
  const clampY = (v: number) => Math.max(sy + 1, Math.min(sy + slotH - 1, midY - v * pxPerV));

  if (useEnvelope && slotW >= 8) {
    const cols = Math.max(8, Math.floor(slotW));
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    for (let px = 0; px < cols; px++) {
      const i0 = Math.floor((px / cols) * n);
      const i1 = Math.max(i0 + 1, Math.floor(((px + 1) / cols) * n));
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = i0; i < Math.min(n, i1); i++) {
        const v = samples[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (!Number.isFinite(lo)) continue;
      const x = sx + px + 0.5;
      const yTop = clampY(hi);
      const yBot = clampY(lo);
      ctx.moveTo(x, yTop);
      ctx.lineTo(x, Math.abs(yBot - yTop) < 1 ? yTop + 1 : yBot);
    }
    ctx.stroke();
    return;
  }

  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = sx + (i / Math.max(1, n - 1)) * slotW;
    const y = clampY(samples[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

export function LiveChartCanvas({ store, probes, onRemoveProbe, isVisible = true }: LiveChartCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [layoutMode, setLayoutMode] = useState<ChartLayoutMode>('strips');
  const [paused, setPaused] = useState(false);
  const [windowSamples, setWindowSamples] = useState(640);
  const [openGearCh, setOpenGearCh] = useState<number | null>(null);
  const [chConfigs, setChConfigs] = useState<ChartChannelConfig[]>(() => [
    defaultChartConfig(),
    defaultChartConfig(),
    defaultChartConfig(),
    defaultChartConfig()
  ]);

  const [stripGears, setStripGears] = useState<StripGearAnchor[]>([]);
  const gearKeyRef = useRef('');
  const lastSummaryAtRef = useRef(0);
  const lastGenRef = useRef(store.circuitGeneration);
  const frozenRef = useRef<RollingSnapshot | null>(null);
  const lastExportRef = useRef<{ times: Float64Array; series: Array<{ label: string; values: Float64Array }> } | null>(null);

  const [telemetry, setTelemetry] = useState({
    simTime: 0,
    dt: 0,
    labels: ['CH1', 'CH2', 'CH3', 'CH4'],
    units: ['V', 'V', 'V', 'V'],
    active: [false, false, false, false],
    ranges: [10, 10, 10, 10]
  });

  const updateChannel = useCallback((idx: number, patch: Partial<ChartChannelConfig>) => {
    setChConfigs((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  }, []);

  const togglePause = useCallback(() => {
    setPaused((prev) => {
      if (!prev) {
        frozenRef.current = {
          channels: store.scopeChannels.map((b) => new Float64Array(b)),
          active: [...store.scopeChannelActive],
          labels: [...store.scopeChannelLabels],
          units: [...store.scopeChannelUnits],
          writePtr: store.scopeWritePtr,
          sampleCount: store.scopeSampleCount,
          dt: store.scopeSampleDt,
          simTime: store.simTime
        };
        return true;
      }
      frozenRef.current = null;
      return false;
    });
  }, [store]);

  const handleClear = useCallback(() => {
    store.clearScope();
    if (frozenRef.current) {
      frozenRef.current = {
        channels: store.scopeChannels.map((b) => new Float64Array(b)),
        active: [...store.scopeChannelActive],
        labels: [...store.scopeChannelLabels],
        units: [...store.scopeChannelUnits],
        writePtr: store.scopeWritePtr,
        sampleCount: store.scopeSampleCount,
        dt: store.scopeSampleDt,
        simTime: store.simTime
      };
    }
  }, [store]);

  const handleExportCsv = useCallback(() => {
    const snap = lastExportRef.current;
    if (!snap || snap.series.length === 0) return;
    const csv = exportWaveformCsv(snap.times, 'time_s', snap.series);
    triggerDownload(`circlab-chart-${Date.now()}.csv`, csv, 'text/csv;charset=utf-8');
  }, []);

  const handleExportPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `circlab-chart-${Date.now()}.png`;
    a.click();
  }, []);

  useEffect(() => {
    if (store.circuitGeneration !== lastGenRef.current) {
      lastGenRef.current = store.circuitGeneration;
      frozenRef.current = null;
      setPaused(false);
    }
    if (!isVisible) return;

    const timer = setInterval(() => {
      if (store.circuitGeneration !== lastGenRef.current) {
        lastGenRef.current = store.circuitGeneration;
        frozenRef.current = null;
        setPaused(false);
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const theme = readCanvasTheme();
      const W = rect.width;
      const H = rect.height;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = theme.bgCanvas;
      ctx.fillRect(0, 0, W, H);

      const src: RollingSnapshot = paused && frozenRef.current
        ? frozenRef.current
        : {
            channels: store.scopeChannels,
            active: store.scopeChannelActive,
            labels: store.scopeChannelLabels,
            units: store.scopeChannelUnits,
            writePtr: store.scopeWritePtr,
            sampleCount: store.scopeSampleCount,
            dt: store.scopeSampleDt,
            simTime: store.simTime
          };

      const dt = Math.max(1e-12, src.dt);
      const maxWin = Math.max(32, Math.min(windowSamples, store.scopeSize - 8));
      const n = Math.max(0, Math.min(src.sampleCount, maxWin));
      const activeChs = [0, 1, 2, 3].filter((ch) => src.active[ch] && chConfigs[ch].visible);

      const extracted = [0, 1, 2, 3].map((ch) =>
        src.active[ch]
          ? extractValidChronological(src.channels[ch], store.scopeSize, src.writePtr, src.sampleCount, maxWin, 'DC', false)
          : null
      );
      const statsList = extracted.map((arr) => (arr && arr.length > 0 ? measureWaveform(arr, dt) : null));
      const ranges = [0, 1, 2, 3].map((ch) => {
        const cfg = chConfigs[ch];
        const st = statsList[ch];
        if (!cfg.autoScale || !st) return cfg.maxRangeV;
        return Math.max(0.01, Math.abs(st.max), Math.abs(st.min), 0.1) * 1.12;
      });

      // Cache rolling export buffer
      const times = new Float64Array(n);
      const tStart = Math.max(0, src.simTime - Math.max(0, n - 1) * dt);
      for (let i = 0; i < n; i++) times[i] = tStart + i * dt;
      lastExportRef.current = {
        times,
        series: activeChs.map((ch) => ({
          label: src.labels[ch] || `CH${ch + 1}`,
          values: extracted[ch]!
        }))
      };

      const newGears: StripGearAnchor[] = [];

      if (activeChs.length === 0) {
        ctx.fillStyle = theme.textMuted;
        ctx.font = '12px var(--font-sans), sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('No active channels. Click a wire or node with the Probe tool (P) to stream live charts.', W / 2, H / 2);
      } else if (n === 0) {
        ctx.fillStyle = theme.textMuted;
        ctx.font = '12px var(--font-sans), sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Waiting for samples...', W / 2, H / 2);
      } else if (layoutMode === 'combined') {
        const sx = 8;
        const sy = 6;
        const plotW = Math.max(24, W - 16);
        const plotH = Math.max(28, H - 24);
        drawChartGrid(ctx, sx, sy, plotW, plotH, theme.gridLine, theme.borderStrong);

        ctx.save();
        ctx.beginPath();
        ctx.rect(sx + 1, sy + 1, plotW - 2, plotH - 2);
        ctx.clip();

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.beginPath();
        ctx.moveTo(sx, sy + plotH * 0.5);
        ctx.lineTo(sx + plotW, sy + plotH * 0.5);
        ctx.stroke();

        const sharedMax = activeChs.reduce((m, ch) => Math.max(m, ranges[ch]), 0.1);
        activeChs.forEach((ch, idx) => {
          const cfg = chConfigs[ch];
          const unit = src.units[ch] || 'V';
          const samples = extracted[ch]!;
          const env = cfg.renderMode === 'envelope' || (cfg.renderMode === 'auto' && n > plotW * 1.35);
          drawRollingTrace(ctx, samples, sx, sy, plotW, plotH, sharedMax, theme.chColors[ch], env);

          ctx.fillStyle = theme.chColors[ch];
          ctx.font = '700 10px var(--font-mono), monospace';
          ctx.textAlign = 'left';
          const st = statsList[ch];
          ctx.fillText(
            `${src.labels[ch]}: ${formatSiValue(samples[samples.length - 1] ?? 0, unit, 2)}${st ? ` (Max ${formatSiValue(st.max, unit, 2)})` : ''}`,
            sx + 6,
            sy + 13 + idx * 12,
            plotW - 12
          );
        });

        ctx.restore();

        newGears.push({
          ch: activeChs[0],
          left: Math.round(sx + 5),
          top: Math.round(sy + plotH - 25),
          label: src.labels[activeChs[0]] || 'CH1'
        });
      } else {
        const stacked = layoutMode === 'stack';
        const gap = 8;
        const padT = 6;
        const padB = 18;
        const slotW = stacked ? Math.max(24, W - 16) : (W - gap * (activeChs.length + 1)) / activeChs.length;
        const slotH = stacked
          ? Math.max(28, (H - padT - padB - gap * (activeChs.length - 1)) / activeChs.length)
          : Math.max(28, H - padT - padB);

        activeChs.forEach((ch, idx) => {
          const sx = stacked ? 8 : gap + idx * (slotW + gap);
          const sy = stacked ? padT + idx * (slotH + gap) : padT;
          const cfg = chConfigs[ch];
          const unit = src.units[ch] || 'V';
          const samples = extracted[ch]!;
          const st = statsList[ch];
          const maxRange = ranges[ch];

          drawChartGrid(ctx, sx, sy, slotW, slotH, theme.gridLine, theme.borderStrong);

          ctx.save();
          ctx.beginPath();
          ctx.rect(sx + 1, sy + 1, Math.max(2, slotW - 2), Math.max(2, slotH - 2));
          ctx.clip();

          if (cfg.showZeroLine) {
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
            ctx.beginPath();
            ctx.moveTo(sx, sy + slotH * 0.5);
            ctx.lineTo(sx + slotW, sy + slotH * 0.5);
            ctx.stroke();
          }

          const useEnv = cfg.renderMode === 'envelope' || (cfg.renderMode === 'auto' && n > slotW * 1.35);
          drawRollingTrace(ctx, samples, sx, sy, slotW, slotH, maxRange, theme.chColors[ch], useEnv);

          const statParts: string[] = [];
          if (st) {
            if (cfg.showMax) statParts.push(`Max=${formatSiValue(st.max, unit, slotW < 210 ? 1 : 2)}`);
            if (cfg.showMin) statParts.push(`Min=${formatSiValue(st.min, unit, 1)}`);
            if (cfg.showAvg) statParts.push(`Avg=${formatSiValue(st.avg, unit, 1)}`);
            if (cfg.showRms) statParts.push(`RMS=${formatSiValue(st.rms, unit, slotW < 210 ? 1 : 2)}`);
            if (cfg.showVpp) statParts.push(`${unit === 'V' ? 'Vpp' : 'P-P'}=${formatSiValue(st.vpp, unit, 1)}`);
            if (cfg.showFreq && st.freqHz > 0) statParts.push(`${formatSiValue(st.freqHz, 'Hz', 2)}`);
            if (cfg.showDuty && st.dutyPct > 0) statParts.push(`Duty ${st.dutyPct.toFixed(0)}%`);
          }

          ctx.fillStyle = theme.isDark ? 'rgba(9, 14, 23, 0.72)' : 'rgba(248, 250, 252, 0.78)';
          ctx.fillRect(sx + 2, sy + 2, Math.max(0, slotW - 4), statParts.length > 0 ? 23 : 12);

          ctx.fillStyle = theme.chColors[ch];
          ctx.font = '700 10px var(--font-mono), monospace';
          ctx.textAlign = 'left';
          ctx.fillText(
            `${src.labels[ch]} · ±${formatSiValue(maxRange, unit, 2)}${useEnv ? ' (Env)' : ''}`,
            sx + 5,
            sy + 12,
            Math.max(20, slotW - 10)
          );
          if (statParts.length > 0) {
            ctx.fillStyle = theme.textPrimary;
            ctx.font = '600 9.5px var(--font-mono), monospace';
            ctx.fillText(statParts.join(' · '), sx + 5, sy + 23, Math.max(20, slotW - 10));
          }

          ctx.restore();

          newGears.push({
            ch,
            left: Math.round(sx + 5),
            top: Math.round(sy + slotH - 25),
            label: src.labels[ch] || `CH${ch + 1}`
          });
        });
      }

      // Rolling simulation timebase footer
      const spanT = n * dt;
      ctx.fillStyle = theme.textMuted;
      ctx.font = '10px var(--font-mono), monospace';
      ctx.textAlign = 'right';
      ctx.fillText(
        `${paused ? 'PAUSED · ' : 'LIVE POLL · '}t = ${formatSiValue(src.simTime, 's', 3)} · window ${formatSiValue(spanT, 's', 2)}`,
        W - 8,
        H - 4
      );
      ctx.restore();

      const gKey = newGears.map((g) => `${g.ch}:${g.left}:${g.top}`).join('|');
      if (gKey !== gearKeyRef.current) {
        gearKeyRef.current = gKey;
        setStripGears(newGears);
      }

      const nowMs = performance.now();
      if (nowMs - lastSummaryAtRef.current >= 160) {
        lastSummaryAtRef.current = nowMs;
        setTelemetry({
          simTime: src.simTime,
          dt,
          labels: [0, 1, 2, 3].map((ch) => src.labels[ch] || `CH${ch + 1}`),
          units: [0, 1, 2, 3].map((ch) => src.units[ch] || 'V'),
          active: [0, 1, 2, 3].map((ch) => Boolean(src.active[ch])),
          ranges
        });
      }
    }, 33);

    return () => clearInterval(timer);
  }, [chConfigs, isVisible, layoutMode, paused, store, store.circuitGeneration, windowSamples]);

  const popCfg = openGearCh !== null ? chConfigs[openGearCh] : null;
  const popHasProbe = openGearCh !== null && Boolean(probes?.some((p) => p.channel === openGearCh + 1));
  const activeGear = openGearCh !== null ? stripGears.find((g) => g.ch === openGearCh) : undefined;
  const popoverLeft = Math.min(
    Math.max(8, activeGear?.left ?? 10),
    Math.max(8, (wrapRef.current?.clientWidth ?? 500) - 248)
  );
  const windowSec = Math.max(32, windowSamples) * Math.max(1e-12, telemetry.dt || store.scopeSampleDt);

  return (
    <div className="dock-body">
      <div className="dock-canvas-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} className="canvas-layer" />

        {stripGears.map((g) => (
          <button
            key={g.ch}
            type="button"
            className="scope-strip-gear"
            aria-expanded={openGearCh === g.ch}
            title={`Chart settings: ${g.label} (CH${g.ch + 1})`}
            style={{ left: g.left, top: g.top }}
            onClick={(e) => {
              e.stopPropagation();
              setOpenGearCh((prev) => (prev === g.ch ? null : g.ch));
            }}
          >
            <Settings size={12} />
          </button>
        ))}

        {openGearCh !== null && popCfg && (
          <div className="scope-strip-popover" style={{ left: popoverLeft, bottom: 32 }} onClick={(e) => e.stopPropagation()}>
            <div className="scope-popover-head">
              <span>Chart CH{openGearCh + 1}: {telemetry.labels[openGearCh]}</span>
              <button
                type="button"
                className="btn btn-ghost scope-tiny-btn"
                onClick={() => setOpenGearCh(null)}
                aria-label="Close chart settings"
              >
                <X size={12} />
              </button>
            </div>

            <div className="scope-btn-row">
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={popCfg.autoScale}
                onClick={() => updateChannel(openGearCh, { autoScale: !popCfg.autoScale })}
              >
                Auto Scale
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={popCfg.showZeroLine}
                onClick={() => updateChannel(openGearCh, { showZeroLine: !popCfg.showZeroLine })}
              >
                Zero Line
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={popCfg.visible}
                onClick={() => updateChannel(openGearCh, { visible: !popCfg.visible })}
              >
                {popCfg.visible ? 'Shown' : 'Hidden'}
              </button>
            </div>

            <div className="scope-btn-row">
              {(['auto', 'line', 'envelope'] as const).map((rm) => (
                <button
                  key={rm}
                  type="button"
                  className="btn scope-tiny-btn"
                  style={{ flex: 1, textTransform: 'capitalize' }}
                  aria-pressed={popCfg.renderMode === rm}
                  onClick={() => updateChannel(openGearCh, { renderMode: rm })}
                >
                  {rm}
                </button>
              ))}
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Max Range</span>
                <span className="mono">±{formatSiValue(popCfg.autoScale ? telemetry.ranges[openGearCh] : popCfg.maxRangeV, telemetry.units[openGearCh] || 'V', 2)}</span>
              </label>
              <input
                type="range"
                min={MIN_LOG_R}
                max={MAX_LOG_R}
                step={0.05}
                value={Math.max(MIN_LOG_R, Math.min(MAX_LOG_R, Math.log10(Math.max(0.01, popCfg.maxRangeV))))}
                onChange={(e) => updateChannel(openGearCh, { autoScale: false, maxRangeV: Number((10 ** Number(e.target.value)).toPrecision(3)) })}
              />
            </div>

            <div className="scope-btn-row">
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showMax} onClick={() => updateChannel(openGearCh, { showMax: !popCfg.showMax })}>Max</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showMin} onClick={() => updateChannel(openGearCh, { showMin: !popCfg.showMin })}>Min</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showAvg} onClick={() => updateChannel(openGearCh, { showAvg: !popCfg.showAvg })}>Avg</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showRms} onClick={() => updateChannel(openGearCh, { showRms: !popCfg.showRms })}>RMS</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showVpp} onClick={() => updateChannel(openGearCh, { showVpp: !popCfg.showVpp })}>{(telemetry.units[openGearCh] || 'V') === 'V' ? 'Vpp' : 'P-P'}</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showFreq} onClick={() => updateChannel(openGearCh, { showFreq: !popCfg.showFreq })}>Freq</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showDuty} onClick={() => updateChannel(openGearCh, { showDuty: !popCfg.showDuty })}>Duty</button>
            </div>

            <div className="scope-btn-row">
              <button
                type="button"
                className="btn scope-tiny-btn"
                style={{ flex: 1 }}
                onClick={() => updateChannel(openGearCh, defaultChartConfig())}
              >
                Reset Chart
              </button>
              {popHasProbe && onRemoveProbe && (
                <button
                  type="button"
                  className="btn btn-danger scope-tiny-btn"
                  onClick={() => {
                    onRemoveProbe(openGearCh + 1);
                    setOpenGearCh(null);
                  }}
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="dock-controls">
        <div className="scope-btn-row" aria-label="Chart Channels">
          {[0, 1, 2, 3].map((ch) => {
            const isActive = telemetry.active[ch] || Boolean(store.scopeChannelActive[ch]);
            const isShown = chConfigs[ch].visible;
            const hasProbe = Boolean(probes?.some((p) => p.channel === ch + 1));
            return (
              <button
                key={ch}
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={openGearCh === ch}
                disabled={!isActive && !hasProbe}
                title={
                  isActive || hasProbe
                    ? `${telemetry.labels[ch]} (${isShown ? 'Shown' : 'Hidden'}) — click for settings`
                    : `CH${ch + 1} inactive`
                }
                style={{
                  flex: 1,
                  opacity: isActive || hasProbe ? (isShown ? 1 : 0.48) : 0.35,
                  borderColor: openGearCh === ch ? 'var(--accent)' : undefined
                }}
                onClick={() => setOpenGearCh((prev) => (prev === ch ? null : ch))}
              >
                CH{ch + 1}
              </button>
            );
          })}
        </div>

        <div className="scope-btn-row">
          <button
            type="button"
            className="btn scope-tiny-btn"
            style={{ flex: 1 }}
            aria-pressed={paused}
            onClick={togglePause}
          >
            {paused ? <Play size={11} /> : <Pause size={11} />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            className="btn scope-tiny-btn"
            onClick={handleClear}
            title="Clear rolling chart history"
          >
            <RotateCcw size={11} />
            Clear
          </button>
        </div>

        <div className="scope-btn-row">
          {([
            ['strips', 'Strips'],
            ['stack', 'Stack'],
            ['combined', 'Combined']
          ] as const).map(([m, lbl]) => (
            <button
              key={m}
              type="button"
              className="btn scope-tiny-btn"
              style={{ flex: 1 }}
              aria-pressed={layoutMode === m}
              onClick={() => setLayoutMode(m)}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="field-group">
          <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Chart Window</span>
            <span className="mono">{formatSiValue(windowSec, 's', 2)}</span>
          </label>
          <input
            type="range"
            min={64}
            max={4096}
            step={32}
            value={windowSamples}
            onChange={(e) => setWindowSamples(Number(e.target.value))}
          />
        </div>

        <div className="scope-btn-row">
          <button type="button" className="btn scope-tiny-btn" style={{ flex: 1 }} onClick={handleExportCsv}>
            <Download size={11} />
            CSV
          </button>
          <button type="button" className="btn scope-tiny-btn" style={{ flex: 1 }} onClick={handleExportPng}>
            <ImageIcon size={11} />
            PNG
          </button>
        </div>

        <div className="scope-stats-grid mono">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Sim t:</span>
            <span>{formatSiValue(telemetry.simTime, 's', 3)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Step Δt:</span>
            <span>{formatSiValue(telemetry.dt, 's', 2)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Samples:</span>
            <span>{windowSamples} pts</span>
          </div>
        </div>
      </div>
    </div>
  );
}
