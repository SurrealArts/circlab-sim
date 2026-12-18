import { Download, Image as ImageIcon, Pause, Play, Settings, Crosshair, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readCanvasTheme } from '../../canvas/colors';
import { exportWaveformCsv, triggerDownload } from '../../engine/io/exporters';
import type { ProbeDef } from '../../engine/model/types';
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

type ViewMode = 'strips' | 'stacked' | 'overlay' | 'xy' | 'fft';
type MathMode = 'off' | 'diff' | 'add' | 'mul';
type CouplingMode = 'DC' | 'AC' | 'GND';
type AcqState = 'run' | 'hold' | 'single';

interface ChannelConfig {
  visible: boolean;
  autoScale: boolean;
  vPerDiv: number;
  offsetDiv: number;
  coupling: CouplingMode;
  invert: boolean;
  showMax: boolean;
  showMin: boolean;
  showRms: boolean;
  showFreq: boolean;
  showDuty: boolean;
}

interface StripGearAnchor {
  ch: number;
  left: number;
  top: number;
  label: string;
}

interface SnapshotData {
  channels: Float64Array[];
  active: boolean[];
  labels: string[];
  writePtr: number;
  dt: number;
}

interface ChannelStats {
  min: number;
  max: number;
  avg: number;
  rms: number;
  vpp: number;
  freqHz: number;
  dutyPct: number;
}

const VDIV_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const MIN_LOG_V = Math.log10(0.01);
const MAX_LOG_V = Math.log10(20000);

function defaultChannelConfig(): ChannelConfig {
  return {
    visible: true,
    autoScale: true,
    vPerDiv: 2,
    offsetDiv: 0,
    coupling: 'DC',
    invert: false,
    showMax: true,
    showMin: false,
    showRms: true,
    showFreq: true,
    showDuty: false
  };
}

function niceVPerDiv(peakSpan: number): number {
  const target = Math.max(0.01, peakSpan / 3.2);
  for (const s of VDIV_STEPS) {
    if (s >= target * 0.92) return s;
  }
  return 20000;
}

function sampleRing(buf: Float64Array, size: number, writePtr: number, ageBack: number): number {
  const idx = ((writePtr - 1 - ageBack) % size + size) % size;
  return buf[idx] ?? 0;
}

function analyzeSignalWindow(
  buf: Float64Array,
  size: number,
  writePtr: number,
  n: number,
  startBack: number,
  dt: number,
  cfg: ChannelConfig
): { samples: Float64Array; stats: ChannelStats } {
  const out = new Float64Array(n);
  if (cfg.coupling === 'GND') {
    return {
      samples: out,
      stats: { min: 0, max: 0, avg: 0, rms: 0, vpp: 0, freqHz: 0, dutyPct: 0 }
    };
  }

  let sum = 0;
  for (let i = 0; i < n; i++) {
    const back = startBack + (n - 1 - i);
    const v = sampleRing(buf, size, writePtr, back);
    out[i] = v;
    sum += v;
  }
  const rawMean = n > 0 ? sum / n : 0;
  const dcOffset = cfg.coupling === 'AC' ? rawMean : 0;
  const sign = cfg.invert ? -1 : 1;

  let min = Infinity;
  let max = -Infinity;
  let sum2 = 0;
  let postSum = 0;
  for (let i = 0; i < n; i++) {
    const v = (out[i] - dcOffset) * sign;
    out[i] = v;
    if (v < min) min = v;
    if (v > max) max = v;
    postSum += v;
    sum2 += v * v;
  }
  if (!Number.isFinite(min)) {
    min = 0;
    max = 0;
  }
  const avg = n > 0 ? postSum / n : 0;
  const rms = n > 0 ? Math.sqrt(sum2 / n) : 0;
  const vpp = Math.max(0, max - min);

  // Midpoint crossing detection for Frequency & Duty Cycle
  let freqHz = 0;
  let dutyPct = 0;
  if (vpp > 1e-4 && n >= 8 && dt > 0) {
    const mid = (max + min) * 0.5;
    const hyst = vpp * 0.08;
    const risingEdges: number[] = [];
    const fallingEdges: number[] = [];
    let above = out[0] >= mid;

    for (let i = 1; i < n; i++) {
      const prev = out[i - 1];
      const cur = out[i];
      if (!above && cur >= mid + hyst) {
        const frac = cur !== prev ? (mid - prev) / (cur - prev) : 0;
        risingEdges.push(i - 1 + Math.max(0, Math.min(1, frac)));
        above = true;
      } else if (above && cur <= mid - hyst) {
        const frac = cur !== prev ? (mid - prev) / (cur - prev) : 0;
        fallingEdges.push(i - 1 + Math.max(0, Math.min(1, frac)));
        above = false;
      }
    }

    if (risingEdges.length >= 2) {
      const totalSpan = risingEdges[risingEdges.length - 1] - risingEdges[0];
      const periodSamples = totalSpan / (risingEdges.length - 1);
      if (periodSamples > 1) {
        freqHz = 1 / (periodSamples * dt);
        // Duty cycle: average high time between rising and subsequent falling edge
        let highSum = 0;
        let highCnt = 0;
        for (const rIdx of risingEdges) {
          const nextFall = fallingEdges.find((f) => f > rIdx);
          if (nextFall !== undefined) {
            highSum += nextFall - rIdx;
            highCnt++;
          }
        }
        if (highCnt > 0) {
          dutyPct = Math.max(0, Math.min(100, ((highSum / highCnt) / periodSamples) * 100));
        }
      }
    }
  }

  return {
    samples: out,
    stats: { min, max, avg, rms, vpp, freqHz, dutyPct }
  };
}

function findTriggerDelay(
  buf: Float64Array,
  size: number,
  writePtr: number,
  n: number,
  baseBack: number,
  trigMode: 'free' | 'rising' | 'falling',
  level: number
): { back: number; triggered: boolean } {
  if (trigMode === 'free') return { back: baseBack, triggered: false };
  const searchLen = Math.min(size - n - 4, Math.max(64, n));
  // Anchor trigger at ~20% from left edge -> need (0.8 * n) samples newer than trigger point
  const postSamples = Math.floor(n * 0.8);
  for (let b = baseBack; b < baseBack + searchLen; b++) {
    const vCur = sampleRing(buf, size, writePtr, b + postSamples);
    const vPrev = sampleRing(buf, size, writePtr, b + postSamples + 1);
    const hit = trigMode === 'rising' ? vPrev < level && vCur >= level : vPrev > level && vCur <= level;
    if (hit) return { back: b, triggered: true };
  }
  return { back: baseBack, triggered: false };
}

function drawGraticule(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, gridCol: string, borderCol: string) {
  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < 10; i++) {
    const gx = x0 + (w * i) / 10;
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

export function ScopeCanvas({ store, externalTran, probes, onRemoveProbe }: ScopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('strips');
  const [mathMode, setMathMode] = useState<MathMode>('off');
  const [acqState, setAcqState] = useState<AcqState>('run');
  const [selectedCh, setSelectedCh] = useState<number>(0);
  const [openGearCh, setOpenGearCh] = useState<number | null>(null);
  const [chConfigs, setChConfigs] = useState<ChannelConfig[]>(() => [
    defaultChannelConfig(),
    defaultChannelConfig(),
    defaultChannelConfig(),
    defaultChannelConfig()
  ]);

  const [horizSamples, setHorizSamples] = useState(512);
  const [hPosPct, setHPosPct] = useState(0); // -80..0
  const [trigMode, setTrigMode] = useState<'free' | 'rising' | 'falling'>('free');
  const [trigSrc, setTrigSrc] = useState(0);
  const [trigPct, setTrigPct] = useState(0); // -100..+100 (% of trigger range)

  const [cursor1, setCursor1] = useState(0.25);
  const [cursor2, setCursor2] = useState(0.75);
  const dragCursorRef = useRef<1 | 2 | null>(null);

  const [stripGears, setStripGears] = useState<StripGearAnchor[]>([]);
  const gearKeyRef = useRef('');
  const lastSummaryAtRef = useRef(0);
  const frozenRef = useRef<SnapshotData | null>(null);
  const lastWindowRef = useRef<{ dt: number; times: Float64Array; series: Array<{ label: string; values: Float64Array }> } | null>(null);

  const [summary, setSummary] = useState({
    dt: 0,
    dtCursors: 0,
    dvCursors: 0,
    trigVolts: 0,
    activeFlags: [false, false, false, false],
    labels: ['CH1', 'CH2', 'CH3', 'CH4'],
    chStats: [
      { vpp: 0, rms: 0, freqHz: 0, dutyPct: 0, vPerDiv: 2 },
      { vpp: 0, rms: 0, freqHz: 0, dutyPct: 0, vPerDiv: 2 },
      { vpp: 0, rms: 0, freqHz: 0, dutyPct: 0, vPerDiv: 2 },
      { vpp: 0, rms: 0, freqHz: 0, dutyPct: 0, vPerDiv: 2 }
    ],
    fftPeakHz: 0,
    fftThd: 0
  });

  const snapshotStore = useCallback((): SnapshotData => ({
    channels: store.scopeChannels.map((buf) => new Float64Array(buf)),
    active: [...store.scopeChannelActive],
    labels: [...store.scopeChannelLabels],
    writePtr: store.scopeWritePtr,
    dt: store.scopeSampleDt
  }), [store]);

  const updateChannel = useCallback((idx: number, patch: Partial<ChannelConfig>) => {
    setChConfigs((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  }, []);

  const toggleAcqHold = useCallback(() => {
    setAcqState((prev) => {
      if (prev === 'run') {
        frozenRef.current = snapshotStore();
        return 'hold';
      }
      frozenRef.current = null;
      return 'run';
    });
  }, [snapshotStore]);

  const triggerSingleShot = useCallback(() => {
    frozenRef.current = null;
    if (trigMode === 'free') setTrigMode('rising');
    setAcqState('single');
  }, [trigMode]);

  const handleAutoSet = useCallback(() => {
    const src = acqState === 'hold' && frozenRef.current ? frozenRef.current : {
      channels: store.scopeChannels,
      active: store.scopeChannelActive,
      labels: store.scopeChannelLabels,
      writePtr: store.scopeWritePtr,
      dt: store.scopeSampleDt
    };
    const probeSpan = Math.min(2048, store.scopeSize - 16);
    let primaryFreq = 0;

    setChConfigs((prev) => prev.map((cfg, ch) => {
      if (!src.active[ch]) return cfg;
      const { stats } = analyzeSignalWindow(src.channels[ch], store.scopeSize, src.writePtr, probeSpan, 0, src.dt, {
        ...cfg,
        coupling: 'DC',
        invert: false
      });
      if (primaryFreq === 0 && stats.freqHz > 0) primaryFreq = stats.freqHz;
      const peak = Math.max(Math.abs(stats.max), Math.abs(stats.min), stats.vpp * 0.5, 0.02);
      return {
        ...cfg,
        visible: true,
        autoScale: false,
        vPerDiv: niceVPerDiv(peak * 2.1),
        offsetDiv: 0
      };
    }));

    setHPosPct(0);
    setTrigPct(0);
    if (primaryFreq > 0 && src.dt > 0) {
      const targetSamples = Math.round((3.5 / primaryFreq) / src.dt);
      setHorizSamples(Math.max(120, Math.min(4096, targetSamples)));
    } else {
      setHorizSamples(512);
    }
  }, [acqState, store]);

  const handleExportCsv = useCallback(() => {
    const snap = lastWindowRef.current;
    if (!snap || snap.series.length === 0) return;
    const csv = exportWaveformCsv(snap.times, 'time_s', snap.series);
    triggerDownload(`circlab-scope-${Date.now()}.csv`, csv, 'text/csv;charset=utf-8');
  }, []);

  const handleExportPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `circlab-scope-${Date.now()}.png`;
    a.click();
  }, []);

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

      // External SPICE transient mode
      if (externalTran && externalTran.series.length > 0 && viewMode !== 'fft') {
        const len = externalTran.times.length;
        const padL = 8;
        const padR = 8;
        const padT = 8;
        const padB = 18;
        const plotW = Math.max(20, W - padL - padR);
        const plotH = Math.max(20, H - padT - padB);
        drawGraticule(ctx, padL, padT, plotW, plotH, theme.gridLine, theme.borderStrong);

        externalTran.series.slice(0, 4).forEach((s, si) => {
          const cfg = chConfigs[si] ?? defaultChannelConfig();
          if (!cfg.visible) return;
          const vDiv = cfg.autoScale ? niceVPerDiv(s.values.reduce((m, v) => Math.max(m, Math.abs(v)), 0.05) * 2) : cfg.vPerDiv;
          const midY = padT + plotH * 0.5 - (cfg.offsetDiv * plotH) / 4;
          const pxPerV = plotH / (vDiv * 4);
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
        return;
      }

      const src = acqState === 'hold' && frozenRef.current ? frozenRef.current : {
        channels: store.scopeChannels,
        active: store.scopeChannelActive,
        labels: store.scopeChannelLabels,
        writePtr: store.scopeWritePtr,
        dt: store.scopeSampleDt
      };

      const activeChs = [0, 1, 2, 3].filter((ch) => src.active[ch] && chConfigs[ch].visible);
      const dt = Math.max(1e-12, src.dt);
      const n = Math.max(32, Math.min(horizSamples, store.scopeSize - 32));
      const baseBack = Math.max(0, Math.round((-hPosPct / 100) * (store.scopeSize - n - 32)));

      // Determine trigger delay using trigger source's effective scale
      const trigCfg = chConfigs[trigSrc] ?? chConfigs[0];
      const preStats = analyzeSignalWindow(src.channels[trigSrc], store.scopeSize, src.writePtr, n, baseBack, dt, trigCfg).stats;
      const trigSpanV = trigCfg.autoScale
        ? Math.max(0.04, Math.max(Math.abs(preStats.max), Math.abs(preStats.min)) * 1.1)
        : Math.max(0.04, trigCfg.vPerDiv * 2);
      const trigVolts = (trigPct / 100) * trigSpanV;

      const trigRes = acqState === 'hold'
        ? { back: baseBack, triggered: false }
        : findTriggerDelay(src.channels[trigSrc], store.scopeSize, src.writePtr, n, baseBack, trigMode, trigVolts);

      if (acqState === 'single' && trigRes.triggered) {
        frozenRef.current = snapshotStore();
        setAcqState('hold');
      }

      const analyzed = [0, 1, 2, 3].map((ch) => {
        if (!src.active[ch]) return null;
        return analyzeSignalWindow(src.channels[ch], store.scopeSize, src.writePtr, n, trigRes.back, dt, chConfigs[ch]);
      });

      const effectiveVDiv = [0, 1, 2, 3].map((ch) => {
        const cfg = chConfigs[ch];
        const st = analyzed[ch]?.stats;
        if (!cfg.autoScale || !st) return cfg.vPerDiv;
        const absPeak = Math.max(Math.abs(st.max), Math.abs(st.min), st.vpp * 0.5, 0.01);
        return niceVPerDiv(absPeak * 2.1);
      });

      // Math trace series if requested
      let mathValues: Float64Array | null = null;
      let mathLabel = '';
      if (mathMode !== 'off' && analyzed[0] && analyzed[1]) {
        mathValues = new Float64Array(n);
        const a = analyzed[0].samples;
        const b = analyzed[1].samples;
        mathLabel = mathMode === 'diff' ? 'CH1−CH2' : mathMode === 'add' ? 'CH1+CH2' : 'CH1×CH2';
        for (let i = 0; i < n; i++) {
          mathValues[i] = mathMode === 'diff' ? a[i] - b[i] : mathMode === 'add' ? a[i] + b[i] : a[i] * b[i];
        }
      }

      // Update export cache
      const times = new Float64Array(n);
      for (let i = 0; i < n; i++) times[i] = i * dt;
      const exportSeries = activeChs.map((ch) => ({
        label: src.labels[ch] || `CH${ch + 1}`,
        values: analyzed[ch]!.samples
      }));
      if (mathValues) exportSeries.push({ label: mathLabel, values: mathValues });
      lastWindowRef.current = { dt, times, series: exportSeries };

      let fftPeakHz = 0;
      let fftThd = 0;
      const newStripGears: StripGearAnchor[] = [];

      if (activeChs.length === 0) {
        ctx.fillStyle = theme.textMuted;
        ctx.font = '12px var(--font-sans), sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('No active scope probes visible. Click a wire with Probe tool (P) or re-enable a channel.', W / 2, H / 2);
      } else if (viewMode === 'fft') {
        const fftCh = src.active[selectedCh] ? selectedCh : activeChs[0];
        const sig = analyzed[fftCh]!.samples;
        const fftRes = computeFft(times, sig, 'hann');
        fftPeakHz = fftRes.fundamentalHz;
        fftThd = fftRes.thdPercent;

        const padL = 44;
        const padR = 12;
        const padT = 18;
        const padB = 22;
        const plotW = Math.max(40, W - padL - padR);
        const plotH = Math.max(30, H - padT - padB);
        drawGraticule(ctx, padL, padT, plotW, plotH, theme.gridLine, theme.borderStrong);

        const lenF = fftRes.freqs.length;
        const maxDb = Math.max(20, Math.ceil(fftRes.magDb.reduce((m, v) => Math.max(m, v), -80) / 20) * 20);
        const minDb = maxDb - 100;
        const nyquist = fftRes.freqs[lenF - 1] || 1;

        ctx.strokeStyle = theme.chColors[fftCh];
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 1; i < lenF; i++) {
          const x = padL + (fftRes.freqs[i] / nyquist) * plotW;
          const db = Math.max(minDb, Math.min(maxDb, fftRes.magDb[i]));
          const y = padT + ((maxDb - db) / (maxDb - minDb)) * plotH;
          if (i === 1) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.fillStyle = theme.textMuted;
        ctx.font = '10px var(--font-mono), monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${maxDb} dB`, padL - 4, padT + 9);
        ctx.fillText(`${minDb} dB`, padL - 4, padT + plotH);
        ctx.textAlign = 'left';
        ctx.fillStyle = theme.chColors[fftCh];
        ctx.fillText(
          `FFT ${src.labels[fftCh]}  |  f0 = ${fftPeakHz > 0 ? formatSiValue(fftPeakHz, 'Hz', 3) : '—'}  |  THD = ${fftThd.toFixed(1)}%  |  Nyq = ${formatSiValue(nyquist, 'Hz', 2)}`,
          padL + 6,
          12
        );
        ctx.textAlign = 'right';
        ctx.fillStyle = theme.textMuted;
        ctx.fillText(formatSiValue(nyquist, 'Hz', 2), padL + plotW, H - 5);
        ctx.textAlign = 'left';
        ctx.fillText('0 Hz', padL, H - 5);
      } else if (viewMode === 'xy' && activeChs.length >= 2) {
        const chA = activeChs[0];
        const chB = activeChs[1];
        const bufA = analyzed[chA]!.samples;
        const bufB = analyzed[chB]!.samples;
        const pxPerVA = Math.min(W, H) / (effectiveVDiv[chA] * 4);
        const pxPerVB = Math.min(W, H) / (effectiveVDiv[chB] * 4);
        drawGraticule(ctx, 8, 8, W - 16, H - 16, theme.gridLine, theme.borderStrong);

        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = W * 0.5 + bufA[i] * pxPerVA;
          const y = H * 0.5 - bufB[i] * pxPerVB;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.fillStyle = theme.textSecondary;
        ctx.font = '10.5px var(--font-mono), monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`X: ${src.labels[chA]} (${formatSiValue(effectiveVDiv[chA], 'V/div', 2)})`, 14, 22);
        ctx.fillText(`Y: ${src.labels[chB]} (${formatSiValue(effectiveVDiv[chB], 'V/div', 2)})`, 14, 35);
      } else if (viewMode === 'overlay') {
        const padL = 8;
        const padR = 8;
        const padT = 8;
        const padB = 18;
        const plotW = Math.max(20, W - padL - padR);
        const plotH = Math.max(20, H - padT - padB);
        drawGraticule(ctx, padL, padT, plotW, plotH, theme.gridLine, theme.borderStrong);

        for (const ch of activeChs) {
          const cfg = chConfigs[ch];
          const vDiv = effectiveVDiv[ch];
          const buf = analyzed[ch]!.samples;
          const midY = padT + plotH * 0.5 - (cfg.offsetDiv * plotH) / 4;
          const pxPerV = plotH / (vDiv * 4);
          ctx.strokeStyle = theme.chColors[ch];
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = padL + (i / Math.max(1, n - 1)) * plotW;
            const y = Math.max(padT, Math.min(padT + plotH, midY - buf[i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        if (mathValues) {
          const mDiv = Math.max(effectiveVDiv[0], effectiveVDiv[1]);
          const pxPerV = plotH / (mDiv * 4);
          const midY = padT + plotH * 0.5;
          ctx.strokeStyle = '#e879f9';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = padL + (i / Math.max(1, n - 1)) * plotW;
            const y = Math.max(padT, Math.min(padT + plotH, midY - mathValues[i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      } else {
        // 'strips' (side-by-side Falstad) or 'stacked' (vertical multi-lane)
        const hasMathStrip = Boolean(mathValues);
        const totalSlots = activeChs.length + (hasMathStrip ? 1 : 0);
        const stacked = viewMode === 'stacked';
        const gap = 8;
        const padT = 6;
        const padB = 18;
        const slotW = stacked ? Math.max(20, W - 16) : (W - gap * (totalSlots + 1)) / totalSlots;
        const slotH = stacked ? Math.max(28, (H - padT - padB - gap * (totalSlots - 1)) / totalSlots) : Math.max(28, H - padT - padB);

        activeChs.forEach((ch, idx) => {
          const sx = stacked ? 8 : gap + idx * (slotW + gap);
          const sy = stacked ? padT + idx * (slotH + gap) : padT;
          const cfg = chConfigs[ch];
          const an = analyzed[ch]!;
          const vDiv = effectiveVDiv[ch];

          drawGraticule(ctx, sx, sy, slotW, slotH, theme.gridLine, theme.borderStrong);

          ctx.save();
          ctx.beginPath();
          ctx.rect(sx + 1, sy + 1, Math.max(2, slotW - 2), Math.max(2, slotH - 2));
          ctx.clip();

          // Center / 0V reference line
          const midY = sy + slotH * 0.5 - (cfg.offsetDiv * slotH) / 4;
          const pxPerV = slotH / (vDiv * 4);
          ctx.strokeStyle = 'rgba(148,163,184,0.22)';
          ctx.beginPath();
          ctx.moveTo(sx, Math.max(sy, Math.min(sy + slotH, midY)));
          ctx.lineTo(sx + slotW, Math.max(sy, Math.min(sy + slotH, midY)));
          ctx.stroke();

          // Trigger level marker on trigger source strip
          if (trigMode !== 'free' && ch === trigSrc) {
            const ty = Math.max(sy + 2, Math.min(sy + slotH - 2, midY - trigVolts * pxPerV));
            ctx.save();
            ctx.strokeStyle = theme.warn;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(sx, ty);
            ctx.lineTo(sx + slotW, ty);
            ctx.stroke();
            ctx.restore();
          }

          // Waveform trace
          ctx.strokeStyle = theme.chColors[ch];
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = sx + (i / Math.max(1, n - 1)) * slotW;
            const y = Math.max(sy, Math.min(sy + slotH, midY - an.samples[i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();

          // Readout overlay (top-left of strip, clipped cleanly within slot)
          const st = an.stats;
          const badgeParts: string[] = [];
          if (cfg.showMax) badgeParts.push(`Max=${formatSiValue(st.max, 'V', slotW < 210 ? 1 : 2)}`);
          if (cfg.showMin) badgeParts.push(`Min=${formatSiValue(st.min, 'V', 1)}`);
          if (cfg.showRms) badgeParts.push(`RMS=${formatSiValue(st.rms, 'V', slotW < 210 ? 1 : 2)}`);
          if (cfg.showFreq && st.freqHz > 0) badgeParts.push(`${formatSiValue(st.freqHz, 'Hz', 2)}`);
          if (cfg.showDuty && st.dutyPct > 0) badgeParts.push(`Duty ${st.dutyPct.toFixed(0)}%`);

          const headerTxt = slotW < 215
            ? `${src.labels[ch]} · ${formatSiValue(vDiv, 'V/div', 1)}`
            : `${src.labels[ch]} (${cfg.coupling}${cfg.invert ? ' INV' : ''} · ${formatSiValue(vDiv, 'V/div', 2)})`;

          ctx.fillStyle = theme.isDark ? 'rgba(9, 14, 23, 0.72)' : 'rgba(248, 250, 252, 0.76)';
          ctx.fillRect(sx + 2, sy + 2, Math.max(0, slotW - 4), badgeParts.length > 0 ? 23 : 12);

          ctx.fillStyle = theme.chColors[ch];
          ctx.font = '700 10px var(--font-mono), monospace';
          ctx.textAlign = 'left';
          ctx.fillText(headerTxt, sx + 5, sy + 12, Math.max(20, slotW - 10));
          if (badgeParts.length > 0) {
            ctx.fillStyle = theme.textPrimary;
            ctx.font = '600 9.5px var(--font-mono), monospace';
            ctx.fillText(badgeParts.join(' · '), sx + 5, sy + 23, Math.max(20, slotW - 10));
          }

          ctx.restore();

          newStripGears.push({
            ch,
            left: Math.round(sx + 5),
            top: Math.round(sy + slotH - 25),
            label: src.labels[ch] || `CH${ch + 1}`
          });
        });

        if (mathValues) {
          const idx = activeChs.length;
          const sx = stacked ? 8 : gap + idx * (slotW + gap);
          const sy = stacked ? padT + idx * (slotH + gap) : padT;
          let mPeak = 0.02;
          for (let i = 0; i < n; i++) mPeak = Math.max(mPeak, Math.abs(mathValues[i]));
          const mDiv = niceVPerDiv(mPeak * 2.1);
          const pxPerV = slotH / (mDiv * 4);
          const midY = sy + slotH * 0.5;
          drawGraticule(ctx, sx, sy, slotW, slotH, theme.gridLine, theme.borderStrong);
          ctx.save();
          ctx.beginPath();
          ctx.rect(sx + 1, sy + 1, Math.max(2, slotW - 2), Math.max(2, slotH - 2));
          ctx.clip();
          ctx.strokeStyle = '#e879f9';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = sx + (i / Math.max(1, n - 1)) * slotW;
            const y = Math.max(sy, Math.min(sy + slotH, midY - mathValues[i] * pxPerV));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.fillStyle = '#e879f9';
          ctx.font = '700 10px var(--font-mono), monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`MATH ${mathLabel} (${formatSiValue(mDiv, 'V/div', 2)})`, sx + 5, sy + 12, Math.max(20, slotW - 10));
          ctx.restore();
        }
      }

      // Vertical cursors C1 & C2 (for time/voltage domain views)
      let dvCursors = 0;
      if (viewMode !== 'xy' && viewMode !== 'fft' && activeChs.length > 0) {
        const c1x = 8 + cursor1 * (W - 16);
        const c2x = 8 + cursor2 * (W - 16);
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(c1x, 6);
        ctx.lineTo(c1x, H - 18);
        ctx.moveTo(c2x, 6);
        ctx.lineTo(c2x, H - 18);
        ctx.stroke();
        ctx.restore();

        const drawCursorTag = (tag: string, cx: number) => {
          const tx = Math.max(18, Math.min(W - 18, cx));
          const ty = H - 30;
          ctx.fillStyle = theme.surface;
          ctx.strokeStyle = theme.accent;
          ctx.lineWidth = 1;
          ctx.fillRect(tx - 11, ty, 22, 12);
          ctx.strokeRect(tx - 11, ty, 22, 12);
          ctx.fillStyle = theme.accent;
          ctx.font = '700 9px var(--font-mono), monospace';
          ctx.textAlign = 'center';
          ctx.fillText(tag, tx, ty + 9);
        };
        drawCursorTag('C1', c1x);
        drawCursorTag('C2', c2x);

        const cCh = src.active[selectedCh] ? selectedCh : activeChs[0];
        const buf = analyzed[cCh]!.samples;
        const i1 = Math.max(0, Math.min(n - 1, Math.round(cursor1 * (n - 1))));
        const i2 = Math.max(0, Math.min(n - 1, Math.round(cursor2 * (n - 1))));
        dvCursors = (buf[i2] ?? 0) - (buf[i1] ?? 0);
      }

      // Footer timebase readout on canvas bottom (skipped in FFT mode where Nyquist occupies right tick)
      const totalSpanT = n * dt;
      if (viewMode !== 'fft') {
        ctx.fillStyle = theme.textMuted;
        ctx.font = '10px var(--font-mono), monospace';
        ctx.textAlign = 'right';
        ctx.fillText(
          `${acqState === 'hold' ? 'HOLD · ' : acqState === 'single' ? 'ARMED · ' : ''}${formatSiValue(totalSpanT / 10, 's/div', 2)} (${n} pts)`,
          W - 8,
          H - 4
        );
      }
      ctx.restore();

      // Sync gear button overlays without unnecessary React renders
      const gKey = newStripGears.map((g) => `${g.ch}:${g.left}:${g.top}`).join('|');
      if (gKey !== gearKeyRef.current) {
        gearKeyRef.current = gKey;
        setStripGears(newStripGears);
      }

      const dtCursors = Math.abs(cursor2 - cursor1) * totalSpanT;
      const nowMs = performance.now();
      if (nowMs - lastSummaryAtRef.current >= 160) {
        lastSummaryAtRef.current = nowMs;
        setSummary({
          dt,
          dtCursors,
          dvCursors,
          trigVolts,
          activeFlags: [0, 1, 2, 3].map((ch) => Boolean(src.active[ch])),
          labels: [0, 1, 2, 3].map((ch) => src.labels[ch] || `CH${ch + 1}`),
          chStats: [0, 1, 2, 3].map((ch) => {
            const st = analyzed[ch]?.stats;
            return {
              vpp: st?.vpp ?? 0,
              rms: st?.rms ?? 0,
              freqHz: st?.freqHz ?? 0,
              dutyPct: st?.dutyPct ?? 0,
              vPerDiv: effectiveVDiv[ch]
            };
          }),
          fftPeakHz,
          fftThd
        });
      }
    }, 33);

    return () => clearInterval(timer);
  }, [
    acqState,
    chConfigs,
    cursor1,
    cursor2,
    externalTran,
    hPosPct,
    horizSamples,
    mathMode,
    selectedCh,
    snapshotStore,
    store,
    trigMode,
    trigPct,
    trigSrc,
    viewMode
  ]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left - 8) / Math.max(1, rect.width - 16);
    const norm = Math.max(0, Math.min(1, relX));
    const px1 = Math.abs(norm - cursor1) * rect.width;
    const px2 = Math.abs(norm - cursor2) * rect.width;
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
    const relX = (e.clientX - rect.left - 8) / Math.max(1, rect.width - 16);
    const norm = Math.max(0, Math.min(1, relX));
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
      const next = Math.max(0.01, Math.min(20000, cfg.vPerDiv * factor));
      updateChannel(selectedCh, { autoScale: false, vPerDiv: next });
    } else {
      const factor = e.deltaY > 0 ? 1.2 : 0.83;
      setHorizSamples((prev) => Math.max(64, Math.min(4096, Math.round(prev * factor))));
    }
  };

  const selCfg = chConfigs[selectedCh];
  const selStats = summary.chStats[selectedCh];
  const vLogVal = Math.max(MIN_LOG_V, Math.min(MAX_LOG_V, Math.log10(Math.max(0.01, selCfg.vPerDiv))));
  const hSweepTime = horizSamples * Math.max(1e-12, summary.dt || store.scopeSampleDt);
  const popoverCh = openGearCh;
  const popCfg = popoverCh !== null ? chConfigs[popoverCh] : null;
  const popHasProbe = popoverCh !== null && Boolean(probes?.some((p) => p.channel === popoverCh + 1));
  const activeGear = popoverCh !== null ? stripGears.find((g) => g.ch === popoverCh) : undefined;
  const popoverLeft = Math.min(
    Math.max(8, activeGear?.left ?? 10),
    Math.max(8, (wrapRef.current?.clientWidth ?? 500) - 248)
  );

  return (
    <div className="dock-body">
      <div className="dock-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="canvas-layer"
          style={{ cursor: 'crosshair' }}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onWheel={handleCanvasWheel}
        />

        {stripGears.map((g) => (
          <button
            key={g.ch}
            type="button"
            className="scope-strip-gear"
            aria-expanded={openGearCh === g.ch}
            title={`Configure ${g.label} (CH${g.ch + 1})`}
            style={{ left: g.left, top: g.top }}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedCh(g.ch);
              setOpenGearCh((prev) => (prev === g.ch ? null : g.ch));
            }}
          >
            <Settings size={12} />
          </button>
        ))}

        {popoverCh !== null && popCfg && (
          <div className="scope-strip-popover" style={{ left: popoverLeft, bottom: 32 }} onClick={(e) => e.stopPropagation()}>
            <div className="scope-popover-head">
              <span>CH{popoverCh + 1}: {summary.labels[popoverCh]}</span>
              <button
                type="button"
                className="btn btn-ghost scope-tiny-btn"
                onClick={() => setOpenGearCh(null)}
                aria-label="Close channel settings"
              >
                <X size={12} />
              </button>
            </div>

            <div className="scope-btn-row">
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={popCfg.visible}
                onClick={() => updateChannel(popoverCh, { visible: !popCfg.visible })}
              >
                {popCfg.visible ? 'Visible' : 'Hidden'}
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={popCfg.autoScale}
                onClick={() => updateChannel(popoverCh, { autoScale: !popCfg.autoScale })}
              >
                Auto
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={popCfg.invert}
                onClick={() => updateChannel(popoverCh, { invert: !popCfg.invert })}
              >
                Invert
              </button>
            </div>

            <div className="scope-btn-row">
              {(['DC', 'AC', 'GND'] as const).map((cp) => (
                <button
                  key={cp}
                  type="button"
                  className="btn scope-tiny-btn"
                  style={{ flex: 1 }}
                  aria-pressed={popCfg.coupling === cp}
                  onClick={() => updateChannel(popoverCh, { coupling: cp })}
                >
                  {cp}
                </button>
              ))}
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Vert Scale</span>
                <span className="mono">{formatSiValue(popCfg.autoScale ? summary.chStats[popoverCh].vPerDiv : popCfg.vPerDiv, 'V/div', 2)}</span>
              </label>
              <input
                type="range"
                min={MIN_LOG_V}
                max={MAX_LOG_V}
                step={0.05}
                value={Math.max(MIN_LOG_V, Math.min(MAX_LOG_V, Math.log10(Math.max(0.01, popCfg.vPerDiv))))}
                onChange={(e) => updateChannel(popoverCh, { autoScale: false, vPerDiv: Number((10 ** Number(e.target.value)).toPrecision(3)) })}
              />
            </div>

            <div className="field-group">
              <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Y Offset</span>
                <span className="mono">{popCfg.offsetDiv.toFixed(1)} div</span>
              </label>
              <input
                type="range"
                min={-3}
                max={3}
                step={0.2}
                value={popCfg.offsetDiv}
                onChange={(e) => updateChannel(popoverCh, { offsetDiv: Number(e.target.value) })}
              />
            </div>

            <div className="scope-btn-row">
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showMax} onClick={() => updateChannel(popoverCh, { showMax: !popCfg.showMax })}>Max</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showMin} onClick={() => updateChannel(popoverCh, { showMin: !popCfg.showMin })}>Min</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showRms} onClick={() => updateChannel(popoverCh, { showRms: !popCfg.showRms })}>RMS</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showFreq} onClick={() => updateChannel(popoverCh, { showFreq: !popCfg.showFreq })}>Freq</button>
              <button type="button" className="btn scope-tiny-btn" aria-pressed={popCfg.showDuty} onClick={() => updateChannel(popoverCh, { showDuty: !popCfg.showDuty })}>Duty</button>
            </div>

            <div className="scope-btn-row">
              <button
                type="button"
                className="btn scope-tiny-btn"
                style={{ flex: 1 }}
                onClick={() => updateChannel(popoverCh, { offsetDiv: 0, autoScale: true, invert: false, coupling: 'DC' })}
              >
                Reset Ch
              </button>
              {popHasProbe && onRemoveProbe && (
                <button
                  type="button"
                  className="btn btn-danger scope-tiny-btn"
                  onClick={() => {
                    onRemoveProbe(popoverCh + 1);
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
        {/* Acquisition Bar */}
        <div className="scope-btn-row">
          <button
            type="button"
            className="btn scope-tiny-btn"
            style={{ flex: 1 }}
            aria-pressed={acqState === 'hold'}
            onClick={toggleAcqHold}
          >
            {acqState === 'hold' ? <Play size={11} /> : <Pause size={11} />}
            {acqState === 'hold' ? 'Run' : 'Hold'}
          </button>
          <button
            type="button"
            className="btn scope-tiny-btn"
            aria-pressed={acqState === 'single'}
            onClick={triggerSingleShot}
          >
            Single
          </button>
          <button
            type="button"
            className="btn scope-tiny-btn"
            onClick={handleAutoSet}
            title="Auto-range vertical scales and timebase"
          >
            <Crosshair size={11} />
            Auto
          </button>
        </div>

        {/* View Modes */}
        <div className="scope-btn-row">
          {([
            ['strips', 'Strips'],
            ['stacked', 'Stack'],
            ['overlay', 'Overlay'],
            ['xy', 'X-Y'],
            ['fft', 'FFT']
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

        {/* Channel Selector Pills */}
        <div className="scope-ch-pills">
          {[0, 1, 2, 3].map((ch) => {
            const active = summary.activeFlags[ch];
            const cfg = chConfigs[ch];
            return (
              <button
                key={ch}
                type="button"
                className={`scope-ch-pill ${selectedCh === ch ? 'selected' : ''} ${!active || !cfg.visible ? 'dim' : ''}`}
                onClick={() => setSelectedCh(ch)}
                onDoubleClick={() => updateChannel(ch, { visible: !cfg.visible })}
                title={`${summary.labels[ch]} (double-click to toggle visibility)`}
              >
                C{ch + 1}
              </button>
            );
          })}
        </div>

        {/* Selected Channel Quick Controls */}
        <div className="scope-btn-row">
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
          <button
            type="button"
            className="btn scope-tiny-btn"
            onClick={() => setOpenGearCh((p) => (p === selectedCh ? null : selectedCh))}
            title="Open selected channel popover"
          >
            <Settings size={11} />
          </button>
        </div>

        <div className="field-group">
          <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>C{selectedCh + 1} Vert</span>
            <span className="mono">{formatSiValue(selCfg.autoScale ? selStats.vPerDiv : selCfg.vPerDiv, 'V/div', 2)}</span>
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
            <span>Horiz Sweep</span>
            <span className="mono">{formatSiValue(hSweepTime / 10, 's/div', 2)}</span>
          </label>
          <input
            type="range"
            min={64}
            max={4096}
            step={16}
            value={horizSamples}
            onChange={(e) => setHorizSamples(Number(e.target.value))}
          />
        </div>

        <div className="field-group">
          <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>H-Pos Pan</span>
            <span className="mono">{hPosPct}%</span>
          </label>
          <input
            type="range"
            min={-80}
            max={0}
            step={2}
            value={hPosPct}
            onChange={(e) => setHPosPct(Number(e.target.value))}
          />
        </div>

        <div className="scope-btn-row">
          <select className="text-input" style={{ flex: 1, minWidth: 68 }} value={trigMode} onChange={(e) => setTrigMode(e.target.value as 'free' | 'rising' | 'falling')}>
            <option value="free">Free-Run</option>
            <option value="rising">Trig ↑</option>
            <option value="falling">Trig ↓</option>
          </select>
          <select className="text-input" style={{ width: 64 }} value={trigSrc} onChange={(e) => setTrigSrc(Number(e.target.value))}>
            <option value={0}>CH1</option>
            <option value={1}>CH2</option>
            <option value={2}>CH3</option>
            <option value={3}>CH4</option>
          </select>
        </div>

        <div className="field-group">
          <label className="field-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Trig Level</span>
            <span className="mono">{formatSiValue(summary.trigVolts, 'V', 2)}</span>
          </label>
          <input
            type="range"
            min={-100}
            max={100}
            step={2}
            value={trigPct}
            onChange={(e) => setTrigPct(Number(e.target.value))}
          />
        </div>

        <div className="scope-btn-row">
          <select className="text-input" style={{ flex: 1 }} value={mathMode} onChange={(e) => setMathMode(e.target.value as MathMode)}>
            <option value="off">Math: Off</option>
            <option value="diff">Math: CH1 − CH2</option>
            <option value="add">Math: CH1 + CH2</option>
            <option value="mul">Math: CH1 × CH2</option>
          </select>
          <button type="button" className="btn scope-tiny-btn" onClick={handleExportCsv} title="Export captured scope waveforms to CSV">
            <Download size={11} />
            CSV
          </button>
          <button type="button" className="btn scope-tiny-btn" onClick={handleExportPng} title="Save oscilloscope screenshot PNG">
            <ImageIcon size={11} />
            PNG
          </button>
        </div>

        <div className="scope-stats-grid mono">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>C{selectedCh + 1} Vpp: {formatSiValue(selStats.vpp, 'V', 2)}</span>
            <span>RMS: {formatSiValue(selStats.rms, 'V', 2)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>f: {selStats.freqHz > 0 ? formatSiValue(selStats.freqHz, 'Hz', 2) : '—'}</span>
            <span>Duty: {selStats.dutyPct > 0 ? `${selStats.dutyPct.toFixed(1)}%` : '—'}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Δt: {formatSiValue(summary.dtCursors, 's', 2)}</span>
            <span>1/Δt: {summary.dtCursors > 1e-12 ? formatSiValue(1 / summary.dtCursors, 'Hz', 2) : '—'}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>ΔV(C2−C1): {formatSiValue(summary.dvCursors, 'V', 2)}</span>
            {viewMode === 'fft' && <span>THD: {summary.fftThd.toFixed(1)}%</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
