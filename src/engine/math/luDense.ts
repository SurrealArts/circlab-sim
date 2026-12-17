const SINGULAR_EPS = 1e-18;

/** Zero-allocation Dense Real LU solver with partial pivoting ($PA = LU$). */
export class DenseLU {
  readonly n: number;
  readonly matrix: Float64Array;
  readonly rhs: Float64Array;
  private readonly piv: Int32Array;
  private readonly work: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.matrix = new Float64Array(n * n);
    this.rhs = new Float64Array(n);
    this.piv = new Int32Array(n);
    this.work = new Float64Array(n);
  }

  clear(): void {
    this.matrix.fill(0);
    this.rhs.fill(0);
  }

  stamp(r: number, c: number, val: number): void {
    if (r < 0 || c < 0 || r >= this.n || c >= this.n) return;
    this.matrix[r * this.n + c] += val;
  }

  stampRhs(r: number, val: number): void {
    if (r < 0 || r >= this.n) return;
    this.rhs[r] += val;
  }

  factor(): boolean {
    const n = this.n;
    const a = this.matrix;
    const piv = this.piv;

    for (let k = 0; k < n; k++) {
      let maxVal = Math.abs(a[k * n + k]);
      let maxRow = k;
      for (let i = k + 1; i < n; i++) {
        const v = Math.abs(a[i * n + k]);
        if (v > maxVal) {
          maxVal = v;
          maxRow = i;
        }
      }
      if (!(maxVal > SINGULAR_EPS)) return false;

      piv[k] = maxRow;
      if (maxRow !== k) {
        const r1 = k * n;
        const r2 = maxRow * n;
        for (let j = 0; j < n; j++) {
          const tmp = a[r1 + j];
          a[r1 + j] = a[r2 + j];
          a[r2 + j] = tmp;
        }
      }

      const invDiag = 1.0 / a[k * n + k];
      for (let i = k + 1; i < n; i++) {
        const mult = (a[i * n + k] *= invDiag);
        if (mult === 0) continue;
        const ri = i * n;
        const rk = k * n;
        for (let j = k + 1; j < n; j++) {
          a[ri + j] -= mult * a[rk + j];
        }
      }
    }
    return true;
  }

  solve(out: Float64Array, customRhs?: Float64Array): void {
    const n = this.n;
    const a = this.matrix;
    const piv = this.piv;
    const src = customRhs ?? this.rhs;

    for (let i = 0; i < n; i++) out[i] = src[i];
    for (let k = 0; k < n; k++) {
      const p = piv[k];
      if (p !== k) {
        const tmp = out[k];
        out[k] = out[p];
        out[p] = tmp;
      }
    }

    for (let i = 1; i < n; i++) {
      let sum = out[i];
      const ri = i * n;
      for (let j = 0; j < i; j++) {
        sum -= a[ri + j] * out[j];
      }
      out[i] = sum;
    }

    for (let i = n - 1; i >= 0; i--) {
      let sum = out[i];
      const ri = i * n;
      for (let j = i + 1; j < n; j++) {
        sum -= a[ri + j] * out[j];
      }
      out[i] = sum / a[ri + i];
    }
  }

  /** Solves A^T * out = b reusing LU factors (A^T P^T = U^T L^T). */
  solveTranspose(b: Float64Array, out: Float64Array): void {
    const n = this.n;
    const a = this.matrix;
    const piv = this.piv;
    const w = this.work;

    for (let i = 0; i < n; i++) w[i] = b[i];

    // Forward solve U^T z = b
    for (let i = 0; i < n; i++) {
      let sum = w[i];
      for (let j = 0; j < i; j++) {
        sum -= a[j * n + i] * w[j];
      }
      w[i] = sum / a[i * n + i];
    }

    // Back solve L^T y = z
    for (let i = n - 1; i >= 0; i--) {
      let sum = w[i];
      for (let j = i + 1; j < n; j++) {
        sum -= a[j * n + i] * w[j];
      }
      w[i] = sum;
    }

    // Apply P^T in reverse pivot order
    for (let k = n - 1; k >= 0; k--) {
      const p = piv[k];
      if (p !== k) {
        const tmp = w[k];
        w[k] = w[p];
        w[p] = tmp;
      }
    }

    for (let i = 0; i < n; i++) out[i] = w[i];
  }
}

/** Zero-allocation Complex Dense LU solver with partial pivoting. */
export class ComplexDenseLU {
  readonly n: number;
  readonly re: Float64Array;
  readonly im: Float64Array;
  readonly rhsRe: Float64Array;
  readonly rhsIm: Float64Array;
  private readonly piv: Int32Array;
  private readonly workRe: Float64Array;
  private readonly workIm: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.re = new Float64Array(n * n);
    this.im = new Float64Array(n * n);
    this.rhsRe = new Float64Array(n);
    this.rhsIm = new Float64Array(n);
    this.piv = new Int32Array(n);
    this.workRe = new Float64Array(n);
    this.workIm = new Float64Array(n);
  }

  clear(): void {
    this.re.fill(0);
    this.im.fill(0);
    this.rhsRe.fill(0);
    this.rhsIm.fill(0);
  }

  stamp(r: number, c: number, valRe: number, valIm: number): void {
    if (r < 0 || c < 0 || r >= this.n || c >= this.n) return;
    const idx = r * this.n + c;
    this.re[idx] += valRe;
    this.im[idx] += valIm;
  }

  stampRhs(r: number, valRe: number, valIm: number): void {
    if (r < 0 || r >= this.n) return;
    this.rhsRe[r] += valRe;
    this.rhsIm[r] += valIm;
  }

  factor(): boolean {
    const n = this.n;
    const re = this.re;
    const im = this.im;
    const piv = this.piv;

    for (let k = 0; k < n; k++) {
      let maxMagSq = re[k * n + k] * re[k * n + k] + im[k * n + k] * im[k * n + k];
      let maxRow = k;
      for (let i = k + 1; i < n; i++) {
        const rr = re[i * n + k];
        const ii = im[i * n + k];
        const m = rr * rr + ii * ii;
        if (m > maxMagSq) {
          maxMagSq = m;
          maxRow = i;
        }
      }
      if (!(maxMagSq > SINGULAR_EPS * SINGULAR_EPS)) return false;

      piv[k] = maxRow;
      if (maxRow !== k) {
        const r1 = k * n;
        const r2 = maxRow * n;
        for (let j = 0; j < n; j++) {
          const tr = re[r1 + j];
          const ti = im[r1 + j];
          re[r1 + j] = re[r2 + j];
          im[r1 + j] = im[r2 + j];
          re[r2 + j] = tr;
          im[r2 + j] = ti;
        }
      }

      const dr = re[k * n + k];
      const di = im[k * n + k];
      const denom = dr * dr + di * di;
      const rk = k * n;

      for (let i = k + 1; i < n; i++) {
        const ri = i * n;
        const ar = re[ri + k];
        const ai = im[ri + k];
        if (ar === 0 && ai === 0) continue;
        // mult = a[i,k] / a[k,k]
        const mr = (ar * dr + ai * di) / denom;
        const mi = (ai * dr - ar * di) / denom;
        re[ri + k] = mr;
        im[ri + k] = mi;

        for (let j = k + 1; j < n; j++) {
          const kr = re[rk + j];
          const ki = im[rk + j];
          if (kr === 0 && ki === 0) continue;
          re[ri + j] -= mr * kr - mi * ki;
          im[ri + j] -= mr * ki + mi * kr;
        }
      }
    }
    return true;
  }

  solve(outRe: Float64Array, outIm: Float64Array, customRe?: Float64Array, customIm?: Float64Array): void {
    const n = this.n;
    const re = this.re;
    const im = this.im;
    const piv = this.piv;
    const sr = customRe ?? this.rhsRe;
    const si = customIm ?? this.rhsIm;

    for (let i = 0; i < n; i++) {
      outRe[i] = sr[i];
      outIm[i] = si[i];
    }

    for (let k = 0; k < n; k++) {
      const p = piv[k];
      if (p !== k) {
        const tr = outRe[k];
        const ti = outIm[k];
        outRe[k] = outRe[p];
        outIm[k] = outIm[p];
        outRe[p] = tr;
        outIm[p] = ti;
      }
    }

    for (let i = 1; i < n; i++) {
      let sumR = outRe[i];
      let sumI = outIm[i];
      const ri = i * n;
      for (let j = 0; j < i; j++) {
        const lr = re[ri + j];
        const li = im[ri + j];
        const xr = outRe[j];
        const xi = outIm[j];
        sumR -= lr * xr - li * xi;
        sumI -= lr * xi + li * xr;
      }
      outRe[i] = sumR;
      outIm[i] = sumI;
    }

    for (let i = n - 1; i >= 0; i--) {
      let sumR = outRe[i];
      let sumI = outIm[i];
      const ri = i * n;
      for (let j = i + 1; j < n; j++) {
        const ur = re[ri + j];
        const ui = im[ri + j];
        const xr = outRe[j];
        const xi = outIm[j];
        sumR -= ur * xr - ui * xi;
        sumI -= ur * xi + ui * xr;
      }
      const dr = re[ri + i];
      const di = im[ri + i];
      const denom = dr * dr + di * di;
      outRe[i] = (sumR * dr + sumI * di) / denom;
      outIm[i] = (sumI * dr - sumR * di) / denom;
    }
  }

  solveTranspose(bRe: Float64Array, bIm: Float64Array, outRe: Float64Array, outIm: Float64Array): void {
    const n = this.n;
    const re = this.re;
    const im = this.im;
    const piv = this.piv;
    const wr = this.workRe;
    const wi = this.workIm;

    for (let i = 0; i < n; i++) {
      wr[i] = bRe[i];
      wi[i] = bIm[i];
    }

    // U^T z = b
    for (let i = 0; i < n; i++) {
      let sr = wr[i];
      let si = wi[i];
      for (let j = 0; j < i; j++) {
        const ur = re[j * n + i];
        const ui = im[j * n + i];
        sr -= ur * wr[j] - ui * wi[j];
        si -= ur * wi[j] + ui * wr[j];
      }
      const dr = re[i * n + i];
      const di = im[i * n + i];
      const denom = dr * dr + di * di;
      wr[i] = (sr * dr + si * di) / denom;
      wi[i] = (si * dr - sr * di) / denom;
    }

    // L^T y = z
    for (let i = n - 1; i >= 0; i--) {
      let sr = wr[i];
      let si = wi[i];
      for (let j = i + 1; j < n; j++) {
        const lr = re[j * n + i];
        const li = im[j * n + i];
        sr -= lr * wr[j] - li * wi[j];
        si -= lr * wi[j] + li * wr[j];
      }
      wr[i] = sr;
      wi[i] = si;
    }

    // P^T reverse swaps
    for (let k = n - 1; k >= 0; k--) {
      const p = piv[k];
      if (p !== k) {
        const tr = wr[k];
        const ti = wi[k];
        wr[k] = wr[p];
        wi[k] = wi[p];
        wr[p] = tr;
        wi[p] = ti;
      }
    }

    for (let i = 0; i < n; i++) {
      outRe[i] = wr[i];
      outIm[i] = wi[i];
    }
  }
}
