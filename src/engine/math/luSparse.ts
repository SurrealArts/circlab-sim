const SINGULAR_EPS = 1e-18;

/**
 * Compressed sparse-row/column LU solver with dynamic fill-in and pre-allocated
 * scratch workspaces for large MNA matrices (N > 48).
 */
export class SparseLU {
  readonly n: number;
  readonly rhs: Float64Array;
  private readonly rows: Map<number, number>[];
  // Factored storage: L (strictly lower per row), U (diag + upper per row)
  private lCols: Int32Array[] = [];
  private lVals: Float64Array[] = [];
  private uCols: Int32Array[] = [];
  private uVals: Float64Array[] = [];
  private diag: Float64Array;
  private piv: Int32Array;
  private workRow: Float64Array;
  private workTouched: Int32Array;
  private workMark: Uint8Array;
  private workVec: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.rhs = new Float64Array(n);
    this.rows = Array.from({ length: n }, () => new Map<number, number>());
    this.diag = new Float64Array(n);
    this.piv = new Int32Array(n);
    this.workRow = new Float64Array(n);
    this.workTouched = new Int32Array(n);
    this.workMark = new Uint8Array(n);
    this.workVec = new Float64Array(n);
    this.lCols = Array.from({ length: n }, () => new Int32Array(0));
    this.lVals = Array.from({ length: n }, () => new Float64Array(0));
    this.uCols = Array.from({ length: n }, () => new Int32Array(0));
    this.uVals = Array.from({ length: n }, () => new Float64Array(0));
  }

  clear(): void {
    this.rhs.fill(0);
    for (let i = 0; i < this.n; i++) this.rows[i].clear();
  }

  stamp(r: number, c: number, val: number): void {
    if (r < 0 || c < 0 || r >= this.n || c >= this.n || val === 0) return;
    const row = this.rows[r];
    row.set(c, (row.get(c) ?? 0) + val);
  }

  stampRhs(r: number, val: number): void {
    if (r < 0 || r >= this.n) return;
    this.rhs[r] += val;
  }

  /** Export a snapshot of non-zeros for fast linear restore. */
  exportTriplets(): Array<[number, number, number]> {
    const out: Array<[number, number, number]> = [];
    for (let r = 0; r < this.n; r++) {
      for (const [c, v] of this.rows[r]) {
        if (v !== 0) out.push([r, c, v]);
      }
    }
    return out;
  }

  importTriplets(triplets: Array<[number, number, number]>): void {
    for (let i = 0; i < this.n; i++) this.rows[i].clear();
    for (let i = 0; i < triplets.length; i++) {
      const [r, c, v] = triplets[i];
      this.rows[r].set(c, v);
    }
  }

  factor(): boolean {
    const n = this.n;
    // Copy active rows into mutable sparse work maps
    const active: Map<number, number>[] = this.rows.map((m) => new Map(m));
    const colToRows: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
    for (let r = 0; r < n; r++) {
      for (const c of active[r].keys()) {
        colToRows[c].add(r);
      }
    }

    const work = this.workRow;
    const mark = this.workMark;
    const touched = this.workTouched;

    for (let k = 0; k < n; k++) {
      // Partial pivoting in column k over rows >= k
      let maxVal = 0;
      let maxRow = -1;
      for (const r of colToRows[k]) {
        if (r < k) continue;
        const v = Math.abs(active[r].get(k) ?? 0);
        if (v > maxVal) {
          maxVal = v;
          maxRow = r;
        }
      }
      if (maxRow === -1 || !(maxVal > SINGULAR_EPS)) return false;

      this.piv[k] = maxRow;
      if (maxRow !== k) {
        // Update colToRows indices for swapped rows k and maxRow
        for (const c of active[k].keys()) {
          colToRows[c].delete(k);
        }
        for (const c of active[maxRow].keys()) {
          colToRows[c].delete(maxRow);
        }
        const tmp = active[k];
        active[k] = active[maxRow];
        active[maxRow] = tmp;
        for (const c of active[k].keys()) {
          colToRows[c].add(k);
        }
        for (const c of active[maxRow].keys()) {
          colToRows[c].add(maxRow);
        }
      }

      // Split pivot row k into L[k, <k], diag[k], U[k, >k]
      const pivotRow = active[k];
      const d = pivotRow.get(k) ?? 0;
      this.diag[k] = d;
      const invD = 1.0 / d;

      const lc: number[] = [];
      const lv: number[] = [];
      const uc: number[] = [];
      const uv: number[] = [];
      for (const [c, v] of pivotRow) {
        if (c < k && v !== 0) {
          lc.push(c);
          lv.push(v);
        } else if (c > k && v !== 0) {
          uc.push(c);
          uv.push(v);
        }
      }
      this.lCols[k] = Int32Array.from(lc);
      this.lVals[k] = Float64Array.from(lv);
      this.uCols[k] = Int32Array.from(uc);
      this.uVals[k] = Float64Array.from(uv);

      // Eliminate column k from rows > k
      const elimRows = Array.from(colToRows[k]).filter((r) => r > k);
      for (let ei = 0; ei < elimRows.length; ei++) {
        const i = elimRows[ei];
        const rowMap = active[i];
        const aik = rowMap.get(k) ?? 0;
        if (aik === 0) continue;
        const mult = aik * invD;
        rowMap.set(k, mult); // store L multiplier in place

        // Scatter row i > k into dense work vector for fast sparse SAXPY
        let tCount = 0;
        for (const [c, v] of rowMap) {
          if (c > k) {
            work[c] = v;
            mark[c] = 1;
            touched[tCount++] = c;
          }
        }
        for (let uj = 0; uj < uc.length; uj++) {
          const c = uc[uj];
          const delta = mult * uv[uj];
          if (mark[c] === 0) {
            mark[c] = 1;
            work[c] = -delta;
            touched[tCount++] = c;
            colToRows[c].add(i);
          } else {
            work[c] -= delta;
          }
        }
        for (let ti = 0; ti < tCount; ti++) {
          const c = touched[ti];
          rowMap.set(c, work[c]);
          mark[c] = 0;
          work[c] = 0;
        }
      }
    }

    return true;
  }

  solve(out: Float64Array, customRhs?: Float64Array): void {
    const n = this.n;
    const src = customRhs ?? this.rhs;
    for (let i = 0; i < n; i++) out[i] = src[i];

    for (let k = 0; k < n; k++) {
      const p = this.piv[k];
      if (p !== k) {
        const tmp = out[k];
        out[k] = out[p];
        out[p] = tmp;
      }
    }

    // Forward substitution L y = P b
    for (let i = 1; i < n; i++) {
      const cols = this.lCols[i];
      const vals = this.lVals[i];
      let sum = out[i];
      for (let idx = 0; idx < cols.length; idx++) {
        sum -= vals[idx] * out[cols[idx]];
      }
      out[i] = sum;
    }

    // Back substitution U x = y
    for (let i = n - 1; i >= 0; i--) {
      const cols = this.uCols[i];
      const vals = this.uVals[i];
      let sum = out[i];
      for (let idx = 0; idx < cols.length; idx++) {
        sum -= vals[idx] * out[cols[idx]];
      }
      out[i] = sum / this.diag[i];
    }
  }

  solveTranspose(b: Float64Array, out: Float64Array): void {
    const n = this.n;
    const w = this.workVec;
    for (let i = 0; i < n; i++) w[i] = b[i];

    // Forward solve U^T z = b (push row i down into U[i, >i])
    for (let i = 0; i < n; i++) {
      const z = (w[i] /= this.diag[i]);
      const cols = this.uCols[i];
      const vals = this.uVals[i];
      for (let idx = 0; idx < cols.length; idx++) {
        w[cols[idx]] -= vals[idx] * z;
      }
    }

    // Back solve L^T y = z (push row i up into L[i, <i])
    for (let i = n - 1; i >= 0; i--) {
      const yi = w[i];
      const cols = this.lCols[i];
      const vals = this.lVals[i];
      for (let idx = 0; idx < cols.length; idx++) {
        w[cols[idx]] -= vals[idx] * yi;
      }
    }

    for (let k = n - 1; k >= 0; k--) {
      const p = this.piv[k];
      if (p !== k) {
        const tmp = w[k];
        w[k] = w[p];
        w[p] = tmp;
      }
    }

    for (let i = 0; i < n; i++) out[i] = w[i];
  }
}

/** Sparse Complex LU solver for large AC/RF/Noise networks. */
export class ComplexSparseLU {
  readonly n: number;
  readonly rhsRe: Float64Array;
  readonly rhsIm: Float64Array;
  private readonly rows: Map<number, { re: number; im: number }>[];
  private lCols: Int32Array[] = [];
  private lRe: Float64Array[] = [];
  private lIm: Float64Array[] = [];
  private uCols: Int32Array[] = [];
  private uRe: Float64Array[] = [];
  private uIm: Float64Array[] = [];
  private diagRe: Float64Array;
  private diagIm: Float64Array;
  private piv: Int32Array;
  private workRe: Float64Array;
  private workIm: Float64Array;
  private workTouched: Int32Array;
  private workMark: Uint8Array;
  private vecRe: Float64Array;
  private vecIm: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.rhsRe = new Float64Array(n);
    this.rhsIm = new Float64Array(n);
    this.rows = Array.from({ length: n }, () => new Map());
    this.diagRe = new Float64Array(n);
    this.diagIm = new Float64Array(n);
    this.piv = new Int32Array(n);
    this.workRe = new Float64Array(n);
    this.workIm = new Float64Array(n);
    this.workTouched = new Int32Array(n);
    this.workMark = new Uint8Array(n);
    this.vecRe = new Float64Array(n);
    this.vecIm = new Float64Array(n);
  }

  clear(): void {
    this.rhsRe.fill(0);
    this.rhsIm.fill(0);
    for (let i = 0; i < this.n; i++) this.rows[i].clear();
  }

  stamp(r: number, c: number, valRe: number, valIm: number): void {
    if (r < 0 || c < 0 || r >= this.n || c >= this.n || (valRe === 0 && valIm === 0)) return;
    const row = this.rows[r];
    const prev = row.get(c);
    if (prev) {
      prev.re += valRe;
      prev.im += valIm;
    } else {
      row.set(c, { re: valRe, im: valIm });
    }
  }

  stampRhs(r: number, valRe: number, valIm: number): void {
    if (r < 0 || r >= this.n) return;
    this.rhsRe[r] += valRe;
    this.rhsIm[r] += valIm;
  }

  factor(): boolean {
    const n = this.n;
    const active = this.rows.map((m) => {
      const copy = new Map<number, { re: number; im: number }>();
      for (const [c, v] of m) copy.set(c, { re: v.re, im: v.im });
      return copy;
    });
    const colToRows: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
    for (let r = 0; r < n; r++) {
      for (const c of active[r].keys()) colToRows[c].add(r);
    }

    this.lCols = new Array(n);
    this.lRe = new Array(n);
    this.lIm = new Array(n);
    this.uCols = new Array(n);
    this.uRe = new Array(n);
    this.uIm = new Array(n);

    const wr = this.workRe;
    const wi = this.workIm;
    const mark = this.workMark;
    const touched = this.workTouched;

    for (let k = 0; k < n; k++) {
      let maxMagSq = 0;
      let maxRow = -1;
      for (const r of colToRows[k]) {
        if (r < k) continue;
        const v = active[r].get(k);
        if (!v) continue;
        const m = v.re * v.re + v.im * v.im;
        if (m > maxMagSq) {
          maxMagSq = m;
          maxRow = r;
        }
      }
      if (maxRow === -1 || !(maxMagSq > SINGULAR_EPS * SINGULAR_EPS)) return false;

      this.piv[k] = maxRow;
      if (maxRow !== k) {
        for (const c of active[k].keys()) colToRows[c].delete(k);
        for (const c of active[maxRow].keys()) colToRows[c].delete(maxRow);
        const tmp = active[k];
        active[k] = active[maxRow];
        active[maxRow] = tmp;
        for (const c of active[k].keys()) colToRows[c].add(k);
        for (const c of active[maxRow].keys()) colToRows[c].add(maxRow);
      }

      const pivotRow = active[k];
      const dv = pivotRow.get(k)!;
      const dr = dv.re;
      const di = dv.im;
      const denom = dr * dr + di * di;
      this.diagRe[k] = dr;
      this.diagIm[k] = di;

      const lc: number[] = [];
      const lr: number[] = [];
      const li: number[] = [];
      const uc: number[] = [];
      const ur: number[] = [];
      const ui: number[] = [];
      for (const [c, v] of pivotRow) {
        if (c < k && (v.re !== 0 || v.im !== 0)) {
          lc.push(c);
          lr.push(v.re);
          li.push(v.im);
        } else if (c > k && (v.re !== 0 || v.im !== 0)) {
          uc.push(c);
          ur.push(v.re);
          ui.push(v.im);
        }
      }
      this.lCols[k] = Int32Array.from(lc);
      this.lRe[k] = Float64Array.from(lr);
      this.lIm[k] = Float64Array.from(li);
      this.uCols[k] = Int32Array.from(uc);
      this.uRe[k] = Float64Array.from(ur);
      this.uIm[k] = Float64Array.from(ui);

      const elimRows = Array.from(colToRows[k]).filter((r) => r > k);
      for (let ei = 0; ei < elimRows.length; ei++) {
        const i = elimRows[ei];
        const rowMap = active[i];
        const ak = rowMap.get(k);
        if (!ak || (ak.re === 0 && ak.im === 0)) continue;

        const mr = (ak.re * dr + ak.im * di) / denom;
        const mi = (ak.im * dr - ak.re * di) / denom;
        ak.re = mr;
        ak.im = mi;

        let tCount = 0;
        for (const [c, v] of rowMap) {
          if (c > k) {
            wr[c] = v.re;
            wi[c] = v.im;
            mark[c] = 1;
            touched[tCount++] = c;
          }
        }
        for (let uj = 0; uj < uc.length; uj++) {
          const c = uc[uj];
          const prodR = mr * ur[uj] - mi * ui[uj];
          const prodI = mr * ui[uj] + mi * ur[uj];
          if (mark[c] === 0) {
            mark[c] = 1;
            wr[c] = -prodR;
            wi[c] = -prodI;
            touched[tCount++] = c;
            colToRows[c].add(i);
          } else {
            wr[c] -= prodR;
            wi[c] -= prodI;
          }
        }
        for (let ti = 0; ti < tCount; ti++) {
          const c = touched[ti];
          rowMap.set(c, { re: wr[c], im: wi[c] });
          mark[c] = 0;
          wr[c] = 0;
          wi[c] = 0;
        }
      }
    }

    return true;
  }

  solve(outRe: Float64Array, outIm: Float64Array, customRe?: Float64Array, customIm?: Float64Array): void {
    const n = this.n;
    const sr = customRe ?? this.rhsRe;
    const si = customIm ?? this.rhsIm;
    for (let i = 0; i < n; i++) {
      outRe[i] = sr[i];
      outIm[i] = si[i];
    }

    for (let k = 0; k < n; k++) {
      const p = this.piv[k];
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
      const cols = this.lCols[i];
      const lr = this.lRe[i];
      const li = this.lIm[i];
      let sumR = outRe[i];
      let sumI = outIm[i];
      for (let idx = 0; idx < cols.length; idx++) {
        const c = cols[idx];
        const xr = outRe[c];
        const xi = outIm[c];
        sumR -= lr[idx] * xr - li[idx] * xi;
        sumI -= lr[idx] * xi + li[idx] * xr;
      }
      outRe[i] = sumR;
      outIm[i] = sumI;
    }

    for (let i = n - 1; i >= 0; i--) {
      const cols = this.uCols[i];
      const ur = this.uRe[i];
      const ui = this.uIm[i];
      let sumR = outRe[i];
      let sumI = outIm[i];
      for (let idx = 0; idx < cols.length; idx++) {
        const c = cols[idx];
        const xr = outRe[c];
        const xi = outIm[c];
        sumR -= ur[idx] * xr - ui[idx] * xi;
        sumI -= ur[idx] * xi + ui[idx] * xr;
      }
      const dr = this.diagRe[i];
      const di = this.diagIm[i];
      const denom = dr * dr + di * di;
      outRe[i] = (sumR * dr + sumI * di) / denom;
      outIm[i] = (sumI * dr - sumR * di) / denom;
    }
  }

  solveTranspose(bRe: Float64Array, bIm: Float64Array, outRe: Float64Array, outIm: Float64Array): void {
    const n = this.n;
    const wr = this.vecRe;
    const wi = this.vecIm;
    for (let i = 0; i < n; i++) {
      wr[i] = bRe[i];
      wi[i] = bIm[i];
    }

    for (let i = 0; i < n; i++) {
      const dr = this.diagRe[i];
      const di = this.diagIm[i];
      const denom = dr * dr + di * di;
      const zr = (wr[i] * dr + wi[i] * di) / denom;
      const zi = (wi[i] * dr - wr[i] * di) / denom;
      wr[i] = zr;
      wi[i] = zi;
      const cols = this.uCols[i];
      const ur = this.uRe[i];
      const ui = this.uIm[i];
      for (let idx = 0; idx < cols.length; idx++) {
        const c = cols[idx];
        wr[c] -= ur[idx] * zr - ui[idx] * zi;
        wi[c] -= ur[idx] * zi + ui[idx] * zr;
      }
    }

    for (let i = n - 1; i >= 0; i--) {
      const yr = wr[i];
      const yi = wi[i];
      const cols = this.lCols[i];
      const lr = this.lRe[i];
      const li = this.lIm[i];
      for (let idx = 0; idx < cols.length; idx++) {
        const c = cols[idx];
        wr[c] -= lr[idx] * yr - li[idx] * yi;
        wi[c] -= lr[idx] * yi + li[idx] * yr;
      }
    }

    for (let k = n - 1; k >= 0; k--) {
      const p = this.piv[k];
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
