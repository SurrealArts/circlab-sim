import { cAdd, cDiv, cMul, cSub, type Complex } from '../math/complex';
import type { PoleZeroPrototype } from './prototypes';

export type FilterResponseType = 'lp' | 'hp' | 'bp' | 'bs' | 'ap';

export interface SecondOrderSection {
  /** Numerator b2*s^2 + b1*s + b0 */
  b2: number;
  b1: number;
  b0: number;
  /** Denominator s^2 + (w0/Q)*s + w0^2 (or 1st order if isFirstOrder) */
  w0: number;
  q: number;
  isFirstOrder: boolean;
  polePair?: [Complex, Complex?];
  zeroPair?: [Complex, Complex?];
}

export interface FilterModel {
  family: PoleZeroPrototype['family'];
  response: FilterResponseType;
  order: number;
  fcHz: number;
  bwHz: number;
  poles: Complex[];
  zeros: Complex[];
  gain: number;
  sections: SecondOrderSection[];
}

function cSqrt(z: Complex): Complex {
  const r = Math.hypot(z.re, z.im);
  if (r === 0) return { re: 0, im: 0 };
  return {
    re: Math.sqrt(0.5 * (r + z.re)),
    im: Math.sqrt(0.5 * (r - z.re)) * (z.im < 0 ? -1 : 1)
  };
}

function splitBpQuadratic(b: number, w0: number, p: Complex): [Complex, Complex] {
  // s^2 - (B*p)*s + w0^2 = 0
  const bp = { re: b * p.re, im: b * p.im };
  const half = { re: 0.5 * bp.re, im: 0.5 * bp.im };
  const halfSq = cMul(half, half);
  const disc = cSqrt({ re: halfSq.re - w0 * w0, im: halfSq.im });
  return [cAdd(half, disc), cSub(half, disc)];
}

export function transformFilter(
  proto: PoleZeroPrototype,
  response: FilterResponseType,
  fcHz: number,
  bwHz?: number
): FilterModel {
  const wc = 2 * Math.PI * Math.max(1e-2, fcHz);
  const bw = 2 * Math.PI * Math.max(1e-2, bwHz ?? fcHz * 0.25);

  let poles: Complex[] = [];
  let zeros: Complex[] = [];
  const np = proto.poles.length;
  const nz = proto.zeros.length;

  if (response === 'lp') {
    poles = proto.poles.map((p) => ({ re: p.re * wc, im: p.im * wc }));
    zeros = proto.zeros.map((z) => ({ re: z.re * wc, im: z.im * wc }));
  } else if (response === 'hp') {
    poles = proto.poles.map((p) => cDiv({ re: wc, im: 0 }, p));
    zeros = proto.zeros.map((z) => cDiv({ re: wc, im: 0 }, z));
    for (let i = 0; i < np - nz; i++) zeros.push({ re: 0, im: 0 });
  } else if (response === 'bp') {
    for (const p of proto.poles) {
      const [p1, p2] = splitBpQuadratic(bw, wc, p);
      poles.push(p1, p2);
    }
    for (const z of proto.zeros) {
      const [z1, z2] = splitBpQuadratic(bw, wc, z);
      zeros.push(z1, z2);
    }
    for (let i = 0; i < np - nz; i++) zeros.push({ re: 0, im: 0 });
  } else if (response === 'bs') {
    for (const p of proto.poles) {
      const pInv = cDiv({ re: 1, im: 0 }, p);
      const [p1, p2] = splitBpQuadratic(bw, wc, pInv);
      poles.push(p1, p2);
    }
    for (const z of proto.zeros) {
      const zInv = cDiv({ re: 1, im: 0 }, z);
      const [z1, z2] = splitBpQuadratic(bw, wc, zInv);
      zeros.push(z1, z2);
    }
    for (let i = 0; i < np - nz; i++) {
      zeros.push({ re: 0, im: wc }, { re: 0, im: -wc });
    }
  } else {
    // All-pass: mirror LHP poles into RHP zeros
    poles = proto.poles.map((p) => ({ re: p.re * wc, im: p.im * wc }));
    zeros = poles.map((p) => ({ re: -p.re, im: p.im }));
  }

  // Compute exact overall gain constant `gain` such that passband target holds
  const wRef = response === 'lp' || response === 'bs' || response === 'ap' ? 0 : response === 'bp' ? wc : wc * 1e4;
  const targetMag = response === 'lp' || response === 'bs' ? proto.dcGain : 1;
  let magRaw = 1;
  for (const z of zeros) magRaw *= Math.hypot(-z.re, wRef - z.im);
  for (const p of poles) magRaw /= Math.hypot(-p.re, wRef - p.im);
  const gain = magRaw > 1e-30 ? targetMag / magRaw : 1;

  const sections = buildSecondOrderSections(poles, zeros, gain);

  return {
    family: proto.family,
    response,
    order: poles.length,
    fcHz,
    bwHz: bw / (2 * Math.PI),
    poles,
    zeros,
    gain,
    sections
  };
}

/** Pairs conjugate poles/zeros into Second-Order Sections sorted ascending by Q. */
export function buildSecondOrderSections(
  poles: Complex[],
  zeros: Complex[],
  totalGain: number
): SecondOrderSection[] {
  const usedP = new Uint8Array(poles.length);
  const poleGroups: Array<{ pair: [Complex, Complex?]; w0: number; q: number }> = [];

  for (let i = 0; i < poles.length; i++) {
    if (usedP[i]) continue;
    usedP[i] = 1;
    const p = poles[i];
    if (Math.abs(p.im) < 1e-6) {
      poleGroups.push({ pair: [p], w0: Math.abs(p.re), q: 0.5 });
    } else {
      let bestJ = -1;
      let bestDist = Infinity;
      for (let j = i + 1; j < poles.length; j++) {
        if (usedP[j]) continue;
        const d = Math.hypot(poles[j].re - p.re, poles[j].im + p.im);
        if (d < bestDist) {
          bestDist = d;
          bestJ = j;
        }
      }
      const p2 = bestJ >= 0 ? poles[bestJ] : { re: p.re, im: -p.im };
      if (bestJ >= 0) usedP[bestJ] = 1;
      const w0 = Math.hypot(p.re, p.im);
      const q = w0 / Math.max(1e-9, -2 * p.re);
      poleGroups.push({ pair: [p, p2], w0, q });
    }
  }

  // Pair zeros similarly
  const usedZ = new Uint8Array(zeros.length);
  const zeroGroups: Array<[Complex, Complex?]> = [];
  for (let i = 0; i < zeros.length; i++) {
    if (usedZ[i]) continue;
    usedZ[i] = 1;
    const z = zeros[i];
    if (Math.abs(z.im) < 1e-6) {
      // Look for another real zero to pair into a 2nd-order numerator if needed
      let pairReal = -1;
      for (let j = i + 1; j < zeros.length; j++) {
        if (!usedZ[j] && Math.abs(zeros[j].im) < 1e-6) {
          pairReal = j;
          break;
        }
      }
      if (pairReal >= 0) {
        usedZ[pairReal] = 1;
        zeroGroups.push([z, zeros[pairReal]]);
      } else {
        zeroGroups.push([z]);
      }
    } else {
      let bestJ = -1;
      let bestDist = Infinity;
      for (let j = i + 1; j < zeros.length; j++) {
        if (usedZ[j]) continue;
        const d = Math.hypot(zeros[j].re - z.re, zeros[j].im + z.im);
        if (d < bestDist) {
          bestDist = d;
          bestJ = j;
        }
      }
      const z2 = bestJ >= 0 ? zeros[bestJ] : { re: z.re, im: -z.im };
      if (bestJ >= 0) usedZ[bestJ] = 1;
      zeroGroups.push([z, z2]);
    }
  }

  // Sort poles ascending by Q (lowest Q first for dynamic range)
  poleGroups.sort((a, b) => a.q - b.q);

  const sections: SecondOrderSection[] = [];
  const remainingZeros = [...zeroGroups];

  for (const pg of poleGroups) {
    const isFirstOrder = pg.pair.length === 1;
    let assignedZ: [Complex, Complex?] | undefined;

    if (remainingZeros.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      remainingZeros.forEach((zg, idx) => {
        if (isFirstOrder && zg.length === 2) return;
        const zw0 = Math.hypot(zg[0].re, zg[0].im);
        const d = Math.abs(zw0 - pg.w0);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      });
      if (!(isFirstOrder && remainingZeros[bestIdx].length === 2)) {
        assignedZ = remainingZeros.splice(bestIdx, 1)[0];
      }
    }

    let b2 = 0;
    let b1 = 0;
    let b0 = pg.w0 * pg.w0;
    if (isFirstOrder) {
      b0 = pg.w0;
      if (assignedZ) {
        // s - z0
        b2 = 0;
        b1 = 1;
        b0 = -assignedZ[0].re;
      }
    } else if (assignedZ) {
      if (assignedZ.length === 2 && assignedZ[1]) {
        const z1 = assignedZ[0];
        const z2 = assignedZ[1];
        b2 = 1;
        b1 = -(z1.re + z2.re);
        b0 = z1.re * z2.re - z1.im * z2.im;
      } else {
        b2 = 0;
        b1 = 1;
        b0 = -assignedZ[0].re;
      }
    }

    sections.push({
      b2,
      b1,
      b0,
      w0: pg.w0,
      q: pg.q,
      isFirstOrder,
      polePair: pg.pair,
      zeroPair: assignedZ
    });
  }

  // Normalize product of sections so total gain matches `totalGain`
  if (sections.length > 0) {
    const wTest = 1e-3 * (sections[0].w0 || 1000);
    let prod = 1;
    let target = 1;
    for (const z of zeros) target *= Math.hypot(-z.re, wTest - z.im);
    for (const p of poles) target /= Math.hypot(-p.re, wTest - p.im);
    target *= totalGain;
    for (const sec of sections) {
      const sRe = 0;
      const sIm = wTest;
      const numMag = Math.hypot(sec.b0 - sec.b2 * wTest * wTest, sec.b1 * wTest);
      const denMag = sec.isFirstOrder
        ? Math.hypot(sec.w0, wTest)
        : Math.hypot(sec.w0 * sec.w0 - wTest * wTest, (sec.w0 / sec.q) * wTest);
      void sRe;
      void sIm;
      prod *= numMag / Math.max(1e-30, denMag);
    }
    const scale = prod > 1e-30 ? target / prod : 1;
    const perStage = Math.pow(scale, 1 / sections.length);
    for (const sec of sections) {
      sec.b2 *= perStage;
      sec.b1 *= perStage;
      sec.b0 *= perStage;
    }
  }

  return sections;
}

export function evalFilterComplex(model: FilterModel, freqHz: number): Complex {
  const w = 2 * Math.PI * freqHz;
  let num: Complex = { re: model.gain, im: 0 };
  let den: Complex = { re: 1, im: 0 };
  for (const z of model.zeros) {
    num = cMul(num, { re: -z.re, im: w - z.im });
  }
  for (const p of model.poles) {
    den = cMul(den, { re: -p.re, im: w - p.im });
  }
  return cDiv(num, den);
}

export function evalFilterBode(model: FilterModel, freqHz: number): { magDb: number; phaseDeg: number } {
  const h = evalFilterComplex(model, freqHz);
  return {
    magDb: 20 * Math.log10(Math.max(1e-12, Math.hypot(h.re, h.im))),
    phaseDeg: (Math.atan2(h.im, h.re) * 180) / Math.PI
  };
}

/** Exact analytical group delay $\tau_g(\omega)$ directly from poles & zeros (seconds). */
export function evalFilterGroupDelay(model: FilterModel, freqHz: number): number {
  const w = 2 * Math.PI * freqHz;
  let tau = 0;
  for (const p of model.poles) {
    const dw = w - p.im;
    tau += -p.re / (p.re * p.re + dw * dw);
  }
  for (const z of model.zeros) {
    const dw = w - z.im;
    tau += z.re / (z.re * z.re + dw * dw);
  }
  return tau;
}

/** Computes continuous-time step and impulse response via RK4 over cascaded SOS state space. */
export function evalFilterStepImpulse(
  model: FilterModel,
  durationS: number,
  samples = 300
): { times: Float64Array; step: Float64Array; impulse: Float64Array } {
  const times = new Float64Array(samples);
  const step = new Float64Array(samples);
  const impulse = new Float64Array(samples);
  const dt = durationS / Math.max(1, samples - 1);
  const sub = 4;
  const h = dt / sub;

  const nSec = model.sections.length;
  const x1 = new Float64Array(nSec);
  const x2 = new Float64Array(nSec);

  const stepCascade = (uIn: number): number => {
    let sig = uIn;
    for (let s = 0; s < nSec; s++) {
      const sec = model.sections[s];
      if (sec.isFirstOrder) {
        // dx1/dt = -w0*x1 + sig; y = b1*dx1/dt + b0*x1
        const deriv = (st: number) => -sec.w0 * st + sig;
        const k1 = deriv(x1[s]);
        const k2 = deriv(x1[s] + 0.5 * h * k1);
        const k3 = deriv(x1[s] + 0.5 * h * k2);
        const k4 = deriv(x1[s] + h * k3);
        x1[s] += (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
        const dx = -sec.w0 * x1[s] + sig;
        sig = sec.b1 * dx + sec.b0 * x1[s];
      } else {
        const w02 = sec.w0 * sec.w0;
        const a1 = sec.w0 / Math.max(1e-4, sec.q);
        const f = (s1: number, s2: number): [number, number] => [s2, sig - a1 * s2 - w02 * s1];
        const [k1a, k1b] = f(x1[s], x2[s]);
        const [k2a, k2b] = f(x1[s] + 0.5 * h * k1a, x2[s] + 0.5 * h * k1b);
        const [k3a, k3b] = f(x1[s] + 0.5 * h * k2a, x2[s] + 0.5 * h * k2b);
        const [k4a, k4b] = f(x1[s] + h * k3a, x2[s] + h * k3b);
        x1[s] += (h / 6) * (k1a + 2 * k2a + 2 * k3a + k4a);
        x2[s] += (h / 6) * (k1b + 2 * k2b + 2 * k3b + k4b);
        const x2dot = sig - a1 * x2[s] - w02 * x1[s];
        sig = sec.b2 * x2dot + sec.b1 * x2[s] + sec.b0 * x1[s];
      }
    }
    return sig;
  };

  for (let i = 0; i < samples; i++) {
    times[i] = i * dt;
    let y = 0;
    for (let k = 0; k < sub; k++) y = stepCascade(1.0);
    step[i] = y;
    impulse[i] = i === 0 ? y / dt : (step[i] - step[i - 1]) / dt;
  }

  return { times, step, impulse };
}
