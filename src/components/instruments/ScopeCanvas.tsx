import { Crosshair, Download, Image as ImageIcon, Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readCanvasTheme } from '../../canvas/colors';
import { exportWaveformCsv, triggerDownload } from '../../engine/io/exporters';
import type { ProbeDef } from '../../engine/model/types';
import {
  computeAutoScale,
  extractChronological,
  findStabilizedTrigger,
  measurePhaseDeg,
  measureWaveform,
  niceVPerDiv,
  resampleWindow,
  type CouplingMode,
  type DsoChannelStats,
  type TriggerEdge,
  type TriggerSweepMode
} from '../../engine/solver/dsoTrigger';
import { computeFft } from '../../engine/solver/fftMath';
import { formatSiValue } from '../../engine/utils/si';
import type { SimStore } from '../../store/simStore';
import type { TranWorkerOutput } from '../../workers/analysisClient';

export interface ScopeCanvasProps {
  store: SimStore;
  externalTran?: TranWorkerOutput | null;
  probes?: ProbeDef[];
  onRemoveProbe?: (channel: number) => void;
}

type DsoViewMode = 'main' | 'splitFft' | 'lanes' | 'xy';
type DsoMathMode = 'off' | 'diff' | 'add' | 'mul' | 'ddt';
type BenchSubTab = 'trig' | 'ch' | 'horiz';

interface DsoChannelConfig {
  enabled: boolean;
  autoScale: boolean;
  vPerDiv: number;
  offsetDiv: number;
  coupling: CouplingMode;
  invert: boolean;
}

interface CapturedFrame {
  samples: Float64Array[];
  active: boolean[];
  labels: string[];
  dt: number;
  trigStatus: "TRIG'D" | 'AUTO' | 'WAIT' | 'STOP';
  trigRange: [number, number];
}

const MIN_LOG_V = Math.log10(0.01);
const MAX_LOG_V = Math.log10(20000);

function defaultDsoChannel(): DsoChannelConfig {
  return {
    enabled: true,
    autoScale: true,
    vPerDiv: 2,
    offsetDiv: 0,
    coupling: 'DC',
    invert: false
  };
}

function emptyStats(): DsoChannelStats {
  return {
    min: 0, max: 0, avg: 0, rms: 0, vpp: 0,
    freqHz: 0, periodS: 0, dutyPct: 0, posWidthS: 0, riseTimeS: 0, fallTimeS: 0
  };
}

function drawKeysightGraticule(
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
  for (let i = 1; i < 10; i++) {
    const gx = x0 + (w * i) / 10;
    ctx.moveTo(gx, y0);
    ctx.lineTo(gx, y0 + h);
  }
  for (let j = 1; j < 8; j++) {
    const gy = y0 + (h * j) / 8;
    ctx.moveTo(x0, gy);
    ctx.lineTo(x0 + w, gy);
  }
  ctx.stroke();

  // Center-axis minor ticks (Keysight 5 subdivisions per division)
  const cx = x0 + w * 0.5;
  const cy = y0 + h * 0.5;
  ctx.strokeStyle = borderCol;
  ctx.beginPath();
  for (let s = 1; s < 50; s++) {
    if (s % 5 === 0) continue;
    const tx = x0 + (w * s) / 50;
    ctx.moveTo(tx, cy - 2.5);
    ctx.lineTo(tx, cy + 2.5);
  }
  for (let s = 1; s < 40; s++) {
    if (s % 5 === 0) continue;
    const ty = y0 + (h * s) / 40;
    ctx.moveTo(cx - 2.5, ty);
    ctx.lineTo(cx + 2.5, ty);
  }
  ctx.stroke();

  ctx.strokeRect(x0, y0, w, h);
}

function drawGroundMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  chNum: number,
  color: string
) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - 5);
  ctx.lineTo(x + 11, y - 5);
  ctx.lineTo(x + 16, y);
  ctx.lineTo(x + 11, y + 5);
  ctx.lineTo(x, y + 5);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#04131e';
  ctx.font = '800 8.5px var(--font-mono), monospace';
  ctx.textAlign = 'center';
  ctx.fillText(String(chNum), x + 6, y + 3);
  ctx.restore();
}

export function ScopeCanvas({ store, externalTran, probes, onRemoveProbe }: ScopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const persistCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [subTab, setSubTab] = useState<BenchSubTab>('trig');
  const [running, setRunning] = useState(true);
  const [sweepMode, setSweepMode] = useState<TriggerSweepMode>('auto');
  const [trigEdge, setTrigEdge] = useState<TriggerEdge>('rising');
  const [trigSrc, setTrigSrc] = useState<number>(0);
  const [trigLevelV, setTrigLevelV] = useState<number>(0);
  const [holdoffPct, setHoldoffPct] = useState<number>(15);
  const [hfReject, setHfReject] = useState<boolean>(false);

  const [selectedCh, setSelectedCh] = useState<number>(0);
  const [chConfigs, setChConfigs] = useState<DsoChannelConfig[]>(() => [
    defaultDsoChannel(),
    defaultDsoChannel(),
    defaultDsoChannel(),
    defaultDsoChannel()
  ]);

  const [windowSamples, setWindowSamples] = useState<number>(512);
  const [delayDiv, setDelayDiv] = useState<number>(0); // -3..+3 divisions from center (0 => T at 20% or center)
  const [viewMode, setViewMode] = useState<DsoViewMode>('main');
  const [mathMode, setMathMode] = useState<DsoMathMode>('off');
  const [persist, setPersist] = useState<boolean>(false);

  const [cursor1, setCursor1] = useState(0.25);
  const [cursor2, setCursor2] = useState(0.75);
  const dragCursorRef = useRef<1 | 2 | null>(null);

  const lastValidFrameRef = useRef<CapturedFrame | null>(null);
  const lastRenderedFrameRef = useRef<CapturedFrame | null>(null);
  const lastSummaryAtRef = useRef(0);
  const lastExportRef = useRef<{ times: Float64Array; series: Array<{ label: string; values: Float64Array }> } | null>(null);
  const trigStatsRangeRef = useRef<[number, number]>([-5, 5]);
  const persistSigRef = useRef('');

  const [summary, setSummary] = useState({
    dt: store.scopeSampleDt,
    trigStatus: 'AUTO' as CapturedFrame['trigStatus'],
    activeFlags: [false, false, false, false],
    labels: ['CH1', 'CH2', 'CH3', 'CH4'],
    vDivs: [2, 2, 2, 2],
    trigMinV: -5,
    trigMaxV: 5,
    selStats: emptyStats(),
    phaseDeg: null as number | null,
    dtCursors: 0,
    dvCursors: 0
  });

  const updateChannel = useCallback((idx: number, patch: Partial<DsoChannelConfig>) => {
    setChConfigs((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  }, []);

  const handleSingleShot = useCallback(() => {
    setSweepMode('single');
    setRunning(true);
  }, []);

  const handleSet50Pct = useCallback(() => {
    const [vMin, vMax] = trigStatsRangeRef.current;
    setTrigLevelV(Number(((vMin + vMax) * 0.5).toPrecision(3)));
  }, []);

  const handleAutoScale = useCallback(() => {
    const n = Math.min(2048, store.scopeSize - 8);
    const arrays = [0, 1, 2, 3].map((ch) =>
      store.scopeChannelActive[ch]
        ? extractChronological(store.scopeChannels[ch], store.scopeSize, store.scopeWritePtr, n, chConfigs[ch].coupling, chConfigs[ch].invert)
        : null
    );
    const res = computeAutoScale(arrays, Math.max(1e-12, store.scopeSampleDt));
    setTrigSrc(res.trigSrc);
    setTrigLevelV(Number(res.trigLevelV.toPrecision(3)));
    setWindowSamples(res.windowSamples);
    setDelayDiv(0);
    setChConfigs((prev) =>
      prev.map((cfg, ch) =>
        store.scopeChannelActive[ch]
          ? { ...cfg, enabled: true, autoScale: false, vPerDiv: res.vPerDivs[ch], offsetDiv: 0 }
          : cfg
      )
    );
  }, [chConfigs, store]);

  const handleExportCsv = useCallback(() => {
    const snap = lastExportRef.current;
    if (!snap || snap.series.length === 0) return;
    const csv = exportWaveformCsv(snap.times, 'time_s', snap.series);
    triggerDownload(`circlab-dso-${Date.now()}.csv`, csv, 'text/csv;charset=utf-8');
  }, []);

  const handleExportPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `circlab-dso-${Date.now()}.png`;
    a.click();
  }, []);

  useEffect(() => {
    if (!persist) {
      persistCanvasRef.current = null;
      persistSigRef.current = '';
    }
  }, [persist]);

  useEffect(() => {
    const timer = setInterval(() => {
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

      const padL = 22;
      const padR = 16;
      const padT = 22;
      const padB = 34;
      const plotW = Math.max(40, W - padL - padR);
      const plotH = Math.max(40, H - padT - padB);

      // External SPICE transient analysis mode
      if (externalTran && externalTran.series.length > 0 && viewMode === 'main') {
        const len = externalTran.times.length;
        drawKeysightGraticule(ctx, padL, padT, plotW, plotH, theme.gridLine, theme.borderStrong);
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL + 1, padT + 1, plotW - 2, plotH - 2);
        ctx.clip();
        externalTran.series.slice(0, 4).forEach((s, si) => {
          const cfg = chConfigs[si] ?? defaultDsoChannel();
          if (!cfg.enabled) return;
          const peak = s.values.reduce((m, v) => Math.max(m, Math.abs(v)), 0.05);
          const vDiv = cfg.autoScale ? niceVPerDiv(peak * 2.1) : cfg.vPerDiv;
          const midY = padT + plotH * 0.5 - (cfg.offsetDiv * plotH) / 8;
          const pxPerV = plotH / (vDiv * 8);
          ctx.strokeStyle = theme.chColors[si];
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (let i = 0; i < len; i++) {
            const x = padL + (i / Math.max(1, len - 1)) * plotW;
            const y = Math.max(padT, Math.min(padT + plotH, midY - s.values[i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        });
        ctx.restore();
        ctx.restore();
        return;
      }

      const dt = Math.max(1e-12, store.scopeSampleDt);
      const n = Math.max(64, Math.min(windowSamples, store.scopeSize - 32));
      const trigFrac = Math.max(0.1, Math.min(0.9, 0.2 + delayDiv / 10));
      const preSamples = Math.round(trigFrac * n);
      const postSamples = Math.max(4, n - preSamples);
      const extractCount = Math.min(store.scopeSize, Math.max(n + 64, n * 3));
      const holdoffSamples = Math.round((holdoffPct / 100) * n);

      let frame: CapturedFrame;
      const frozenSource = lastValidFrameRef.current ?? lastRenderedFrameRef.current;
      if (!running && frozenSource) {
        frame = { ...frozenSource, trigStatus: 'STOP' };
      } else {
        const trigCfg = chConfigs[trigSrc] ?? chConfigs[0];
        const rawChannels = [0, 1, 2, 3].map((ch) =>
          store.scopeChannelActive[ch]
            ? extractChronological(
                store.scopeChannels[ch],
                store.scopeSize,
                store.scopeWritePtr,
                extractCount,
                chConfigs[ch].coupling,
                chConfigs[ch].invert
              )
            : new Float64Array(extractCount)
        );

        const trigRaw = rawChannels[trigSrc];
        const trigRes = store.scopeChannelActive[trigSrc]
          ? findStabilizedTrigger(trigRaw, {
              edge: trigEdge,
              level: trigLevelV,
              preSamples,
              postSamples,
              holdoffSamples,
              hfReject
            })
          : {
              triggered: false,
              exactTrigIdx: extractCount - 1 - postSamples,
              startExact: Math.max(0, extractCount - n),
              levelV: trigLevelV,
              vMin: -5,
              vMax: 5
            };

        trigStatsRangeRef.current = [trigRes.vMin, trigRes.vMax];

        if (trigRes.triggered) {
          const aligned = [0, 1, 2, 3].map((ch) =>
            store.scopeChannelActive[ch] ? resampleWindow(rawChannels[ch], trigRes.startExact, n) : new Float64Array(n)
          );
          frame = {
            samples: aligned,
            active: [...store.scopeChannelActive],
            labels: [...store.scopeChannelLabels],
            dt,
            trigStatus: "TRIG'D",
            trigRange: [trigRes.vMin, trigRes.vMax]
          };
          lastValidFrameRef.current = frame;
          if (sweepMode === 'single') {
            setRunning(false);
          }
        } else if ((sweepMode === 'normal' || sweepMode === 'single') && lastValidFrameRef.current) {
          frame = {
            ...lastValidFrameRef.current,
            trigStatus: 'WAIT',
            trigRange: [trigRes.vMin, trigRes.vMax]
          };
        } else {
          // Auto free-run fallback (or Single waiting before first valid trigger)
          const fallbackStart = Math.max(0, extractCount - n);
          const untriggered = [0, 1, 2, 3].map((ch) =>
            store.scopeChannelActive[ch] ? resampleWindow(rawChannels[ch], fallbackStart, n) : new Float64Array(n)
          );
          frame = {
            samples: untriggered,
            active: [...store.scopeChannelActive],
            labels: [...store.scopeChannelLabels],
            dt,
            trigStatus: sweepMode === 'auto' ? (trigCfg.coupling === 'GND' ? 'AUTO' : 'AUTO') : 'WAIT',
            trigRange: [trigRes.vMin, trigRes.vMax]
          };
        }
        lastRenderedFrameRef.current = frame;
      }

      const activeChs = [0, 1, 2, 3].filter((ch) => frame.active[ch] && chConfigs[ch].enabled);
      const statsAll = [0, 1, 2, 3].map((ch) =>
        frame.active[ch] ? measureWaveform(frame.samples[ch], frame.dt) : emptyStats()
      );
      const effectiveVDiv = [0, 1, 2, 3].map((ch) => {
        const cfg = chConfigs[ch];
        if (!cfg.autoScale || !frame.active[ch]) return cfg.vPerDiv;
        const st = statsAll[ch];
        const absPeak = Math.max(Math.abs(st.max), Math.abs(st.min), st.vpp * 0.5, 0.01);
        return niceVPerDiv(absPeak * 2.1);
      });

      // Math trace
      let mathValues: Float64Array | null = null;
      let mathLabel = '';
      if (mathMode !== 'off' && frame.active[0] && (mathMode === 'ddt' || frame.active[1])) {
        mathValues = new Float64Array(n);
        const a = frame.samples[0];
        const b = frame.samples[1];
        mathLabel = mathMode === 'diff' ? 'CH1−CH2' : mathMode === 'add' ? 'CH1+CH2' : mathMode === 'mul' ? 'CH1×CH2' : 'd/dt(CH1)';
        for (let i = 0; i < n; i++) {
          if (mathMode === 'diff') mathValues[i] = a[i] - b[i];
          else if (mathMode === 'add') mathValues[i] = a[i] + b[i];
          else if (mathMode === 'mul') mathValues[i] = a[i] * b[i];
          else mathValues[i] = i === 0 ? 0 : (a[i] - a[i - 1]) * 0.1;
        }
      }

      // Export cache
      const times = new Float64Array(n);
      for (let i = 0; i < n; i++) times[i] = (i - preSamples) * frame.dt;
      const expSeries = activeChs.map((ch) => ({
        label: frame.labels[ch] || `CH${ch + 1}`,
        values: frame.samples[ch]
      }));
      if (mathValues) expSeries.push({ label: mathLabel, values: mathValues });
      lastExportRef.current = { times, series: expSeries };

      // 1. Keysight Top Bezel Bar
      ctx.fillStyle = theme.isDark ? '#0f172a' : '#e2e8f0';
      ctx.fillRect(0, 0, W, padT - 2);
      let bx = 8;
      const chipMaxRight = W > 420 ? W * 0.40 : W - 165;
      for (const ch of [0, 1, 2, 3]) {
        if (!frame.active[ch]) continue;
        const cfg = chConfigs[ch];
        const chipTxt = `${ch + 1}:${formatSiValue(effectiveVDiv[ch], 'V/', 1)}${cfg.enabled ? ` ${cfg.coupling}` : ' OFF'}`;
        ctx.font = '700 9.5px var(--font-mono), monospace';
        const cw = ctx.measureText(chipTxt).width + 8;
        if (bx + cw > chipMaxRight) break;
        ctx.fillStyle = cfg.enabled ? theme.chColors[ch] : theme.textMuted;
        ctx.textAlign = 'left';
        ctx.fillText(chipTxt, bx, 13);
        bx += cw + 4;
      }

      const timePerDiv = (n * frame.dt) / 10;
      const delaySec = -delayDiv * timePerDiv;
      ctx.fillStyle = theme.textSecondary;
      ctx.font = '600 9.5px var(--font-mono), monospace';
      ctx.textAlign = 'center';
      if (W > 420) {
        ctx.fillText(`${formatSiValue(timePerDiv, 's/div', 2)} · H:${formatSiValue(delaySec, 's', 1)}`, W * 0.54, 13);
      }

      const trigCol =
        frame.trigStatus === "TRIG'D"
          ? '#22c55e'
          : frame.trigStatus === 'STOP'
            ? '#ef4444'
            : '#eab308';
      const edgeArrow = trigEdge === 'rising' ? '↑' : trigEdge === 'falling' ? '↓' : '↕';
      ctx.fillStyle = trigCol;
      ctx.font = '800 9.5px var(--font-mono), monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${frame.trigStatus} ${edgeArrow} C${trigSrc + 1} ${formatSiValue(trigLevelV, 'V', 2)}`, W - 8, 13);

      // 2. Main Plotting Area
      let fftSubY = padT;
      let fftSubH = 0;
      const mainPlotH = viewMode === 'splitFft' ? Math.floor(plotH * 0.58) : plotH;
      if (viewMode === 'splitFft') {
        fftSubY = padT + mainPlotH + 8;
        fftSubH = Math.max(30, plotH - mainPlotH - 8);
      }

      if (activeChs.length === 0) {
        drawKeysightGraticule(ctx, padL, padT, plotW, plotH, theme.gridLine, theme.borderStrong);
        ctx.fillStyle = theme.textMuted;
        ctx.font = '12px var(--font-sans), sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('No enabled oscilloscope channels. Probe a wire or enable C1–C4.', padL + plotW * 0.5, padT + plotH * 0.5);
      } else if (viewMode === 'xy' && activeChs.length >= 2) {
        drawKeysightGraticule(ctx, padL, padT, plotW, plotH, theme.gridLine, theme.borderStrong);
        const chA = activeChs[0];
        const chB = activeChs[1];
        const bufA = frame.samples[chA];
        const bufB = frame.samples[chB];
        const pxPerVA = Math.min(plotW, plotH) / (effectiveVDiv[chA] * 8);
        const pxPerVB = Math.min(plotW, plotH) / (effectiveVDiv[chB] * 8);
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL + 1, padT + 1, plotW - 2, plotH - 2);
        ctx.clip();
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = padL + plotW * 0.5 + bufA[i] * pxPerVA;
          const y = padT + plotH * 0.5 - bufB[i] * pxPerVB;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      } else if (viewMode === 'lanes') {
        const laneCount = activeChs.length + (mathValues ? 1 : 0);
        const gap = 6;
        const laneH = Math.max(24, (plotH - gap * (laneCount - 1)) / laneCount);
        activeChs.forEach((ch, idx) => {
          const ly = padT + idx * (laneH + gap);
          const cfg = chConfigs[ch];
          const vDiv = effectiveVDiv[ch];
          const midY = ly + laneH * 0.5 - (cfg.offsetDiv * laneH) / 6;
          const pxPerV = laneH / (vDiv * 6);
          drawKeysightGraticule(ctx, padL, ly, plotW, laneH, theme.gridLine, theme.borderStrong);
          drawGroundMarker(ctx, 2, Math.max(ly + 6, Math.min(ly + laneH - 6, midY)), ch + 1, theme.chColors[ch]);

          ctx.save();
          ctx.beginPath();
          ctx.rect(padL + 1, ly + 1, plotW - 2, laneH - 2);
          ctx.clip();
          ctx.strokeStyle = theme.chColors[ch];
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = padL + (i / Math.max(1, n - 1)) * plotW;
            const y = Math.max(ly, Math.min(ly + laneH, midY - frame.samples[ch][i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.fillStyle = theme.chColors[ch];
          ctx.font = '700 9.5px var(--font-mono), monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`${frame.labels[ch]} · ${formatSiValue(vDiv, 'V/div', 1)}`, padL + 6, ly + 12);
          ctx.restore();
        });

        if (mathValues) {
          const idx = activeChs.length;
          const ly = padT + idx * (laneH + gap);
          let mPeak = 0.02;
          for (let i = 0; i < n; i++) mPeak = Math.max(mPeak, Math.abs(mathValues[i]));
          const mDiv = niceVPerDiv(mPeak * 2.1);
          const midY = ly + laneH * 0.5;
          const pxPerV = laneH / (mDiv * 6);
          drawKeysightGraticule(ctx, padL, ly, plotW, laneH, theme.gridLine, theme.borderStrong);
          ctx.save();
          ctx.beginPath();
          ctx.rect(padL + 1, ly + 1, plotW - 2, laneH - 2);
          ctx.clip();
          ctx.strokeStyle = '#e879f9';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = padL + (i / Math.max(1, n - 1)) * plotW;
            const y = Math.max(ly, Math.min(ly + laneH, midY - mathValues[i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.fillStyle = '#e879f9';
          ctx.font = '700 9.5px var(--font-mono), monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`MATH ${mathLabel} · ${formatSiValue(mDiv, 'V/div', 1)}`, padL + 6, ly + 12);
          ctx.restore();
        }

        // Top amber T▼ trigger time marker shared across all aligned lanes
        const trigX = padL + trigFrac * plotW;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(trigX - 5, padT);
        ctx.lineTo(trigX + 5, padT);
        ctx.lineTo(trigX, padT + 6);
        ctx.closePath();
        ctx.fill();
      } else {
        // 'main' or top portion of 'splitFft'
        drawKeysightGraticule(ctx, padL, padT, plotW, mainPlotH, theme.gridLine, theme.borderStrong);

        // Phosphor persistence management
        const sigKey = `${Math.round(plotW)}x${Math.round(mainPlotH)}:${viewMode}:${windowSamples}:${effectiveVDiv.join(',')}`;
        if (persist) {
          if (!persistCanvasRef.current) persistCanvasRef.current = document.createElement('canvas');
          const pCan = persistCanvasRef.current;
          const pw = Math.round(plotW * dpr);
          const ph = Math.round(mainPlotH * dpr);
          if (pCan.width !== pw || pCan.height !== ph || persistSigRef.current !== sigKey) {
            pCan.width = pw;
            pCan.height = ph;
            persistSigRef.current = sigKey;
          }
          const pCtx = pCan.getContext('2d');
          if (pCtx) {
            pCtx.save();
            pCtx.setTransform(1, 0, 0, 1, 0, 0);
            pCtx.globalCompositeOperation = 'destination-out';
            pCtx.fillStyle = 'rgba(0, 0, 0, 0.08)';
            pCtx.fillRect(0, 0, pw, ph);
            pCtx.globalCompositeOperation = 'source-over';
            pCtx.scale(dpr, dpr);
            for (const ch of activeChs) {
              const cfg = chConfigs[ch];
              const midY = mainPlotH * 0.5 - (cfg.offsetDiv * mainPlotH) / 8;
              const pxPerV = mainPlotH / (effectiveVDiv[ch] * 8);
              pCtx.strokeStyle = theme.chColors[ch];
              pCtx.globalAlpha = 0.42;
              pCtx.lineWidth = 1.4;
              pCtx.beginPath();
              for (let i = 0; i < n; i++) {
                const x = (i / Math.max(1, n - 1)) * plotW;
                const y = Math.max(0, Math.min(mainPlotH, midY - frame.samples[ch][i] * pxPerV));
                if (i === 0) pCtx.moveTo(x, y);
                else pCtx.lineTo(x, y);
              }
              pCtx.stroke();
            }
            pCtx.restore();
            ctx.drawImage(pCan, padL, padT, plotW, mainPlotH);
          }
        }

        // Ground markers on left bezel
        for (const ch of activeChs) {
          const cfg = chConfigs[ch];
          const midY = padT + mainPlotH * 0.5 - (cfg.offsetDiv * mainPlotH) / 8;
          drawGroundMarker(ctx, 2, Math.max(padT + 6, Math.min(padT + mainPlotH - 6, midY)), ch + 1, theme.chColors[ch]);
        }

        // Trigger horizontal marker ◄T & vertical T▼
        const trigX = padL + trigFrac * plotW;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(trigX - 5, padT);
        ctx.lineTo(trigX + 5, padT);
        ctx.lineTo(trigX, padT + 6);
        ctx.closePath();
        ctx.fill();

        const tCfg = chConfigs[trigSrc] ?? chConfigs[0];
        const tMidY = padT + mainPlotH * 0.5 - (tCfg.offsetDiv * mainPlotH) / 8;
        const tPxPerV = mainPlotH / (effectiveVDiv[trigSrc] * 8);
        const trigY = Math.max(padT + 2, Math.min(padT + mainPlotH - 2, tMidY - trigLevelV * tPxPerV));
        ctx.beginPath();
        ctx.moveTo(padL + plotW + 1, trigY);
        ctx.lineTo(padL + plotW + 10, trigY - 4);
        ctx.lineTo(padL + plotW + 10, trigY + 4);
        ctx.closePath();
        ctx.fill();

        // Traces clipped inside graticule
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL + 1, padT + 1, plotW - 2, mainPlotH - 2);
        ctx.clip();

        ctx.strokeStyle = 'rgba(245, 158, 11, 0.32)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, trigY);
        ctx.lineTo(padL + plotW, trigY);
        ctx.stroke();
        ctx.setLineDash([]);

        for (const ch of activeChs) {
          const cfg = chConfigs[ch];
          const vDiv = effectiveVDiv[ch];
          const midY = padT + mainPlotH * 0.5 - (cfg.offsetDiv * mainPlotH) / 8;
          const pxPerV = mainPlotH / (vDiv * 8);
          ctx.strokeStyle = theme.chColors[ch];
          ctx.lineWidth = 1.65;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = padL + (i / Math.max(1, n - 1)) * plotW;
            const y = Math.max(padT, Math.min(padT + mainPlotH, midY - frame.samples[ch][i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        if (mathValues) {
          let mPeak = 0.02;
          for (let i = 0; i < n; i++) mPeak = Math.max(mPeak, Math.abs(mathValues[i]));
          const mDiv = niceVPerDiv(mPeak * 2.1);
          const pxPerV = mainPlotH / (mDiv * 8);
          const midY = padT + mainPlotH * 0.5;
          ctx.strokeStyle = '#e879f9';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = padL + (i / Math.max(1, n - 1)) * plotW;
            const y = Math.max(padT, Math.min(padT + mainPlotH, midY - mathValues[i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        ctx.restore();

        // Split FFT bottom panel
        if (viewMode === 'splitFft' && fftSubH >= 28) {
          const fftCh = frame.active[selectedCh] ? selectedCh : activeChs[0];
          const sig = frame.samples[fftCh];
          const fftTimes = new Float64Array(n);
          for (let i = 0; i < n; i++) fftTimes[i] = i * frame.dt;
          const fftRes = computeFft(fftTimes, sig, 'hann');

          drawKeysightGraticule(ctx, padL, fftSubY, plotW, fftSubH, theme.gridLine, theme.borderStrong);
          ctx.save();
          ctx.beginPath();
          ctx.rect(padL + 1, fftSubY + 1, plotW - 2, fftSubH - 2);
          ctx.clip();

          const lenF = fftRes.freqs.length;
          const maxDb = Math.max(20, Math.ceil(fftRes.magDb.reduce((m, v) => Math.max(m, v), -80) / 20) * 20);
          const minDb = maxDb - 100;
          const nyq = fftRes.freqs[lenF - 1] || 1;
          ctx.strokeStyle = theme.chColors[fftCh];
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let i = 1; i < lenF; i++) {
            const x = padL + (fftRes.freqs[i] / nyq) * plotW;
            const db = Math.max(minDb, Math.min(maxDb, fftRes.magDb[i]));
            const y = fftSubY + ((maxDb - db) / (maxDb - minDb)) * fftSubH;
            if (i === 1) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.fillStyle = theme.chColors[fftCh];
          ctx.font = '700 9.5px var(--font-mono), monospace';
          ctx.textAlign = 'left';
          ctx.fillText(
            `FFT C${fftCh + 1} · f0=${fftRes.fundamentalHz > 0 ? formatSiValue(fftRes.fundamentalHz, 'Hz', 2) : '—'} · THD=${fftRes.thdPercent.toFixed(1)}% · Span ${formatSiValue(nyq, 'Hz', 2)}`,
            padL + 6,
            fftSubY + 11,
            plotW - 12
          );
          ctx.restore();
        }
      }

      // 3. Cursors X1 / X2 (in time-domain views)
      let dvCursors = 0;
      const cursorH = viewMode === 'splitFft' ? mainPlotH : plotH;
      if (viewMode !== 'xy' && activeChs.length > 0) {
        const c1x = padL + cursor1 * plotW;
        const c2x = padL + cursor2 * plotW;
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(c1x, padT);
        ctx.lineTo(c1x, padT + cursorH);
        ctx.moveTo(c2x, padT);
        ctx.lineTo(c2x, padT + cursorH);
        ctx.stroke();
        ctx.restore();

        for (const [tag, cx] of [['X1', c1x], ['X2', c2x]] as const) {
          const tx = Math.max(padL + 12, Math.min(padL + plotW - 12, cx));
          const ty = padT + cursorH - 14;
          ctx.fillStyle = theme.surface;
          ctx.strokeStyle = theme.accent;
          ctx.lineWidth = 1;
          ctx.fillRect(tx - 11, ty, 22, 12);
          ctx.strokeRect(tx - 11, ty, 22, 12);
          ctx.fillStyle = theme.accent;
          ctx.font = '700 8.5px var(--font-mono), monospace';
          ctx.textAlign = 'center';
          ctx.fillText(tag, tx, ty + 9);
        }

        const cCh = frame.active[selectedCh] ? selectedCh : activeChs[0];
        const buf = frame.samples[cCh];
        const i1 = Math.max(0, Math.min(n - 1, Math.round(cursor1 * (n - 1))));
        const i2 = Math.max(0, Math.min(n - 1, Math.round(cursor2 * (n - 1))));
        dvCursors = (buf[i2] ?? 0) - (buf[i1] ?? 0);
      }

      // 4. Bottom Live Measurement Tray
      const selChIdx = frame.active[selectedCh] ? selectedCh : (activeChs[0] ?? 0);
      const st = statsAll[selChIdx];
      const phaseDeg = frame.active[0] && frame.active[1] ? measurePhaseDeg(frame.samples[0], frame.samples[1], frame.dt) : null;
      const dtCursors = Math.abs(cursor2 - cursor1) * n * frame.dt;

      const trayRow1 = [
        `C${selChIdx + 1} Freq:${st.freqHz > 0 ? formatSiValue(st.freqHz, 'Hz', 2) : '—'}`,
        `T:${st.periodS > 0 ? formatSiValue(st.periodS, 's', 2) : '—'}`,
        `Vpp:${formatSiValue(st.vpp, 'V', 2)}`,
        `RMS:${formatSiValue(st.rms, 'V', 2)}`,
        `Duty:${st.dutyPct > 0 ? `${st.dutyPct.toFixed(1)}%` : '—'}`,
        `Rise:${st.riseTimeS > 0 ? formatSiValue(st.riseTimeS, 's', 2) : '—'}`
      ].join(' · ');

      const trayRow2 = [
        phaseDeg !== null ? `Phase(1→2):${phaseDeg.toFixed(1)}°` : 'Phase:—',
        `ΔX:${formatSiValue(dtCursors, 's', 2)}`,
        `1/ΔX:${dtCursors > 1e-12 ? formatSiValue(1 / dtCursors, 'Hz', 2) : '—'}`,
        `ΔY:${formatSiValue(dvCursors, 'V', 2)}`
      ].join(' · ');

      ctx.fillStyle = theme.textPrimary;
      ctx.font = '600 9.5px var(--font-mono), monospace';
      ctx.textAlign = 'left';
      ctx.fillText(trayRow1, padL, H - 18, Math.max(40, W - padL - 8));
      ctx.fillStyle = theme.textSecondary;
      ctx.fillText(trayRow2, padL, H - 6, Math.max(40, W - padL - 8));

      ctx.restore();

      const nowMs = performance.now();
      if (nowMs - lastSummaryAtRef.current >= 160) {
        lastSummaryAtRef.current = nowMs;
        setSummary({
          dt: frame.dt,
          trigStatus: frame.trigStatus,
          activeFlags: frame.active,
          labels: frame.labels,
          vDivs: effectiveVDiv,
          trigMinV: frame.trigRange[0],
          trigMaxV: frame.trigRange[1],
          selStats: st,
          phaseDeg,
          dtCursors,
          dvCursors
        });
      }
    }, 33);

    return () => clearInterval(timer);
  }, [
    chConfigs,
    cursor1,
    cursor2,
    delayDiv,
    externalTran,
    hfReject,
    holdoffPct,
    mathMode,
    persist,
    running,
    selectedCh,
    store,
    sweepMode,
    trigEdge,
    trigLevelV,
    trigSrc,
    viewMode,
    windowSamples
  ]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const plotW = Math.max(40, rect.width - 38);
    const norm = Math.max(0, Math.min(1, (e.clientX - rect.left - 22) / plotW));
    const px1 = Math.abs(norm - cursor1) * plotW;
    const px2 = Math.abs(norm - cursor2) * plotW;
    if (px1 <= 12 || px1 <= px2) {
      dragCursorRef.current = 1;
      setCursor1(norm);
    } else {
      dragCursorRef.current = 2;
      setCursor2(norm);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const which = dragCursorRef.current;
    if (!which) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const plotW = Math.max(40, rect.width - 38);
    const norm = Math.max(0, Math.min(1, (e.clientX - rect.left - 22) / plotW));
    if (which === 1) setCursor1(norm);
    else setCursor2(norm);
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragCursorRef.current) {
      dragCursorRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if not captured
      }
    }
  };

  const handleCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.shiftKey) {
      const cfg = chConfigs[selectedCh];
      const factor = e.deltaY > 0 ? 1.25 : 0.8;
      updateChannel(selectedCh, {
        autoScale: false,
        vPerDiv: Math.max(0.01, Math.min(20000, cfg.vPerDiv * factor))
      });
    } else {
      const factor = e.deltaY > 0 ? 1.2 : 0.83;
      setWindowSamples((prev) => Math.max(64, Math.min(2048, Math.round(prev * factor))));
    }
  };

  const selCfg = chConfigs[selectedCh];
  const selVDiv = selCfg.autoScale ? summary.vDivs[selectedCh] : selCfg.vPerDiv;
  const vLogVal = Math.max(MIN_LOG_V, Math.min(MAX_LOG_V, Math.log10(Math.max(0.01, selVDiv))));
  const trigVDiv = chConfigs[trigSrc].autoScale ? summary.vDivs[trigSrc] : chConfigs[trigSrc].vPerDiv;
  const trigRangeHalf = Math.max(
    trigVDiv * 4,
    Math.abs(summary.trigMaxV) * 1.15,
    Math.abs(summary.trigMinV) * 1.15,
    Math.abs(trigLevelV) * 1.15,
    0.5
  );
  const timePerDivS = (Math.max(64, windowSamples) * Math.max(1e-12, summary.dt || store.scopeSampleDt)) / 10;
  const hasSelectedProbe = Boolean(probes?.some((p) => p.channel === selectedCh + 1));

  return (
    <div className="dock-body">
      <div className="dock-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="canvas-layer"
          style={{ cursor: 'crosshair' }}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onWheel={handleCanvasWheel}
        />
      </div>

      <div className="dock-controls">
        {/* Always-visible DSO Acquisition Transport */}
        <div className="scope-btn-row">
          <button
            type="button"
            className="btn scope-tiny-btn"
            style={{ flex: 1 }}
            aria-pressed={!running}
            onClick={() => {
              setSweepMode((m) => (m === 'single' ? 'auto' : m));
              setRunning((v) => !v);
            }}
          >
            {running ? <Pause size={11} /> : <Play size={11} />}
            {running ? 'Stop' : 'Run'}
          </button>
          <button
            type="button"
            className="btn scope-tiny-btn"
            aria-pressed={sweepMode === 'single'}
            onClick={handleSingleShot}
          >
            Single
          </button>
          <button
            type="button"
            className="btn scope-tiny-btn"
            onClick={handleAutoScale}
            title="Keysight AutoScale: lock trigger, 50% level, ~3 periods & V/div"
          >
            <Crosshair size={11} />
            AutoScale
          </button>
        </div>

        {/* 3 Zero-Scroll Bench Sub-Tabs */}
        <div className="dso-subtabs" role="tablist">
          {([
            ['trig', 'Trig'],
            ['ch', 'Ch'],
            ['horiz', 'Horiz']
          ] as const).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subTab === id}
              className={`dso-subtab ${subTab === id ? 'active' : ''}`}
              onClick={() => setSubTab(id)}
            >
              {lbl}
            </button>
          ))}
        </div>

        {subTab === 'trig' && (
          <>
            <div className="scope-btn-row">
              {(['auto', 'normal'] as const).map((sm) => (
                <button
                  key={sm}
                  type="button"
                  className="btn scope-tiny-btn"
                  style={{ flex: 1, textTransform: 'capitalize' }}
                  aria-pressed={sweepMode === sm}
                  onClick={() => {
                    setSweepMode(sm);
                    if (!running) setRunning(true);
                  }}
                >
                  {sm}
                </button>
              ))}
              {([
                ['rising', '↑'],
                ['falling', '↓'],
                ['either', '↕']
              ] as const).map(([ed, sym]) => (
                <button
                  key={ed}
                  type="button"
                  className="btn scope-tiny-btn"
                  aria-pressed={trigEdge === ed}
                  onClick={() => setTrigEdge(ed)}
                  title={`Trigger edge: ${ed}`}
                >
                  {sym}
                </button>
              ))}
            </div>

            <div className="scope-btn-row">
              <select
                className="text-input"
                style={{ flex: 1 }}
                value={trigSrc}
                onChange={(e) => setTrigSrc(Number(e.target.value))}
              >
                <option value={0}>Src: CH1</option>
                <option value={1}>Src: CH2</option>
                <option value={2}>Src: CH3</option>
                <option value={3}>Src: CH4</option>
              </select>
              <button
                type="button"
                className="btn scope-tiny-btn"
                onClick={handleSet50Pct}
                title="Set trigger level to 50% midpoint of signal"
              >
                50%
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={hfReject}
                onClick={() => setHfReject((v) => !v)}
                title="Enable 5-tap HF Reject trigger filter"
              >
                HF Rej
              </button>
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Trig Level</span>
                <span className="mono">{formatSiValue(trigLevelV, 'V', 2)}</span>
              </label>
              <input
                type="range"
                min={-trigRangeHalf}
                max={trigRangeHalf}
                step={trigRangeHalf / 80}
                value={Math.max(-trigRangeHalf, Math.min(trigRangeHalf, trigLevelV))}
                onChange={(e) => setTrigLevelV(Number(Number(e.target.value).toPrecision(3)))}
              />
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Holdoff</span>
                <span className="mono">{holdoffPct}% ({formatSiValue((holdoffPct / 100) * timePerDivS * 10, 's', 2)})</span>
              </label>
              <input
                type="range"
                min={0}
                max={100}
                step={2}
                value={holdoffPct}
                onChange={(e) => setHoldoffPct(Number(e.target.value))}
              />
            </div>
          </>
        )}

        {subTab === 'ch' && (
          <>
            <div className="scope-ch-pills">
              {[0, 1, 2, 3].map((ch) => (
                <button
                  key={ch}
                  type="button"
                  className={`scope-ch-pill ${selectedCh === ch ? 'selected' : ''} ${!summary.activeFlags[ch] || !chConfigs[ch].enabled ? 'dim' : ''}`}
                  onClick={() => setSelectedCh(ch)}
                  title={summary.labels[ch]}
                >
                  C{ch + 1}
                </button>
              ))}
            </div>

            <div className="scope-btn-row">
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={selCfg.enabled}
                onClick={() => updateChannel(selectedCh, { enabled: !selCfg.enabled })}
              >
                {selCfg.enabled ? 'On' : 'Off'}
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={selCfg.autoScale}
                onClick={() => updateChannel(selectedCh, { autoScale: !selCfg.autoScale })}
              >
                Auto
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                onClick={() => updateChannel(selectedCh, { coupling: selCfg.coupling === 'DC' ? 'AC' : selCfg.coupling === 'AC' ? 'GND' : 'DC' })}
              >
                {selCfg.coupling}
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={selCfg.invert}
                onClick={() => updateChannel(selectedCh, { invert: !selCfg.invert })}
              >
                Inv
              </button>
              {hasSelectedProbe && onRemoveProbe && (
                <button
                  type="button"
                  className="btn btn-danger scope-tiny-btn"
                  onClick={() => onRemoveProbe(selectedCh + 1)}
                  title="Remove probe from schematic"
                >
                  Del
                </button>
              )}
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>C{selectedCh + 1} Scale</span>
                <span className="mono">{formatSiValue(selVDiv, 'V/div', 2)}</span>
              </label>
              <input
                type="range"
                min={MIN_LOG_V}
                max={MAX_LOG_V}
                step={0.05}
                value={vLogVal}
                onChange={(e) => updateChannel(selectedCh, { autoScale: false, vPerDiv: Number((10 ** Number(e.target.value)).toPrecision(3)) })}
              />
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Y-Pos Offset</span>
                <span className="mono">{selCfg.offsetDiv.toFixed(1)} div</span>
              </label>
              <input
                type="range"
                min={-4}
                max={4}
                step={0.2}
                value={selCfg.offsetDiv}
                onChange={(e) => updateChannel(selectedCh, { offsetDiv: Number(e.target.value) })}
              />
            </div>
          </>
        )}

        {subTab === 'horiz' && (
          <>
            <div className="scope-btn-row">
              {([
                ['main', 'Main'],
                ['splitFft', 'Split FFT'],
                ['lanes', 'Lanes'],
                ['xy', 'X-Y']
              ] as const).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  className="btn scope-tiny-btn"
                  style={{ flex: 1 }}
                  aria-pressed={viewMode === m}
                  onClick={() => setViewMode(m)}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Timebase</span>
                <span className="mono">{formatSiValue(timePerDivS, 's/div', 2)}</span>
              </label>
              <input
                type="range"
                min={64}
                max={2048}
                step={16}
                value={windowSamples}
                onChange={(e) => setWindowSamples(Number(e.target.value))}
              />
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>H-Delay (T▼)</span>
                <span className="mono">{delayDiv.toFixed(1)} div</span>
              </label>
              <input
                type="range"
                min={-3}
                max={3}
                step={0.2}
                value={delayDiv}
                onChange={(e) => setDelayDiv(Number(e.target.value))}
              />
            </div>

            <div className="scope-btn-row">
              <select className="text-input" style={{ flex: 1 }} value={mathMode} onChange={(e) => setMathMode(e.target.value as DsoMathMode)}>
                <option value="off">Math: Off</option>
                <option value="diff">Math: CH1 − CH2</option>
                <option value="add">Math: CH1 + CH2</option>
                <option value="mul">Math: CH1 × CH2</option>
                <option value="ddt">Math: d/dt(CH1)</option>
              </select>
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={persist}
                onClick={() => setPersist((v) => !v)}
              >
                Persist
              </button>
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
          </>
        )}
      </div>
    </div>
  );
}
