import { Crosshair, Download, Image as ImageIcon, Pause, Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readCanvasTheme } from '../../canvas/colors';
import { exportWaveformCsv, triggerDownload } from '../../engine/io/exporters';
import type { CircuitDocument, ProbeDef } from '../../engine/model/types';
import {
  computeBenchAutoSet,
  extractTimestampsChronological,
  extractValidChronological,
  findStabilizedTrigger,
  measurePhaseDeg,
  measureWaveform,
  niceVPerDiv,
  resampleTimeWindow,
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
  doc?: CircuitDocument;
  store: SimStore;
  externalTran?: TranWorkerOutput | null;
  probes?: ProbeDef[];
  onRemoveProbe?: (channel: number) => void;
  onSimRateChange?: (rate: number) => void;
  isVisible?: boolean;
}

type DsoViewMode = 'main' | 'splitFft' | 'lanes' | 'xy';
type DsoMathMode = 'off' | 'diff' | 'add' | 'mul' | 'ddt';
type BenchSubTab = 'trig' | 'ch' | 'horiz';
type DragTarget = 'trigLevel' | 'delay' | 'cursor1' | 'cursor2' | null;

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
  units: string[];
  dt: number;
  trigStatus: "TRIG'D" | 'AUTO' | 'WAIT' | 'STOP';
  trigRange: [number, number];
  isExternalTran?: boolean;
  windowLen: number;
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

function formatAxisUnit(val: number, unit: string, suffix: string, sig = 2): string {
  return formatSiValue(val, `${unit}${suffix}`, sig);
}

export function ScopeCanvas({
  doc,
  store,
  externalTran,
  probes,
  onRemoveProbe,
  onSimRateChange,
  isVisible = true
}: ScopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const persistCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [subTab, setSubTab] = useState<BenchSubTab>('trig');
  const [running, setRunning] = useState(true);
  const [sweepMode, setSweepMode] = useState<TriggerSweepMode>('auto');
  const [trigEdge, setTrigEdge] = useState<TriggerEdge>('rising');
  const [trigSrc, setTrigSrc] = useState<number>(0);
  const [trigLevelV, setTrigLevelV] = useState<number>(0);
  const [holdoffPct, setHoldoffPct] = useState<number>(5);
  const [hfReject, setHfReject] = useState<boolean>(false);

  const [selectedCh, setSelectedCh] = useState<number>(0);
  const [chConfigs, setChConfigs] = useState<DsoChannelConfig[]>(() => [
    defaultDsoChannel(),
    defaultDsoChannel(),
    defaultDsoChannel(),
    defaultDsoChannel()
  ]);

  const [windowSamples, setWindowSamples] = useState<number>(512);
  const [delayDiv, setDelayDiv] = useState<number>(0); // -4..+4 div relative to center (0 => T▼ at 50%)
  const [viewMode, setViewMode] = useState<DsoViewMode>('main');
  const [mathMode, setMathMode] = useState<DsoMathMode>('off');
  const [persist, setPersist] = useState<boolean>(false);
  const [showCursors, setShowCursors] = useState<boolean>(false);
  const [showSpiceTran, setShowSpiceTran] = useState<boolean>(true);

  const [cursor1, setCursor1] = useState(0.25);
  const [cursor2, setCursor2] = useState(0.75);
  const dragTargetRef = useRef<DragTarget>(null);
  const dragMetaRef = useRef<{ trigY: number; trigX: number; trigMidY: number; trigPxPerV: number; plotW: number; plotH: number; padL: number; padT: number }>({
    trigY: 120,
    trigX: 200,
    trigMidY: 120,
    trigPxPerV: 10,
    plotW: 400,
    plotH: 200,
    padL: 22,
    padT: 22
  });
  const trigSliderDragRangeRef = useRef<number | null>(null);

  const lastValidFrameRef = useRef<CapturedFrame | null>(null);
  const lastRenderedFrameRef = useRef<CapturedFrame | null>(null);
  const lastSummaryAtRef = useRef(0);
  const lastExportRef = useRef<{ times: Float64Array; series: Array<{ label: string; values: Float64Array }> } | null>(null);
  const trigStatsRangeRef = useRef<[number, number]>([-5, 5]);
  const persistSigRef = useRef('');
  const lastGenRef = useRef<number>(store.circuitGeneration);
  const pendingAutoSetGenRef = useRef<number | null>(store.circuitGeneration);
  const autoSetTimerRef = useRef<number | null>(null);
  const singleArmTotalRef = useRef<number | null>(null);
  const lastTrigTimeRef = useRef<number | null>(null);

  const [summary, setSummary] = useState({
    dt: store.scopeSampleDt,
    trigStatus: 'AUTO' as CapturedFrame['trigStatus'],
    activeFlags: [false, false, false, false],
    labels: ['CH1', 'CH2', 'CH3', 'CH4'],
    units: ['V', 'V', 'V', 'V'],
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

  const runAutoSet = useCallback((allowRateChange: boolean) => {
    const valid = store.scopeSampleCount;
    if (valid < 4 && !doc) return;
    const n = Math.min(store.scopeSize, Math.max(4, valid));
    const times = valid >= 4 ? extractTimestampsChronological(store.scopeTimes, store.scopeSize, store.scopeWritePtr, valid, n) : new Float64Array(0);
    let dt = Math.max(1e-12, store.scopeSampleDt);
    if (times.length >= 2 && times[times.length - 1] > times[0]) {
      dt = Math.max(1e-12, (times[times.length - 1] - times[0]) / (times.length - 1));
    }

    // Measure DC-coupled raw arrays so computeBenchAutoSet can decide AC vs DC coupling
    const arrays = [0, 1, 2, 3].map((ch) =>
      store.scopeChannelActive[ch] && valid >= 4
        ? extractValidChronological(store.scopeChannels[ch], store.scopeSize, store.scopeWritePtr, valid, n, 'DC', chConfigs[ch].invert)
        : null
    );
    const res = computeBenchAutoSet(arrays, dt, doc);

    setRunning(true);
    setSweepMode('auto');
    setTrigEdge('rising');
    setDelayDiv(0);
    setHoldoffPct(5);
    setHfReject(false);
    setTrigSrc(res.trigSrc);
    setTrigLevelV(res.trigLevelV);
    setWindowSamples(res.windowSamples);
    singleArmTotalRef.current = null;
    lastTrigTimeRef.current = null;

    setChConfigs((prev) =>
      prev.map((cfg, ch) => {
        if (!store.scopeChannelActive[ch]) return cfg;
        const c = res.channels[ch];
        return {
          ...cfg,
          enabled: true,
          autoScale: false,
          vPerDiv: c.vPerDiv,
          offsetDiv: c.offsetDiv,
          coupling: c.coupling
        };
      })
    );

    if (allowRateChange && res.suggestedSimRate !== undefined && onSimRateChange) {
      onSimRateChange(res.suggestedSimRate);
      if (autoSetTimerRef.current !== null) window.clearTimeout(autoSetTimerRef.current);
      autoSetTimerRef.current = window.setTimeout(() => {
        autoSetTimerRef.current = null;
        // Refine vertical/trigger/window once fresh samples arrive, without altering simRate again
        const v2 = store.scopeSampleCount;
        if (v2 < 8) return;
        const n2 = Math.min(store.scopeSize, v2);
        const t2 = extractTimestampsChronological(store.scopeTimes, store.scopeSize, store.scopeWritePtr, v2, n2);
        const dt2 = t2.length >= 2 && t2[t2.length - 1] > t2[0]
          ? Math.max(1e-12, (t2[t2.length - 1] - t2[0]) / (t2.length - 1))
          : Math.max(1e-12, store.scopeSampleDt);
        const arr2 = [0, 1, 2, 3].map((ch) =>
          store.scopeChannelActive[ch]
            ? extractValidChronological(store.scopeChannels[ch], store.scopeSize, store.scopeWritePtr, v2, n2, 'DC', chConfigs[ch].invert)
            : null
        );
        const r2 = computeBenchAutoSet(arr2, dt2, undefined);
        setTrigSrc(r2.trigSrc);
        setTrigLevelV(r2.trigLevelV);
        setWindowSamples(r2.windowSamples);
        setChConfigs((prev) =>
          prev.map((cfg, ch) => {
            if (!store.scopeChannelActive[ch]) return cfg;
            const c = r2.channels[ch];
            return { ...cfg, enabled: true, autoScale: false, vPerDiv: c.vPerDiv, offsetDiv: c.offsetDiv, coupling: c.coupling };
          })
        );
      }, 280);
    }
  }, [chConfigs, doc, onSimRateChange, store]);

  const handleAutoSet = useCallback(() => {
    runAutoSet(true);
  }, [runAutoSet]);

  const handleSingleShot = useCallback(() => {
    singleArmTotalRef.current = store.scopeTotalSamples;
    lastTrigTimeRef.current = null;
    setSweepMode('single');
    setRunning(true);
  }, [store]);

  const handleSet50Pct = useCallback(() => {
    const [vMin, vMax] = trigStatsRangeRef.current;
    setTrigLevelV(Number(((vMin + vMax) * 0.5).toPrecision(3)));
  }, []);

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
    return () => {
      if (autoSetTimerRef.current !== null) window.clearTimeout(autoSetTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!persist) {
      persistCanvasRef.current = null;
      persistSigRef.current = '';
    }
  }, [persist]);

  // Reset stale captures on circuit load/reset and queue one-shot AutoSet
  useEffect(() => {
    if (externalTran && externalTran.series.length > 0) {
      setShowSpiceTran(true);
    }
  }, [externalTran]);

  useEffect(() => {
    const timer = setInterval(() => {
      // Detect circuit generation changes even when hidden
      if (store.circuitGeneration !== lastGenRef.current) {
        lastGenRef.current = store.circuitGeneration;
        lastValidFrameRef.current = null;
        lastRenderedFrameRef.current = null;
        lastTrigTimeRef.current = null;
        singleArmTotalRef.current = null;
        persistCanvasRef.current = null;
        persistSigRef.current = '';
        pendingAutoSetGenRef.current = store.circuitGeneration;
        setRunning(true);
        setSweepMode('auto');
      }

      if (!isVisible) return;

      // Auto-run one-shot AutoSet after new circuit settles with enough samples
      if (pendingAutoSetGenRef.current === store.circuitGeneration && store.scopeSampleCount >= 96) {
        pendingAutoSetGenRef.current = null;
        runAutoSet(true);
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

      const padL = 22;
      const padR = 16;
      const padT = 22;
      const padB = 34;
      const plotW = Math.max(40, W - padL - padR);
      const plotH = Math.max(40, H - padT - padB);

      const trigFrac = Math.max(0.05, Math.min(0.95, 0.5 + delayDiv / 10));
      let n = Math.max(64, Math.min(windowSamples, store.scopeSize - 32));
      let preSamples = Math.round(trigFrac * n);

      let frame: CapturedFrame;

      // Unified SPICE .tran capture rendering path
      if (externalTran && externalTran.series.length > 0 && showSpiceTran) {
        const tLen = externalTran.times.length;
        const tStart = externalTran.times[0] ?? 0;
        const tEnd = externalTran.times[tLen - 1] ?? 1e-3;
        const outLen = Math.max(64, Math.min(2048, tLen));
        const tranDt = outLen > 1 ? Math.max(1e-12, (tEnd - tStart) / (outLen - 1)) : 1e-5;
        const samples = [0, 1, 2, 3].map((ch) => {
          const s = externalTran.series[ch];
          if (!s) return new Float64Array(outLen);
          const resampled = resampleTimeWindow(externalTran.times, s.values, tStart, tEnd, outLen);
          if (chConfigs[ch].coupling === 'GND') resampled.fill(0);
          else if (chConfigs[ch].coupling === 'AC') {
            let sum = 0;
            for (let i = 0; i < outLen; i++) sum += resampled[i];
            const mean = sum / outLen;
            for (let i = 0; i < outLen; i++) resampled[i] -= mean;
          }
          if (chConfigs[ch].invert) {
            for (let i = 0; i < outLen; i++) resampled[i] = -resampled[i];
          }
          return resampled;
        });
        n = outLen;
        preSamples = 0;
        frame = {
          samples,
          active: [0, 1, 2, 3].map((ch) => ch < externalTran.series.length),
          labels: [0, 1, 2, 3].map((ch) => externalTran.series[ch]?.label ?? `CH${ch + 1}`),
          units: ['V', 'V', 'V', 'V'],
          dt: tranDt,
          trigStatus: 'STOP',
          trigRange: [-5, 5],
          isExternalTran: true,
          windowLen: outLen
        };
      } else {
        const validCount = store.scopeSampleCount;
        const frozenSource = lastValidFrameRef.current ?? lastRenderedFrameRef.current;

        if (!running && frozenSource && !frozenSource.isExternalTran) {
          frame = { ...frozenSource, trigStatus: 'STOP' };
          n = frame.windowLen;
          preSamples = Math.round(trigFrac * n);
        } else if (validCount < 4) {
          frame = {
            samples: [new Float64Array(n), new Float64Array(n), new Float64Array(n), new Float64Array(n)],
            active: [...store.scopeChannelActive],
            labels: [...store.scopeChannelLabels],
            units: [...store.scopeChannelUnits],
            dt: Math.max(1e-12, store.scopeSampleDt),
            trigStatus: 'WAIT',
            trigRange: [-5, 5],
            windowLen: n
          };
        } else {
          const postSamples = Math.max(4, n - preSamples);
          const extractMax = Math.min(store.scopeSize, validCount, Math.max(n + 64, n * 3));
          const timesRaw = extractTimestampsChronological(store.scopeTimes, store.scopeSize, store.scopeWritePtr, validCount, extractMax);

          // Check whether buffer timestamps are non-uniform (e.g. Speed changed or solver halved dt)
          let dtMin = Infinity;
          let dtMax = 0;
          for (let i = 1; i < timesRaw.length; i++) {
            const d = timesRaw[i] - timesRaw[i - 1];
            if (d > 0) {
              if (d < dtMin) dtMin = d;
              if (d > dtMax) dtMax = d;
            }
          }
          const isNonUniform = Number.isFinite(dtMin) && dtMax > dtMin * 1.05 && timesRaw[timesRaw.length - 1] > timesRaw[0];
          let dt = Math.max(1e-12, store.scopeSampleDt);

          let rawChannels: Float64Array[];
          let bufLen = extractMax;
          let bufTimes: Float64Array;

          if (isNonUniform) {
            const tEnd = timesRaw[timesRaw.length - 1];
            const tStart = timesRaw[0];
            const totalSpan = Math.max(1e-12, tEnd - tStart);
            bufLen = Math.min(store.scopeSize, Math.max(n, extractMax));
            dt = totalSpan / Math.max(1, bufLen - 1);
            bufTimes = new Float64Array(bufLen);
            for (let i = 0; i < bufLen; i++) bufTimes[i] = tStart + i * dt;

            rawChannels = [0, 1, 2, 3].map((ch) => {
              if (!store.scopeChannelActive[ch]) return new Float64Array(bufLen);
              const dcRaw = extractValidChronological(store.scopeChannels[ch], store.scopeSize, store.scopeWritePtr, validCount, extractMax, 'DC', false);
              const uni = resampleTimeWindow(timesRaw, dcRaw, tStart, tEnd, bufLen);
              const cfg = chConfigs[ch];
              if (cfg.coupling === 'GND') {
                uni.fill(0);
              } else if (cfg.coupling === 'AC') {
                let sum = 0;
                for (let i = 0; i < bufLen; i++) sum += uni[i];
                const mean = sum / bufLen;
                for (let i = 0; i < bufLen; i++) uni[i] -= mean;
              }
              if (cfg.invert) {
                for (let i = 0; i < bufLen; i++) uni[i] = -uni[i];
              }
              return uni;
            });
          } else {
            if (timesRaw.length >= 2 && timesRaw[timesRaw.length - 1] > timesRaw[0]) {
              dt = Math.max(1e-12, (timesRaw[timesRaw.length - 1] - timesRaw[0]) / (timesRaw.length - 1));
            }
            bufTimes = timesRaw;
            bufLen = timesRaw.length;
            rawChannels = [0, 1, 2, 3].map((ch) =>
              store.scopeChannelActive[ch]
                ? extractValidChronological(store.scopeChannels[ch], store.scopeSize, store.scopeWritePtr, validCount, extractMax, chConfigs[ch].coupling, chConfigs[ch].invert)
                : new Float64Array(bufLen)
            );
          }

          const holdoffSamples = Math.round((holdoffPct / 100) * n);
          const trigCfg = chConfigs[trigSrc] ?? chConfigs[0];

          // Map Single-shot arm counter into minTrigIdx inside the current buffer
          let minTrigIdx: number | undefined;
          if (sweepMode === 'single' && singleArmTotalRef.current !== null) {
            const bufStartTotal = store.scopeTotalSamples - extractMax;
            const samplesSinceStart = Math.max(0, singleArmTotalRef.current - bufStartTotal);
            minTrigIdx = (samplesSinceStart / Math.max(1, extractMax)) * bufLen;
            if (minTrigIdx > bufLen - 1 - postSamples) {
              minTrigIdx = bufLen; // force WAIT until enough new samples arrive
            }
          }

          // Map previous trigger timestamp into causal anchorIdx for jitter-free burst holdoff
          let anchorIdx: number | undefined;
          if (lastTrigTimeRef.current !== null && bufTimes.length >= 2 && holdoffSamples > 0) {
            const t0 = bufTimes[0];
            const t1 = bufTimes[bufTimes.length - 1];
            if (lastTrigTimeRef.current >= t0 && lastTrigTimeRef.current <= t1) {
              anchorIdx = ((lastTrigTimeRef.current - t0) / Math.max(1e-12, t1 - t0)) * (bufLen - 1);
            }
          }

          const trigRaw = rawChannels[trigSrc];
          const trigRes = store.scopeChannelActive[trigSrc] && bufLen >= 4
            ? findStabilizedTrigger(trigRaw, {
                edge: trigEdge,
                level: trigLevelV,
                preSamples,
                postSamples,
                holdoffSamples,
                hfReject,
                minTrigIdx,
                anchorIdx
              })
            : {
                triggered: false,
                exactTrigIdx: Math.max(0, bufLen - 1 - postSamples),
                startExact: Math.max(0, bufLen - n),
                levelV: trigLevelV,
                vMin: -5,
                vMax: 5
              };

          trigStatsRangeRef.current = [trigRes.vMin, trigRes.vMax];

          if (trigRes.triggered) {
            const aligned = [0, 1, 2, 3].map((ch) =>
              store.scopeChannelActive[ch] ? resampleWindow(rawChannels[ch], trigRes.startExact, n) : new Float64Array(n)
            );
            const tIdx = Math.max(0, Math.min(bufTimes.length - 1, Math.round(trigRes.exactTrigIdx)));
            lastTrigTimeRef.current = bufTimes[tIdx] ?? null;

            frame = {
              samples: aligned,
              active: [...store.scopeChannelActive],
              labels: [...store.scopeChannelLabels],
              units: [...store.scopeChannelUnits],
              dt,
              trigStatus: "TRIG'D",
              trigRange: [trigRes.vMin, trigRes.vMax],
              windowLen: n
            };
            lastValidFrameRef.current = frame;
            if (sweepMode === 'single') {
              singleArmTotalRef.current = null;
              setRunning(false);
            }
          } else if ((sweepMode === 'normal' || sweepMode === 'single') && lastValidFrameRef.current && !lastValidFrameRef.current.isExternalTran) {
            frame = {
              ...lastValidFrameRef.current,
              trigStatus: 'WAIT',
              trigRange: [trigRes.vMin, trigRes.vMax]
            };
          } else {
            // Auto free-run fallback (or Single waiting before first valid post-arm trigger)
            const fallbackStart = Math.max(0, bufLen - n);
            const untriggered = [0, 1, 2, 3].map((ch) =>
              store.scopeChannelActive[ch] ? resampleWindow(rawChannels[ch], fallbackStart, n) : new Float64Array(n)
            );
            frame = {
              samples: untriggered,
              active: [...store.scopeChannelActive],
              labels: [...store.scopeChannelLabels],
              units: [...store.scopeChannelUnits],
              dt,
              trigStatus: sweepMode === 'auto' ? (trigCfg.coupling === 'GND' ? 'AUTO' : 'AUTO') : 'WAIT',
              trigRange: [trigRes.vMin, trigRes.vMax],
              windowLen: n
            };
          }
          lastRenderedFrameRef.current = frame;
        }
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

      // Math trace with real dt for derivative
      let mathValues: Float64Array | null = null;
      let mathLabel = '';
      let mathUnit = frame.units[0] ?? 'V';
      if (mathMode !== 'off' && frame.active[0] && (mathMode === 'ddt' || frame.active[1])) {
        mathValues = new Float64Array(n);
        const a = frame.samples[0];
        const b = frame.samples[1];
        const safeDt = Math.max(1e-12, frame.dt);
        mathLabel = mathMode === 'diff' ? 'CH1−CH2' : mathMode === 'add' ? 'CH1+CH2' : mathMode === 'mul' ? 'CH1×CH2' : 'd/dt(CH1)';
        mathUnit = mathMode === 'ddt' ? `${frame.units[0]}/s` : mathMode === 'mul' ? `${frame.units[0]}·${frame.units[1]}` : frame.units[0];
        for (let i = 0; i < n; i++) {
          if (mathMode === 'diff') mathValues[i] = a[i] - b[i];
          else if (mathMode === 'add') mathValues[i] = a[i] + b[i];
          else if (mathMode === 'mul') mathValues[i] = a[i] * b[i];
          else mathValues[i] = i === 0 ? (n > 1 ? (a[1] - a[0]) / safeDt : 0) : (a[i] - a[i - 1]) / safeDt;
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
      const chipMaxRight = W > 420 ? W * 0.42 : W - 165;
      for (const ch of [0, 1, 2, 3]) {
        if (!frame.active[ch]) continue;
        const cfg = chConfigs[ch];
        const unit = frame.units[ch] ?? 'V';
        const chipTxt = `${ch + 1}:${formatAxisUnit(effectiveVDiv[ch], unit, '/', 1)}${cfg.enabled ? ` ${cfg.coupling}` : ' OFF'}`;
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

      const trigUnit = frame.units[trigSrc] ?? 'V';
      const trigCol = frame.isExternalTran
        ? theme.accent
        : frame.trigStatus === "TRIG'D"
          ? '#22c55e'
          : frame.trigStatus === 'STOP'
            ? '#ef4444'
            : '#eab308';
      const edgeArrow = trigEdge === 'rising' ? '↑' : trigEdge === 'falling' ? '↓' : '↕';
      ctx.fillStyle = trigCol;
      ctx.font = '800 9.5px var(--font-mono), monospace';
      ctx.textAlign = 'right';
      ctx.fillText(
        frame.isExternalTran
          ? `SPICE .TRAN · ${n} pts`
          : `${frame.trigStatus} ${edgeArrow} C${trigSrc + 1} ${formatSiValue(trigLevelV, trigUnit, 2)}`,
        W - 8,
        13
      );

      // 2. Main Plotting Area
      let fftSubY = padT;
      let fftSubH = 0;
      const mainPlotH = viewMode === 'splitFft' ? Math.floor(plotH * 0.58) : plotH;
      if (viewMode === 'splitFft') {
        fftSubY = padT + mainPlotH + 8;
        fftSubH = Math.max(30, plotH - mainPlotH - 8);
      }

      // Store geometry for interactive trigger/delay/cursor canvas dragging
      const tCfgForMeta = chConfigs[trigSrc] ?? chConfigs[0];
      const tMidYForMeta = padT + mainPlotH * 0.5 - (tCfgForMeta.offsetDiv * mainPlotH) / 8;
      const tPxPerVForMeta = mainPlotH / (effectiveVDiv[trigSrc] * 8);
      const trigYForMeta = Math.max(padT + 2, Math.min(padT + mainPlotH - 2, tMidYForMeta - trigLevelV * tPxPerVForMeta));
      const trigXForMeta = padL + trigFrac * plotW;
      dragMetaRef.current = {
        trigY: trigYForMeta,
        trigX: trigXForMeta,
        trigMidY: tMidYForMeta,
        trigPxPerV: tPxPerVForMeta,
        plotW,
        plotH: mainPlotH,
        padL,
        padT
      };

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
          const unit = frame.units[ch] ?? 'V';
          // Match the 8-division graticule drawn inside each lane
          const midY = ly + laneH * 0.5 - (cfg.offsetDiv * laneH) / 8;
          const pxPerV = laneH / (vDiv * 8);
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
          ctx.fillText(`${frame.labels[ch]} · ${formatAxisUnit(vDiv, unit, '/div', 1)}`, padL + 6, ly + 12);
          ctx.restore();
        });

        if (mathValues) {
          const idx = activeChs.length;
          const ly = padT + idx * (laneH + gap);
          let mPeak = 0.02;
          for (let i = 0; i < n; i++) mPeak = Math.max(mPeak, Math.abs(mathValues[i]));
          const mDiv = niceVPerDiv(mPeak * 2.1);
          const midY = ly + laneH * 0.5;
          const pxPerV = laneH / (mDiv * 8);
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
          ctx.fillText(`MATH ${mathLabel} · ${formatAxisUnit(mDiv, mathUnit, '/div', 1)}`, padL + 6, ly + 12);
          ctx.restore();
        }

        if (!frame.isExternalTran) {
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.moveTo(trigXForMeta - 5, padT);
          ctx.lineTo(trigXForMeta + 5, padT);
          ctx.lineTo(trigXForMeta, padT + 6);
          ctx.closePath();
          ctx.fill();
        }
      } else {
        // 'main' or top portion of 'splitFft'
        drawKeysightGraticule(ctx, padL, padT, plotW, mainPlotH, theme.gridLine, theme.borderStrong);

        // Phosphor persistence management — only fade/accumulate while actively running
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
          if (pCtx && running && frame.trigStatus !== 'STOP' && !frame.isExternalTran) {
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
          }
          ctx.drawImage(pCan, padL, padT, plotW, mainPlotH);
        }

        // Ground markers on left bezel
        for (const ch of activeChs) {
          const cfg = chConfigs[ch];
          const midY = padT + mainPlotH * 0.5 - (cfg.offsetDiv * mainPlotH) / 8;
          drawGroundMarker(ctx, 2, Math.max(padT + 6, Math.min(padT + mainPlotH - 6, midY)), ch + 1, theme.chColors[ch]);
        }

        // Trigger horizontal marker ◄T & vertical T▼ (hidden during external .tran view)
        if (!frame.isExternalTran) {
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.moveTo(trigXForMeta - 5, padT);
          ctx.lineTo(trigXForMeta + 5, padT);
          ctx.lineTo(trigXForMeta, padT + 6);
          ctx.closePath();
          ctx.fill();

          ctx.beginPath();
          ctx.moveTo(padL + plotW + 1, trigYForMeta);
          ctx.lineTo(padL + plotW + 10, trigYForMeta - 4);
          ctx.lineTo(padL + plotW + 10, trigYForMeta + 4);
          ctx.closePath();
          ctx.fill();
        }

        // Traces clipped inside graticule
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL + 1, padT + 1, plotW - 2, mainPlotH - 2);
        ctx.clip();

        if (!frame.isExternalTran) {
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.32)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(padL, trigYForMeta);
          ctx.lineTo(padL + plotW, trigYForMeta);
          ctx.stroke();
          ctx.setLineDash([]);
        }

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

      // 3. Cursors X1 / X2 (toggleable, in time-domain views)
      let dvCursors = 0;
      const cursorH = viewMode === 'splitFft' ? mainPlotH : plotH;
      if (showCursors && viewMode !== 'xy' && activeChs.length > 0) {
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
      const selUnit = frame.units[selChIdx] ?? 'V';
      const st = statsAll[selChIdx];
      const phaseDeg = frame.active[0] && frame.active[1] ? measurePhaseDeg(frame.samples[0], frame.samples[1], frame.dt) : null;
      const dtCursors = Math.abs(cursor2 - cursor1) * n * frame.dt;

      const trayRow1 = [
        `C${selChIdx + 1} Freq:${st.freqHz > 0 ? formatSiValue(st.freqHz, 'Hz', 2) : '—'}`,
        `T:${st.periodS > 0 ? formatSiValue(st.periodS, 's', 2) : '—'}`,
        `pp:${formatSiValue(st.vpp, selUnit, 2)}`,
        `RMS:${formatSiValue(st.rms, selUnit, 2)}`,
        `Duty:${st.dutyPct > 0 ? `${st.dutyPct.toFixed(1)}%` : '—'}`,
        `Rise:${st.riseTimeS > 0 ? formatSiValue(st.riseTimeS, 's', 2) : '—'}`
      ].join(' · ');

      const trayRow2 = showCursors
        ? [
            phaseDeg !== null ? `Phase(1→2):${phaseDeg.toFixed(1)}°` : 'Phase:—',
            `ΔX:${formatSiValue(dtCursors, 's', 2)}`,
            `1/ΔX:${dtCursors > 1e-12 ? formatSiValue(1 / dtCursors, 'Hz', 2) : '—'}`,
            `ΔY:${formatSiValue(dvCursors, selUnit, 2)}`
          ].join(' · ')
        : [
            phaseDeg !== null ? `Phase(1→2):${phaseDeg.toFixed(1)}°` : 'Phase:—',
            'Drag ◄T / T▼ on plot to adjust trigger'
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
          units: frame.units,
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
    isVisible,
    mathMode,
    persist,
    runAutoSet,
    running,
    selectedCh,
    showCursors,
    showSpiceTran,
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
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const m = dragMetaRef.current;
    const isExt = Boolean(externalTran && externalTran.series.length > 0 && showSpiceTran);

    // 1. Trigger level triangle ◄T or horizontal dashed trigger line
    if (!isExt && (viewMode === 'main' || viewMode === 'splitFft')) {
      const nearLevelTriangle = Math.abs(x - (m.padL + m.plotW + 5)) <= 16 && Math.abs(y - m.trigY) <= 14;
      const nearLevelLine = x >= m.padL && x <= m.padL + m.plotW && Math.abs(y - m.trigY) <= 7;
      if (nearLevelTriangle || nearLevelLine) {
        dragTargetRef.current = 'trigLevel';
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // 2. Top trigger horizontal position marker T▼
    if (!isExt && (viewMode === 'main' || viewMode === 'splitFft' || viewMode === 'lanes')) {
      const nearDelayTriangle = Math.abs(x - m.trigX) <= 14 && Math.abs(y - m.padT) <= 16;
      if (nearDelayTriangle) {
        dragTargetRef.current = 'delay';
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // 3. Cursors X1/X2 (when enabled)
    if (showCursors && viewMode !== 'xy') {
      const norm = Math.max(0, Math.min(1, (x - m.padL) / Math.max(40, m.plotW)));
      const px1 = Math.abs(norm - cursor1) * m.plotW;
      const px2 = Math.abs(norm - cursor2) * m.plotW;
      if (px1 <= 12 || px1 <= px2) {
        dragTargetRef.current = 'cursor1';
        setCursor1(norm);
      } else {
        dragTargetRef.current = 'cursor2';
        setCursor2(norm);
      }
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const target = dragTargetRef.current;
    if (!target) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const m = dragMetaRef.current;

    if (target === 'trigLevel') {
      const rawV = (m.trigMidY - y) / Math.max(1e-9, m.trigPxPerV);
      setTrigLevelV(Number(rawV.toPrecision(3)));
    } else if (target === 'delay') {
      const norm = Math.max(0.05, Math.min(0.95, (x - m.padL) / Math.max(40, m.plotW)));
      const d = Math.max(-4, Math.min(4, Math.round((norm - 0.5) * 10 * 5) / 5));
      setDelayDiv(d);
    } else if (target === 'cursor1') {
      setCursor1(Math.max(0, Math.min(1, (x - m.padL) / Math.max(40, m.plotW))));
    } else if (target === 'cursor2') {
      setCursor2(Math.max(0, Math.min(1, (x - m.padL) / Math.max(40, m.plotW))));
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragTargetRef.current) {
      dragTargetRef.current = null;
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
  const selUnit = summary.units[selectedCh] ?? 'V';
  const trigUnit = summary.units[trigSrc] ?? 'V';
  const selVDiv = selCfg.autoScale ? summary.vDivs[selectedCh] : selCfg.vPerDiv;
  const vLogVal = Math.max(MIN_LOG_V, Math.min(MAX_LOG_V, Math.log10(Math.max(0.01, selVDiv))));
  const trigVDiv = chConfigs[trigSrc].autoScale ? summary.vDivs[trigSrc] : chConfigs[trigSrc].vPerDiv;
  const liveTrigRangeHalf = Math.max(
    trigVDiv * 4,
    Math.abs(summary.trigMaxV) * 1.15,
    Math.abs(summary.trigMinV) * 1.15,
    Math.abs(trigLevelV) * 1.15,
    0.5
  );
  const trigRangeHalf = trigSliderDragRangeRef.current ?? liveTrigRangeHalf;
  const timePerDivS = (Math.max(64, windowSamples) * Math.max(1e-12, summary.dt || store.scopeSampleDt)) / 10;
  const hasSelectedProbe = Boolean(probes?.some((p) => p.channel === selectedCh + 1));
  const hasExternalTran = Boolean(externalTran && externalTran.series.length > 0);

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
          onPointerCancel={handleCanvasPointerUp}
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
            title="Arm single-shot capture on next trigger edge"
          >
            Single
          </button>
          <button
            type="button"
            className="btn btn-primary scope-tiny-btn"
            onClick={handleAutoSet}
            title="Bench AutoSet: tune sim rate if needed, lock trigger, 50% level, smart AC/offset framing"
          >
            <Crosshair size={11} />
            AutoSet
          </button>
        </div>

        {hasExternalTran && (
          <div className="scope-btn-row">
            <button
              type="button"
              className="btn scope-tiny-btn"
              style={{ flex: 1 }}
              aria-pressed={showSpiceTran}
              onClick={() => setShowSpiceTran(true)}
            >
              SPICE .tran
            </button>
            <button
              type="button"
              className="btn scope-tiny-btn"
              style={{ flex: 1 }}
              aria-pressed={!showSpiceTran}
              onClick={() => setShowSpiceTran(false)}
            >
              Live
            </button>
          </div>
        )}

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
              <button
                type="button"
                className="btn scope-tiny-btn"
                style={{ flex: 1 }}
                aria-pressed={sweepMode === 'auto'}
                title="Auto (Free-run if no trigger)"
                onClick={() => {
                  setSweepMode('auto');
                  if (!running) setRunning(true);
                }}
              >
                Auto
              </button>
              <button
                type="button"
                className="btn scope-tiny-btn"
                style={{ flex: 1 }}
                aria-pressed={sweepMode === 'normal'}
                title="Normal (Hold until trigger)"
                onClick={() => {
                  setSweepMode('normal');
                  if (!running) setRunning(true);
                }}
              >
                Norm
              </button>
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
                <span className="mono">{formatSiValue(trigLevelV, trigUnit, 2)}</span>
              </label>
              <input
                type="range"
                min={-trigRangeHalf}
                max={trigRangeHalf}
                step={trigRangeHalf / 80}
                value={Math.max(-trigRangeHalf, Math.min(trigRangeHalf, trigLevelV))}
                onPointerDown={() => {
                  trigSliderDragRangeRef.current = liveTrigRangeHalf;
                }}
                onPointerUp={() => {
                  trigSliderDragRangeRef.current = null;
                }}
                onBlur={() => {
                  trigSliderDragRangeRef.current = null;
                }}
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
                title="Automatically fit vertical scale for this channel"
              >
                Auto Y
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
                <span className="mono">{formatAxisUnit(selVDiv, selUnit, '/div', 2)}</span>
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
                min={-4}
                max={4}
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
              <button
                type="button"
                className="btn scope-tiny-btn"
                aria-pressed={showCursors}
                onClick={() => setShowCursors((v) => !v)}
                title="Show draggable X1/X2 measurement cursors"
              >
                Cursors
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
