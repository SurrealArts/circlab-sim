import type { CircuitDocument } from '../model/types';
import { parseSiValue } from '../utils/si';

export type TriggerEdge = 'rising' | 'falling' | 'either';
export type TriggerSweepMode = 'auto' | 'normal' | 'single';
export type CouplingMode = 'DC' | 'AC' | 'GND';

export interface DsoChannelStats {
  min: number;
  max: number;
  avg: number;
  rms: number;
  vpp: number;
  freqHz: number;
  periodS: number;
  dutyPct: number;
  posWidthS: number;
  riseTimeS: number;
  fallTimeS: number;
}

export interface TriggerSearchOptions {
  edge: TriggerEdge;
  level: number;
  preSamples: number;
  postSamples: number;
  holdoffSamples: number;
  hfReject: boolean;
  /** Minimum fractional index eligible to trigger (used to arm Single shot strictly on future edges). */
  minTrigIdx?: number;
  /** Optional causal anchor index from the previous accepted trigger crossing for stable burst holdoff. */
  anchorIdx?: number;
}

export interface TriggerSearchResult {
  triggered: boolean;
  exactTrigIdx: number;
  startExact: number;
  levelV: number;
  vMin: number;
  vMax: number;
}

export interface AutoScaleResult {
  trigSrc: number;
  trigLevelV: number;
  windowSamples: number;
  vPerDivs: [number, number, number, number];
}

export interface BenchAutoSetChannel {
  vPerDiv: number;
  offsetDiv: number;
  coupling: CouplingMode;
}

export interface BenchAutoSetResult {
  trigSrc: number;
  trigLevelV: number;
  windowSamples: number;
  suggestedSimRate?: number;
  dominantFreqHz: number;
  channels: [BenchAutoSetChannel, BenchAutoSetChannel, BenchAutoSetChannel, BenchAutoSetChannel];
}

export const VDIV_STEPS = [
  0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000
];

export const TIMEBASE_STEPS = [
  1e-9, 2e-9, 5e-9,
  1e-8, 2e-8, 5e-8,
  1e-7, 2e-7, 5e-7,
  1e-6, 2e-6, 5e-6,
  1e-5, 2e-5, 5e-5,
  1e-4, 2e-4, 5e-4,
  1e-3, 2e-3, 5e-3,
  1e-2, 2e-2, 5e-2,
  1e-1, 2e-1, 5e-1,
  1, 2, 5, 10
];

/** Rounds a target peak-to-peak span up to the nearest 1-2-5 V/div bench step. */
export function niceVPerDiv(peakSpan: number): number {
  const target = Math.max(0.01, peakSpan / 5.5);
  for (const step of VDIV_STEPS) {
    if (step >= target * 0.92) return step;
  }
  return 20000;
}

/** Rounds a target total window span (across 10 horizontal divisions) to the nearest 1-2-5 s/div step. */
export function niceTimePerDiv(targetSpanS: number): number {
  const targetPerDiv = Math.max(1e-9, targetSpanS / 10);
  for (const step of TIMEBASE_STEPS) {
    if (step >= targetPerDiv * 0.92) return step;
  }
  return 10;
}

/**
 * Pulls the latest `count` samples from a circular buffer in chronological order
 * (`0` = oldest, `count - 1` = newest), applying AC DC-removal, GND grounding, and invert.
 */
export function extractChronological(
  buf: Float64Array,
  size: number,
  writePtr: number,
  count: number,
  coupling: CouplingMode = 'DC',
  invert = false
): Float64Array {
  const n = Math.max(0, Math.min(size, Math.floor(count)));
  const out = new Float64Array(n);
  if (n === 0 || coupling === 'GND') return out;

  let sum = 0;
  for (let i = 0; i < n; i++) {
    const idx = (((writePtr - n + i) % size) + size) % size;
    const v = buf[idx] ?? 0;
    out[i] = v;
    sum += v;
  }

  const dcOffset = coupling === 'AC' ? sum / n : 0;
  const sign = invert ? -1 : 1;
  if (dcOffset !== 0 || sign !== 1) {
    for (let i = 0; i < n; i++) {
      out[i] = (out[i] - dcOffset) * sign;
    }
  }
  return out;
}

/** Pulls up to `min(validCount, maxCount, size)` valid chronological samples without stale leading zeros. */
export function extractValidChronological(
  buf: Float64Array,
  size: number,
  writePtr: number,
  validCount: number,
  maxCount: number,
  coupling: CouplingMode = 'DC',
  invert = false
): Float64Array {
  const n = Math.max(0, Math.min(size, Math.floor(validCount), Math.floor(maxCount)));
  return extractChronological(buf, size, writePtr, n, coupling, invert);
}

/** Pulls matching chronological timestamps for valid samples in a circular buffer. */
export function extractTimestampsChronological(
  timesBuf: Float64Array,
  size: number,
  writePtr: number,
  validCount: number,
  maxCount: number
): Float64Array {
  const n = Math.max(0, Math.min(size, Math.floor(validCount), Math.floor(maxCount)));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const idx = (((writePtr - n + i) % size) + size) % size;
    out[i] = timesBuf[idx] ?? 0;
  }
  return out;
}

/** Resamples monotonic timestamped samples onto a uniform `outLen`-point grid `[tStart, tEnd]`. */
export function resampleTimeWindow(
  times: Float64Array,
  values: Float64Array,
  tStart: number,
  tEnd: number,
  outLen: number
): Float64Array {
  const nOut = Math.max(0, Math.floor(outLen));
  const out = new Float64Array(nOut);
  const len = Math.min(times.length, values.length);
  if (len === 0 || nOut === 0) return out;
  if (len === 1 || tEnd <= tStart) {
    out.fill(values[len - 1] ?? 0);
    return out;
  }

  let src = 0;
  const dtOut = (tEnd - tStart) / Math.max(1, nOut - 1);
  for (let k = 0; k < nOut; k++) {
    const t = tStart + k * dtOut;
    if (t <= times[0]) {
      out[k] = values[0];
      continue;
    }
    if (t >= times[len - 1]) {
      out[k] = values[len - 1];
      continue;
    }
    while (src + 1 < len && times[src + 1] < t) src++;
    const t0 = times[src];
    const t1 = times[Math.min(len - 1, src + 1)];
    const v0 = values[src];
    const v1 = values[Math.min(len - 1, src + 1)];
    const frac = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
    out[k] = v0 + (v1 - v0) * Math.max(0, Math.min(1, frac));
  }
  return out;
}

function applyHfReject5Tap(raw: Float64Array): Float64Array {
  const n = raw.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s0 = raw[Math.max(0, i - 2)];
    const s1 = raw[Math.max(0, i - 1)];
    const s2 = raw[i];
    const s3 = raw[Math.min(n - 1, i + 1)];
    const s4 = raw[Math.min(n - 1, i + 2)];
    out[i] = (s0 + 2 * s1 + 4 * s2 + 2 * s3 + s4) * 0.1;
  }
  return out;
}

/**
 * Finds the latest stabilized trigger crossing within `trigRaw` using Schmitt hysteresis,
 * forward causal holdoff enforcement (for bursts/ringdowns), optional 5-tap HF-reject filtering,
 * and sub-sample linear interpolation.
 */
export function findStabilizedTrigger(
  trigRaw: Float64Array,
  opts: TriggerSearchOptions
): TriggerSearchResult {
  const n = trigRaw.length;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = trigRaw[i];
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  if (!Number.isFinite(vMin) || !Number.isFinite(vMax)) {
    vMin = 0;
    vMax = 0;
  }

  const fallbackTrig = Math.max(0, n - 1 - opts.postSamples);
  const fallbackStart = Math.max(0, fallbackTrig - opts.preSamples);
  const span = vMax - vMin;
  if (n < 4 || span < 1e-9) {
    return {
      triggered: false,
      exactTrigIdx: fallbackTrig,
      startExact: fallbackStart,
      levelV: opts.level,
      vMin,
      vMax
    };
  }

  const trigSig = opts.hfReject ? applyHfReject5Tap(trigRaw) : trigRaw;
  const hyst = Math.max(1e-5, span * 0.04);
  const level = opts.level;
  const holdoff = Math.max(0, opts.holdoffSamples);
  const minTrig = Math.max(opts.preSamples, opts.minTrigIdx ?? 0);
  const wantRise = opts.edge === 'rising' || opts.edge === 'either';
  const wantFall = opts.edge === 'falling' || opts.edge === 'either';

  const useAnchor = opts.anchorIdx !== undefined && opts.anchorIdx >= 0 && opts.anchorIdx < n && holdoff > 0;
  const scanStart = useAnchor ? Math.max(1, Math.floor(opts.anchorIdx!)) : 1;

  let armedLow = trigSig[scanStart - 1] <= level - hyst;
  let armedHigh = trigSig[scanStart - 1] >= level + hyst;
  let lastAccepted = useAnchor ? opts.anchorIdx! : -Infinity;
  let bestValidExact = -1;

  for (let i = scanStart; i < n; i++) {
    const prev = trigSig[i - 1];
    const cur = trigSig[i];
    let firedExact = -1;

    if (wantRise && armedLow && prev < level && cur >= level) {
      const frac = cur !== prev ? Math.max(0, Math.min(1, (level - prev) / (cur - prev))) : 0;
      firedExact = i - 1 + frac;
      armedLow = false;
    } else if (wantFall && armedHigh && prev > level && cur <= level) {
      const frac = cur !== prev ? Math.max(0, Math.min(1, (level - prev) / (cur - prev))) : 0;
      firedExact = i - 1 + frac;
      armedHigh = false;
    }

    if (firedExact >= 0 && firedExact - lastAccepted >= holdoff) {
      lastAccepted = firedExact;
      if (firedExact >= minTrig && firedExact <= n - 1 - opts.postSamples) {
        bestValidExact = firedExact;
      }
    }

    if (cur <= level - hyst) armedLow = true;
    if (cur >= level + hyst) armedHigh = true;
  }

  // If causal anchor yielded no valid crossing in window, fall back cleanly to full scan
  if (bestValidExact < 0 && useAnchor) {
    return findStabilizedTrigger(trigRaw, { ...opts, anchorIdx: undefined });
  }

  if (bestValidExact >= 0) {
    return {
      triggered: true,
      exactTrigIdx: bestValidExact,
      startExact: bestValidExact - opts.preSamples,
      levelV: level,
      vMin,
      vMax
    };
  }

  return {
    triggered: false,
    exactTrigIdx: fallbackTrig,
    startExact: fallbackStart,
    levelV: level,
    vMin,
    vMax
  };
}

/**
 * Resamples `raw` starting at fractional index `startExact` for `n` samples using linear
 * interpolation so multi-channel captures eliminate ±1 sample trigger jitter.
 */
export function resampleWindow(raw: Float64Array, startExact: number, n: number): Float64Array {
  const out = new Float64Array(n);
  const len = raw.length;
  if (len === 0 || n === 0) return out;
  for (let k = 0; k < n; k++) {
    const pos = Math.max(0, Math.min(len - 1, startExact + k));
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const v0 = raw[idx];
    const v1 = raw[Math.min(len - 1, idx + 1)];
    out[k] = v0 + (v1 - v0) * frac;
  }
  return out;
}

function findThresholdCrossings(
  samples: Float64Array,
  threshold: number,
  hyst: number
): { rising: number[]; falling: number[] } {
  const rising: number[] = [];
  const falling: number[] = [];
  if (samples.length < 2) return { rising, falling };

  let above = samples[0] >= threshold;
  let lastCrossIdx = 0;
  for (let i = 1; i < samples.length; i++) {
    const cur = samples[i];
    if (!above && cur >= threshold + hyst) {
      let edgeIdx = i - 1;
      for (let j = i; j > lastCrossIdx; j--) {
        if (samples[j - 1] < threshold && samples[j] >= threshold) {
          const p = samples[j - 1];
          const c = samples[j];
          const frac = c !== p ? Math.max(0, Math.min(1, (threshold - p) / (c - p))) : 0;
          edgeIdx = j - 1 + frac;
          break;
        }
      }
      rising.push(edgeIdx);
      lastCrossIdx = i;
      above = true;
    } else if (above && cur <= threshold - hyst) {
      let edgeIdx = i - 1;
      for (let j = i; j > lastCrossIdx; j--) {
        if (samples[j - 1] > threshold && samples[j] <= threshold) {
          const p = samples[j - 1];
          const c = samples[j];
          const frac = c !== p ? Math.max(0, Math.min(1, (threshold - p) / (c - p))) : 0;
          edgeIdx = j - 1 + frac;
          break;
        }
      }
      falling.push(edgeIdx);
      lastCrossIdx = i;
      above = false;
    }
  }
  return { rising, falling };
}

function measureEdgeTime(
  samples: Float64Array,
  vLow: number,
  vHigh: number,
  rising: boolean,
  dt: number
): number {
  const n = samples.length;
  for (let i = 1; i < n; i++) {
    const isStart = rising
      ? samples[i - 1] <= vLow && samples[i] > vLow
      : samples[i - 1] >= vHigh && samples[i] < vHigh;
    if (!isStart) continue;

    const p0 = samples[i - 1];
    const c0 = samples[i];
    const startTh = rising ? vLow : vHigh;
    const tStart = i - 1 + (c0 !== p0 ? (startTh - p0) / (c0 - p0) : 0);

    for (let j = i; j < n; j++) {
      const abort = rising ? samples[j] < vLow - (vHigh - vLow) * 0.1 : samples[j] > vHigh + (vHigh - vLow) * 0.1;
      if (abort) break;
      const hit = rising ? samples[j - 1] < vHigh && samples[j] >= vHigh : samples[j - 1] > vLow && samples[j] <= vLow;
      if (hit) {
        const p1 = samples[j - 1];
        const c1 = samples[j];
        const endTh = rising ? vHigh : vLow;
        const tEnd = j - 1 + (c1 !== p1 ? (endTh - p1) / (c1 - p1) : 0);
        if (tEnd > tStart) return (tEnd - tStart) * dt;
        break;
      }
    }
  }
  return 0;
}

/** Computes precision oscilloscope time/amplitude measurements on a stabilized capture window. */
export function measureWaveform(samples: Float64Array, dt: number): DsoChannelStats {
  const n = samples.length;
  if (n === 0) {
    return {
      min: 0, max: 0, avg: 0, rms: 0, vpp: 0,
      freqHz: 0, periodS: 0, dutyPct: 0, posWidthS: 0, riseTimeS: 0, fallTimeS: 0
    };
  }

  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let sum2 = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    sum2 += v * v;
  }

  const avg = sum / n;
  const rms = Math.sqrt(sum2 / n);
  const vpp = Math.max(0, max - min);

  let freqHz = 0;
  let periodS = 0;
  let dutyPct = 0;
  let posWidthS = 0;
  let riseTimeS = 0;
  let fallTimeS = 0;

  if (vpp > 1e-5 && n >= 8 && dt > 0) {
    const mid = (max + min) * 0.5;
    const { rising, falling } = findThresholdCrossings(samples, mid, vpp * 0.08);

    if (rising.length >= 2) {
      const spanSamples = rising[rising.length - 1] - rising[0];
      const periodSamples = spanSamples / (rising.length - 1);
      if (periodSamples > 1) {
        periodS = periodSamples * dt;
        freqHz = 1 / periodS;

        let highSum = 0;
        let highCnt = 0;
        for (const rIdx of rising) {
          const nextFall = falling.find((f) => f > rIdx);
          if (nextFall !== undefined) {
            highSum += nextFall - rIdx;
            highCnt++;
          }
        }
        if (highCnt > 0) {
          const avgHighSamples = highSum / highCnt;
          posWidthS = avgHighSamples * dt;
          dutyPct = Math.max(0, Math.min(100, (avgHighSamples / periodSamples) * 100));
        }
      }
    }

    const v10 = min + 0.1 * vpp;
    const v90 = min + 0.9 * vpp;
    riseTimeS = measureEdgeTime(samples, v10, v90, true, dt);
    fallTimeS = measureEdgeTime(samples, v10, v90, false, dt);
  }

  return { min, max, avg, rms, vpp, freqHz, periodS, dutyPct, posWidthS, riseTimeS, fallTimeS };
}

/**
 * Computes signed phase offset (degrees, wrapped into `(-180, 180]`) between two periodic
 * waveforms (`samplesA` -> `samplesB`), returning `null` if frequencies differ or are absent.
 */
export function measurePhaseDeg(
  samplesA: Float64Array,
  samplesB: Float64Array,
  dt: number
): number | null {
  const stA = measureWaveform(samplesA, dt);
  const stB = measureWaveform(samplesB, dt);
  if (stA.freqHz <= 0 || stB.freqHz <= 0) return null;
  if (Math.abs(stA.freqHz - stB.freqHz) / Math.max(stA.freqHz, stB.freqHz) > 0.15) return null;

  const midA = (stA.max + stA.min) * 0.5;
  const midB = (stB.max + stB.min) * 0.5;
  const cA = findThresholdCrossings(samplesA, midA, stA.vpp * 0.08).rising;
  const cB = findThresholdCrossings(samplesB, midB, stB.vpp * 0.08).rising;
  if (cA.length === 0 || cB.length === 0) return null;

  const periodSamples = stA.periodS / dt;
  const refA = cA[0];
  let bestDiff = cB[0] - refA;
  for (let i = 1; i < cB.length; i++) {
    const d = cB[i] - refA;
    if (Math.abs(d) < Math.abs(bestDiff)) bestDiff = d;
  }
  let deg = (bestDiff / periodSamples) * 360;
  deg = ((deg % 360) + 360) % 360;
  if (deg > 180) deg -= 360;
  return deg;
}

/**
 * Keysight-style AutoScale: identifies the strongest periodic channel for trigger lock, sets
 * 50% trigger threshold, selects ~3.2 cycles horizontally, and assigns clean 1-2-5 V/div scales.
 */
export function computeAutoScale(
  channelArrays: Array<Float64Array | null>,
  dt: number
): AutoScaleResult {
  let trigSrc = 0;
  let bestScore = -1;
  let bestFreq = 0;
  let trigLevelV = 0;
  const vPerDivs: [number, number, number, number] = [2, 2, 2, 2];

  for (let ch = 0; ch < 4; ch++) {
    const arr = channelArrays[ch];
    if (!arr || arr.length === 0) continue;
    const st = measureWaveform(arr, dt);
    const peak = Math.max(Math.abs(st.max), Math.abs(st.min), st.vpp * 0.5, 0.01);
    vPerDivs[ch] = niceVPerDiv(peak * 2.1);

    const periodicBonus = st.freqHz > 0 ? 10 : 1;
    const score = st.vpp * periodicBonus;
    if (score > bestScore) {
      bestScore = score;
      trigSrc = ch;
      bestFreq = st.freqHz;
      trigLevelV = (st.max + st.min) * 0.5;
    }
  }

  const windowSamples = bestFreq > 0 && dt > 0
    ? Math.max(96, Math.min(2048, Math.round((3.2 / bestFreq) / dt)))
    : 512;

  return { trigSrc, trigLevelV, windowSamples, vPerDivs };
}

function extractHintFreqHz(doc?: CircuitDocument): number {
  if (!doc) return 0;
  let best = 0;
  const params = doc.params ?? {};
  for (const c of doc.components) {
    if (c.type === 'acSource' || c.type === 'clock' || c.type === 'rfPort') {
      const f = parseSiValue(c.params.freq, params) ?? 0;
      if (f > 0 && (best === 0 || f < best)) best = f;
    } else if (c.type === 'amSource' || c.type === 'fmSource') {
      const fm = parseSiValue(c.params.modFreq, params) ?? 0;
      const fc = parseSiValue(c.params.carrierFreq, params) ?? 0;
      const f = fm > 0 ? fm : fc;
      if (f > 0 && (best === 0 || f < best)) best = f;
    } else if (c.type === 'sweepSource') {
      const f0 = parseSiValue(c.params.fStart, params) ?? 0;
      if (f0 > 0 && (best === 0 || f0 < best)) best = f0;
    }
  }
  return best;
}

/**
 * Bench Oscilloscope AutoSet (Keysight/Tektronix/Rigol style):
 * - Selects the strongest periodic active channel for trigger lock.
 * - Detects small AC ripples riding on DC bias and automatically recommends AC coupling.
 * - Centers unipolar signals with vertical offset so the full 8-division height is used.
 * - Computes a suggested simulation rate when the current `dt` aliases or cannot frame ~2.2–3.2 cycles.
 */
export function computeBenchAutoSet(
  channelArrays: Array<Float64Array | null>,
  dt: number,
  doc?: CircuitDocument
): BenchAutoSetResult {
  const safeDt = Math.max(1e-12, dt);
  const channels: [BenchAutoSetChannel, BenchAutoSetChannel, BenchAutoSetChannel, BenchAutoSetChannel] = [
    { vPerDiv: 2, offsetDiv: 0, coupling: 'DC' },
    { vPerDiv: 2, offsetDiv: 0, coupling: 'DC' },
    { vPerDiv: 2, offsetDiv: 0, coupling: 'DC' },
    { vPerDiv: 2, offsetDiv: 0, coupling: 'DC' }
  ];

  let trigSrc = -1;
  let bestScore = -1;
  let bestMeasuredFreq = 0;
  let trigLevelV = 0;
  const statsList: Array<DsoChannelStats | null> = [null, null, null, null];

  for (let ch = 0; ch < 4; ch++) {
    const arr = channelArrays[ch];
    if (!arr || arr.length === 0) continue;
    if (trigSrc < 0) trigSrc = ch;
    const st = measureWaveform(arr, safeDt);
    statsList[ch] = st;

    const absAvg = Math.abs(st.avg);
    const isSmallRippleOnDc =
      st.vpp > 1e-3 && absAvg > 1.5 * st.vpp && st.vpp < 0.4 * absAvg;
    const isUnipolar =
      !isSmallRippleOnDc && st.vpp > 1e-3 && st.min >= -0.08 * st.vpp && st.max > 0;

    if (isSmallRippleOnDc) {
      channels[ch] = {
        coupling: 'AC',
        offsetDiv: 0,
        vPerDiv: niceVPerDiv(st.vpp * 1.45)
      };
    } else if (isUnipolar) {
      const vDiv = niceVPerDiv(st.vpp * 1.45);
      const midV = (st.min + st.max) * 0.5;
      const rawOffset = -Math.round((midV / vDiv) * 5) / 5;
      channels[ch] = {
        coupling: 'DC',
        vPerDiv: vDiv,
        offsetDiv: Math.max(-3, Math.min(3, rawOffset))
      };
    } else {
      const peak = Math.max(Math.abs(st.max), Math.abs(st.min), st.vpp * 0.5, 0.01);
      channels[ch] = {
        coupling: 'DC',
        offsetDiv: 0,
        vPerDiv: niceVPerDiv(peak * 2.1)
      };
    }

    const periodicBonus = st.freqHz > 0 ? 10 : 1;
    const score = st.vpp * periodicBonus;
    if (score > bestScore) {
      bestScore = score;
      trigSrc = ch;
      bestMeasuredFreq = st.freqHz;
      trigLevelV = isSmallRippleOnDc ? 0 : Number(((st.max + st.min) * 0.5).toPrecision(3));
    }
  }

  if (trigSrc < 0) trigSrc = 0;
  const hintFreqHz = extractHintFreqHz(doc);
  const dominantFreqHz = bestMeasuredFreq > 0 ? bestMeasuredFreq : hintFreqHz;

  let suggestedSimRate: number | undefined;
  let effectiveDt = safeDt;
  if (dominantFreqHz > 0) {
    const samplesPerCycle = 1 / (dominantFreqHz * safeDt);
    const fitsCycles = 2048 * safeDt >= 2.2 / dominantFreqHz;
    if (samplesPerCycle < 18 || !fitsCycles || samplesPerCycle > 1500) {
      const targetDt = Math.max(1e-9, Math.min(1e-2, 1 / (dominantFreqHz * 80)));
      const rawRate = Math.max(1e-6, Math.min(10, targetDt * 24 * 60));
      // Only suggest if meaningfully different (>15%)
      if (Math.abs(targetDt - safeDt) / safeDt > 0.15) {
        suggestedSimRate = Number(rawRate.toPrecision(3));
        effectiveDt = targetDt;
      }
    }
  }

  const windowSamples = dominantFreqHz > 0
    ? Math.max(96, Math.min(2048, Math.round((3.2 / dominantFreqHz) / effectiveDt)))
    : 512;

  return {
    trigSrc,
    trigLevelV,
    windowSamples,
    suggestedSimRate,
    dominantFreqHz,
    channels
  };
}
