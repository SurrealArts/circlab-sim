export type FftWindow = 'hann' | 'blackman-harris' | 'flat-top' | 'rectangular';

export interface FftResult {
  freqs: Float64Array;
  magDb: Float64Array;
  magLinear: Float64Array;
  fundamentalHz: number;
  thdPercent: number;
  snrDb: number;
}

function windowCoeff(type: FftWindow, i: number, N: number): number {
  const x = (2 * Math.PI * i) / Math.max(1, N - 1);
  switch (type) {
    case 'hann':
      return 0.5 * (1 - Math.cos(x));
    case 'blackman-harris':
      return 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x);
    case 'flat-top':
      return 0.21557895 - 0.41663158 * Math.cos(x) + 0.277263158 * Math.cos(2 * x) - 0.083578947 * Math.cos(3 * x) + 0.006947368 * Math.cos(4 * x);
    case 'rectangular':
    default:
      return 1;
  }
}

/** Resamples non-uniform transient samples to a power-of-2 grid and runs Radix-2 FFT. */
export function computeFft(
  times: Float64Array,
  values: Float64Array,
  windowType: FftWindow = 'hann'
): FftResult {
  const rawN = Math.min(times.length, values.length);
  let N = 64;
  while (N * 2 <= Math.max(64, rawN) && N < 4096) N *= 2;
  if (rawN >= 256 && N < 256) N = 256;

  const t0 = times[0] ?? 0;
  const t1 = times[rawN - 1] ?? 1e-3;
  const totalT = Math.max(1e-12, t1 - t0);
  const dt = totalT / Math.max(1, N - 1);
  const fs = 1 / dt;

  const re = new Float64Array(N);
  const im = new Float64Array(N);

  // Uniform linear resampling + windowing
  let srcIdx = 0;
  let winSum = 0;
  for (let i = 0; i < N; i++) {
    const t = t0 + i * dt;
    while (srcIdx + 1 < rawN && times[srcIdx + 1] < t) srcIdx++;
    let v = values[srcIdx] ?? 0;
    if (srcIdx + 1 < rawN && times[srcIdx + 1] > times[srcIdx]) {
      const frac = (t - times[srcIdx]) / (times[srcIdx + 1] - times[srcIdx]);
      v = values[srcIdx] + frac * (values[srcIdx + 1] - values[srcIdx]);
    }
    const w = windowCoeff(windowType, i, N);
    re[i] = v * w;
    winSum += w;
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
    }
  }

  // Cooley-Tukey Radix-2 DIT FFT
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len >> 1; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vIdx = i + j + (len >> 1);
        const vRe = re[vIdx] * wRe - im[vIdx] * wIm;
        const vIm = re[vIdx] * wIm + im[vIdx] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[vIdx] = uRe - vRe;
        im[vIdx] = uIm - vIm;
        const nxtRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nxtRe;
      }
    }
  }

  const bins = N >> 1;
  const freqs = new Float64Array(bins);
  const magLinear = new Float64Array(bins);
  const magDb = new Float64Array(bins);
  const norm = 2 / Math.max(1e-12, winSum);

  let fundBin = 1;
  let fundMag = 0;
  for (let k = 0; k < bins; k++) {
    freqs[k] = (k * fs) / N;
    const m = Math.hypot(re[k], im[k]) * (k === 0 ? norm * 0.5 : norm);
    magLinear[k] = m;
    magDb[k] = 20 * Math.log10(Math.max(1e-12, m));
    if (k >= 1 && m > fundMag) {
      fundMag = m;
      fundBin = k;
    }
  }

  let harmSq = 0;
  for (let h = 2; h <= 7; h++) {
    const bin = fundBin * h;
    if (bin < bins) harmSq += magLinear[bin] * magLinear[bin];
  }
  let noiseSq = 0;
  for (let k = 1; k < bins; k++) {
    if (Math.abs(k - fundBin) <= 1) continue;
    if (k % fundBin === 0 && k / fundBin <= 7) continue;
    noiseSq += magLinear[k] * magLinear[k];
  }

  const thdPercent = fundMag > 1e-12 ? (Math.sqrt(harmSq) / fundMag) * 100 : 0;
  const snrDb = noiseSq > 1e-24 && fundMag > 1e-12 ? 10 * Math.log10((fundMag * fundMag) / noiseSq) : 120;

  return {
    freqs,
    magDb,
    magLinear,
    fundamentalHz: freqs[fundBin] ?? 0,
    thdPercent,
    snrDb
  };
}

export interface WaveformEvalContext {
  length: number;
  dt?: number;
  getTrace: (token: string) => Float64Array | null;
}

/**
 * Evaluates waveform math expressions such as `V(OUT) - V(REF) * 2`, `db(V(OUT)/V(IN))`,
 * `d(V(C1))`, `integ(P(R1))`, `rms(V(OUT))`, `avg(V(OUT))`.
 */
export function evaluateWaveformExpr(expr: string, ctx: WaveformEvalContext): Float64Array {
  let pos = 0;
  const n = ctx.length;
  const s = expr.trim();
  const skipWs = () => {
    while (pos < s.length && /\s/.test(s[pos])) pos++;
  };

  const makeConst = (v: number) => new Float64Array(n).fill(v);

  const parseAdd = (): Float64Array => {
    let left = parseMul();
    while (true) {
      skipWs();
      const ch = s[pos];
      if (ch === '+' || ch === '-') {
        pos++;
        const right = parseMul();
        const out = new Float64Array(n);
        for (let i = 0; i < n; i++) out[i] = ch === '+' ? left[i] + right[i] : left[i] - right[i];
        left = out;
      } else break;
    }
    return left;
  };

  const parseMul = (): Float64Array => {
    let left = parsePrimary();
    while (true) {
      skipWs();
      const ch = s[pos];
      if (ch === '*' || ch === '/') {
        pos++;
        const right = parsePrimary();
        const out = new Float64Array(n);
        for (let i = 0; i < n; i++) out[i] = ch === '*' ? left[i] * right[i] : right[i] === 0 ? 0 : left[i] / right[i];
        left = out;
      } else break;
    }
    return left;
  };

  const parsePrimary = (): Float64Array => {
    skipWs();
    if (s[pos] === '-') {
      pos++;
      const v = parsePrimary();
      for (let i = 0; i < n; i++) v[i] = -v[i];
      return v;
    }
    if (s[pos] === '(') {
      pos++;
      const v = parseAdd();
      skipWs();
      if (s[pos] === ')') pos++;
      return v;
    }

    const numM = s.slice(pos).match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
    if (numM) {
      pos += numM[0].length;
      return makeConst(Number(numM[0]));
    }

    // Trace token like V(OUT), V(A,B), I(R1), P(R1)
    const traceM = s.slice(pos).match(/^([VIPvip])\(([^)]+)\)/);
    if (traceM) {
      pos += traceM[0].length;
      const kind = traceM[1].toUpperCase();
      const inner = traceM[2].trim();
      if (kind === 'V' && inner.includes(',')) {
        const [a, b] = inner.split(',').map((x) => x.trim());
        const ta = ctx.getTrace(`V(${a})`) ?? makeConst(0);
        const tb = ctx.getTrace(`V(${b})`) ?? makeConst(0);
        const diff = new Float64Array(n);
        for (let i = 0; i < n; i++) diff[i] = ta[i] - tb[i];
        return diff;
      }
      const tr = ctx.getTrace(`${kind}(${inner})`);
      return tr ? new Float64Array(tr) : makeConst(0);
    }

    // Function calls: db(), abs(), d(), integ(), rms(), avg()
    const fnM = s.slice(pos).match(/^([A-Za-z_][A-Za-z0-9_]*)\(/);
    if (fnM) {
      const fn = fnM[1].toLowerCase();
      pos += fnM[0].length;
      const arg = parseAdd();
      skipWs();
      if (s[pos] === ')') pos++;
      const out = new Float64Array(n);
      if (fn === 'db') {
        for (let i = 0; i < n; i++) out[i] = 20 * Math.log10(Math.max(1e-12, Math.abs(arg[i])));
      } else if (fn === 'abs') {
        for (let i = 0; i < n; i++) out[i] = Math.abs(arg[i]);
      } else if (fn === 'd') {
        const dt = ctx.dt ?? 1e-4;
        for (let i = 1; i < n; i++) out[i] = (arg[i] - arg[i - 1]) / dt;
      } else if (fn === 'integ') {
        const dt = ctx.dt ?? 1e-4;
        let acc = 0;
        for (let i = 0; i < n; i++) {
          acc += arg[i] * dt;
          out[i] = acc;
        }
      } else if (fn === 'avg') {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += arg[i];
        out.fill(sum / Math.max(1, n));
      } else if (fn === 'rms') {
        let sq = 0;
        for (let i = 0; i < n; i++) sq += arg[i] * arg[i];
        out.fill(Math.sqrt(sq / Math.max(1, n)));
      }
      return out;
    }

    return makeConst(0);
  };

  return parseAdd();
}
