import { cAdd, cDiv, cMul, cSub, type Complex } from '../math/complex';

export type FilterFamily = 'butterworth' | 'chebyshev1' | 'chebyshev2' | 'bessel' | 'elliptic' | 'custom';

export interface FilterDesignSpec {
  order: number;
  rippleDb?: number;
  stopAttenDb?: number;
}

export interface PoleZeroPrototype {
  family: FilterFamily;
  order: number;
  poles: Complex[];
  zeros: Complex[];
  dcGain: number;
}

function cSqrt(z: Complex): Complex {
  const r = Math.hypot(z.re, z.im);
  if (r === 0) return { re: 0, im: 0 };
  const re = Math.sqrt(0.5 * (r + z.re));
  const im = Math.sqrt(0.5 * (r - z.re)) * (z.im < 0 ? -1 : 1);
  return { re, im };
}

function cSin(z: Complex): Complex {
  return {
    re: Math.sin(z.re) * Math.cosh(z.im),
    im: Math.cos(z.re) * Math.sinh(z.im)
  };
}

function cCos(z: Complex): Complex {
  return {
    re: Math.cos(z.re) * Math.cosh(z.im),
    im: -Math.sin(z.re) * Math.sinh(z.im)
  };
}

function cAsin(z: Complex): Complex {
  // -j * ln(j*z + sqrt(1 - z^2))
  const z2 = cMul(z, z);
  const root = cSqrt({ re: 1 - z2.re, im: -z2.im });
  const arg = { re: -z.im + root.re, im: z.re + root.im };
  const mag = Math.hypot(arg.re, arg.im);
  const ang = Math.atan2(arg.im, arg.re);
  // -j * (ln(mag) + j*ang) = ang - j*ln(mag)
  return { re: ang, im: -Math.log(Math.max(1e-30, mag)) };
}

function agm(a: number, b: number): number {
  let x = a;
  let y = b;
  for (let i = 0; i < 20; i++) {
    const nx = 0.5 * (x + y);
    const ny = Math.sqrt(x * y);
    x = nx;
    y = ny;
    if (Math.abs(x - y) <= 1e-15 * x) break;
  }
  return x;
}

function landenSequence(k0: number): number[] {
  const ks = [k0];
  let k = k0;
  while (k > 1e-15 && ks.length < 16) {
    const kp = Math.sqrt(Math.max(0, 1 - k * k));
    k = (1 - kp) / (1 + kp);
    ks.push(k);
  }
  return ks;
}

function cdElliptic(u: Complex, ks: number[]): Complex {
  let v = cCos({ re: (Math.PI * u.re) / 2, im: (Math.PI * u.im) / 2 });
  for (let n = ks.length - 1; n >= 1; n--) {
    const kn = ks[n];
    const invV = cDiv({ re: 1, im: 0 }, v);
    const denom = { re: invV.re + kn * v.re, im: invV.im + kn * v.im };
    v = cDiv({ re: 1 + kn, im: 0 }, denom);
  }
  return v;
}

function snElliptic(u: Complex, ks: number[]): Complex {
  return cdElliptic({ re: 1 - u.re, im: -u.im }, ks);
}

/** Inverse Jacobi elliptic function sn^-1(w, k)/K(k) via ascending Landen recursion (Orfanidis). */
function asneElliptic(wIn: Complex, k0: number): Complex {
  const ks = landenSequence(k0);
  let w = wIn;
  for (let n = 1; n < ks.length; n++) {
    const kPrev = ks[n - 1];
    const kn = ks[n];
    const kw = { re: kPrev * w.re, im: kPrev * w.im };
    const kw2 = cMul(kw, kw);
    const root = cSqrt({ re: 1 - kw2.re, im: -kw2.im });
    const denom = { re: (1 + kn) * (1 + root.re), im: (1 + kn) * root.im };
    // Exact Landen step: w_n = (2 * w_{n-1}) / ((1 + k_n) * (1 + sqrt(1 - (k_{n-1}*w_{n-1})^2)))
    w = cDiv({ re: 2 * w.re, im: 2 * w.im }, denom);
  }
  const a = cAsin(w);
  return { re: (2 / Math.PI) * a.re, im: (2 / Math.PI) * a.im };
}

/** Finds all roots of reverse Bessel polynomial via Aberth-Ehrlich iteration. */
function besselNormalizedPoles(N: number): Complex[] {
  // Reverse Bessel polynomial theta_N(s): coeff[k] for s^k (ascending)
  let prev2 = [1];
  let prev1 = [1, 1];
  let coeffs = N === 1 ? prev1 : prev2;
  if (N >= 2) {
    for (let n = 2; n <= N; n++) {
      const cur = new Array<number>(n + 1).fill(0);
      for (let k = 0; k < prev1.length; k++) cur[k] += (2 * n - 1) * prev1[k];
      for (let k = 0; k < prev2.length; k++) cur[k + 2] += prev2[k];
      prev2 = prev1;
      prev1 = cur;
      coeffs = cur;
    }
  }
  // Normalize by leading coeff coeffs[N] = 1
  const lead = coeffs[N];
  const p = coeffs.map((c) => c / lead);

  const evalPoly = (z: Complex): { val: Complex; deriv: Complex } => {
    let val: Complex = { re: p[N], im: 0 };
    let deriv: Complex = { re: 0, im: 0 };
    for (let k = N - 1; k >= 0; k--) {
      deriv = cAdd(cMul(deriv, z), val);
      val = { re: val.re * z.re - val.im * z.im + p[k], im: val.re * z.im + val.im * z.re };
    }
    return { val, deriv };
  };

  // Initial circle guesses in LHP
  const roots: Complex[] = [];
  const r0 = Math.max(1, N * 1.1);
  for (let k = 0; k < N; k++) {
    const theta = Math.PI * (0.55 + (0.9 * (k + 0.5)) / N);
    roots.push({ re: r0 * Math.cos(theta), im: r0 * Math.sin(theta) });
  }

  for (let iter = 0; iter < 50; iter++) {
    let maxStep = 0;
    for (let i = 0; i < N; i++) {
      const zi = roots[i];
      const { val, deriv } = evalPoly(zi);
      const w = cDiv(val, deriv);
      let sumInv: Complex = { re: 0, im: 0 };
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        sumInv = cAdd(sumInv, cDiv({ re: 1, im: 0 }, cSub(zi, roots[j])));
      }
      const corr = cDiv(w, cSub({ re: 1, im: 0 }, cMul(w, sumInv)));
      roots[i] = cSub(zi, corr);
      maxStep = Math.max(maxStep, Math.hypot(corr.re, corr.im));
    }
    if (maxStep < 1e-13) break;
  }

  // Scale so -3 dB magnitude cutoff occurs at omega = 1
  const magSqAt = (w: number): number => {
    let num = 1;
    let den = 1;
    for (const pk of roots) {
      const mr = -pk.re;
      const mi = -pk.im;
      num *= mr * mr + mi * mi;
      const dr = -pk.re;
      const di = w - pk.im;
      den *= dr * dr + di * di;
    }
    return num / den;
  };

  let lo = 0.2;
  let hi = N * 2.5;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (magSqAt(mid) > 0.5) lo = mid;
    else hi = mid;
  }
  const w3db = 0.5 * (lo + hi);
  return roots.map((r) => ({ re: r.re / w3db, im: r.im / w3db }));
}

export function designFilterPrototype(
  family: FilterFamily,
  spec: FilterDesignSpec
): PoleZeroPrototype {
  const N = Math.max(1, Math.min(12, Math.round(spec.order)));
  const rp = Math.max(0.01, spec.rippleDb ?? 1.0);
  const rs = Math.max(6, spec.stopAttenDb ?? 40);

  if (family === 'butterworth') {
    const poles: Complex[] = [];
    for (let k = 1; k <= N; k++) {
      const ang = (Math.PI * (2 * k + N - 1)) / (2 * N);
      poles.push({ re: Math.cos(ang), im: Math.sin(ang) });
    }
    return { family, order: N, poles, zeros: [], dcGain: 1 };
  }

  if (family === 'chebyshev1') {
    const eps = Math.sqrt(Math.pow(10, rp / 10) - 1);
    const mu = Math.asinh(1 / eps) / N;
    const poles: Complex[] = [];
    for (let k = 1; k <= N; k++) {
      const theta = ((2 * k - 1) * Math.PI) / (2 * N);
      poles.push({
        re: -Math.sinh(mu) * Math.sin(theta),
        im: Math.cosh(mu) * Math.cos(theta)
      });
    }
    const dcGain = N % 2 === 0 ? 1 / Math.sqrt(1 + eps * eps) : 1;
    return { family, order: N, poles, zeros: [], dcGain };
  }

  if (family === 'chebyshev2') {
    const eps = 1 / Math.sqrt(Math.pow(10, rs / 10) - 1);
    const mu = Math.asinh(1 / eps) / N;
    const poles: Complex[] = [];
    const zeros: Complex[] = [];
    for (let k = 1; k <= N; k++) {
      const theta = ((2 * k - 1) * Math.PI) / (2 * N);
      const pInv: Complex = {
        re: -Math.sinh(mu) * Math.sin(theta),
        im: Math.cosh(mu) * Math.cos(theta)
      };
      poles.push(cDiv({ re: 1, im: 0 }, pInv));
      if (!(N % 2 === 1 && k === (N + 1) / 2)) {
        zeros.push({ re: 0, im: 1 / Math.cos(theta) });
      }
    }
    return { family, order: N, poles, zeros, dcGain: 1 };
  }

  if (family === 'bessel') {
    return { family, order: N, poles: besselNormalizedPoles(N), zeros: [], dcGain: 1 };
  }

  if (family === 'elliptic') {
    // Orfanidis exact Landen-transformation Elliptic LP prototype (passband edge = 1)
    const epsP = Math.sqrt(Math.pow(10, rp / 10) - 1);
    const epsS = Math.sqrt(Math.pow(10, rs / 10) - 1);
    const k1 = Math.min(0.999999, epsP / epsS);
    const k1p = Math.sqrt(1 - k1 * k1);
    const K1 = Math.PI / (2 * agm(1, k1p));
    const K1p = Math.PI / (2 * agm(1, k1));
    const q1 = Math.exp((-Math.PI * K1p) / K1);
    const q = Math.pow(q1, 1 / N);

    let num = 0;
    let den = 1;
    for (let m = 0; m <= 6; m++) num += Math.pow(q, m * (m + 1));
    for (let m = 1; m <= 6; m++) den += 2 * Math.pow(q, m * m);
    const k = Math.min(0.999999, 4 * Math.sqrt(q) * Math.pow(num / den, 2));
    const ks = landenSequence(k);

    const v0Complex = asneElliptic({ re: 0, im: 1 / epsP }, k1);
    const v0: Complex = { re: -v0Complex.im / N, im: v0Complex.re / N }; // (-j/N) * asne

    const poles: Complex[] = [];
    const zeros: Complex[] = [];
    const L = Math.floor(N / 2);

    for (let i = 1; i <= L; i++) {
      const ui = (2 * i - 1) / N;
      const cdZ = cdElliptic({ re: ui, im: 0 }, ks);
      const zVal = cDiv({ re: 0, im: 1 }, { re: k * cdZ.re, im: k * cdZ.im });
      zeros.push(zVal, { re: zVal.re, im: -zVal.im });

      const cdP = cdElliptic({ re: ui - v0.im, im: -v0.re }, ks);
      //Wait: u - j*v0 where v0 is real: u_arg = { re: ui, im: -v0.re }?
      // Let's keep full complex u - j*v0: j*v0 = { re: -v0.im, im: v0.re }
      void cdP;
      const argP: Complex = { re: ui + v0.im, im: -v0.re };
      const pCd = cdElliptic(argP, ks);
      // p = j * cd(...)
      const pVal: Complex = { re: -pCd.im, im: pCd.re };
      if (pVal.re > 0) pVal.re = -pVal.re;
      poles.push(pVal, { re: pVal.re, im: -pVal.im });
    }

    if (N % 2 === 1) {
      // Real pole: p0 = j * sn(j * v0, k)
      const arg0: Complex = { re: -v0.im, im: v0.re };
      const sn0 = snElliptic(arg0, ks);
      const p0: Complex = { re: -sn0.im, im: sn0.re };
      if (p0.re > 0) p0.re = -p0.re;
      poles.push(p0);
    }

    const dcGain = N % 2 === 0 ? 1 / Math.sqrt(1 + epsP * epsP) : 1;
    return { family, order: N, poles, zeros, dcGain };
  }

  // Custom default 2nd-order Butterworth seed
  return designFilterPrototype('butterworth', { order: N });
}

// Keep cSin unused export check happy if needed
export { cSin };
