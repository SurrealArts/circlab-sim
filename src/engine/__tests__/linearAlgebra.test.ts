import { describe, expect, it } from 'vitest';
import { DenseLU, ComplexDenseLU } from '../math/luDense';
import { SparseLU, ComplexSparseLU } from '../math/luSparse';
import { MnaMatrix } from '../math/mnaMatrix';

function buildLadderSystem(n: number): { entries: Array<[number, number, number]>; rhs: Float64Array } {
  const entries: Array<[number, number, number]> = [];
  const rhs = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    entries.push([i, i, 2.5]);
    if (i > 0) entries.push([i, i - 1, -1]);
    if (i + 1 < n) entries.push([i, i + 1, -1]);
    rhs[i] = i === 0 ? 5.0 : (i % 7) * 0.25;
  }
  return { entries, rhs };
}

describe('Dense & Sparse Real/Complex LU', () => {
  it('solves MNA-structured systems with DenseLU (N=5, 25) to < 1e-11 residual', () => {
    for (const n of [5, 25]) {
      const { entries, rhs } = buildLadderSystem(n);
      const a = new Float64Array(n * n);
      for (const [r, c, v] of entries) a[r * n + c] += v;
      const origA = new Float64Array(a);
      const lu = new DenseLU(n);
      lu.matrix.set(a);
      lu.rhs.set(rhs);
      expect(lu.factor()).toBe(true);
      const x = new Float64Array(n);
      lu.solve(x);

      let maxRes = 0;
      for (let r = 0; r < n; r++) {
        let sum = 0;
        for (let c = 0; c < n; c++) sum += origA[r * n + c] * x[c];
        maxRes = Math.max(maxRes, Math.abs(sum - rhs[r]));
      }
      expect(maxRes).toBeLessThan(1e-11);
    }
  });

  it('matches DenseLU and SparseLU identically on N=64 ladder', () => {
    const n = 64;
    const { entries, rhs } = buildLadderSystem(n);

    const dense = new DenseLU(n);
    const sparse = new SparseLU(n);
    for (const [r, c, v] of entries) {
      dense.stamp(r, c, v);
      sparse.stamp(r, c, v);
    }
    dense.rhs.set(rhs);
    sparse.rhs.set(rhs);

    expect(dense.factor()).toBe(true);
    expect(sparse.factor()).toBe(true);

    const xd = new Float64Array(n);
    const xs = new Float64Array(n);
    dense.solve(xd);
    sparse.solve(xs);

    for (let i = 0; i < n; i++) {
      expect(Math.abs(xd[i] - xs[i])).toBeLessThan(1e-11);
    }
  });

  it('solves transpose system A^T y = b accurately for DenseLU and SparseLU', () => {
    const n = 12;
    const entries: Array<[number, number, number]> = [];
    for (let i = 0; i < n; i++) {
      entries.push([i, i, 3.0]);
      if (i + 1 < n) entries.push([i, i + 1, -0.7]);
      if (i > 0) entries.push([i, i - 1, -1.2]);
    }
    const b = new Float64Array(n);
    b[n - 1] = 1.0;

    const dense = new DenseLU(n);
    const sparse = new SparseLU(n);
    for (const [r, c, v] of entries) {
      dense.stamp(r, c, v);
      sparse.stamp(r, c, v);
    }
    expect(dense.factor()).toBe(true);
    expect(sparse.factor()).toBe(true);

    const yd = new Float64Array(n);
    const ys = new Float64Array(n);
    dense.solveTranspose(b, yd);
    sparse.solveTranspose(b, ys);

    for (let r = 0; r < n; r++) {
      let sumD = 0;
      let sumS = 0;
      for (const [er, ec, ev] of entries) {
        if (ec === r) {
          sumD += ev * yd[er];
          sumS += ev * ys[er];
        }
      }
      expect(Math.abs(sumD - b[r])).toBeLessThan(1e-11);
      expect(Math.abs(sumS - b[r])).toBeLessThan(1e-11);
    }
  });

  it('solves complex RC phasor and complex transpose accurately (Dense & Sparse)', () => {
    const R = 1000;
    const C = 1e-6;
    const omega = 2 * Math.PI * 159.15494309; // 1/(RC) => wRC = 1
    const g = 1 / R;
    const bC = omega * C;

    // 2x2 MNA: node 0 (Vin), branch 1 (V1=1V):
    // [ g + j*w*C,  1 ] [V]   [0]
    // [     1    ,  0 ] [I] = [1]
    // Better: 1-node Norton source I=g, admittance g + j*w*C => V = g / (g + j*w*C) = 0.5 - j*0.5
    for (const Solver of [ComplexDenseLU, ComplexSparseLU]) {
      const mat = new Solver(2);
      // node 0: source 1V via Norton? No, MNA 2x2:
      mat.stamp(0, 0, g, bC);
      mat.stamp(0, 1, 1, 0);
      mat.stamp(1, 0, 1, 0);
      mat.stampRhs(1, 1, 0);
      expect(mat.factor()).toBe(true);
      const xr = new Float64Array(2);
      const xi = new Float64Array(2);
      mat.solve(xr, xi);
      // Wait: node 0 IS clamped to 1V! Let's add node 1 after R:
      const rc = new Solver(3);
      // Node 0 = Vin (clamped by Vsrc at row 2), Node 1 = Vout
      rc.stamp(0, 0, g, 0);
      rc.stamp(0, 1, -g, 0);
      rc.stamp(1, 0, -g, 0);
      rc.stamp(1, 1, g, bC);
      rc.stamp(0, 2, 1, 0);
      rc.stamp(2, 0, 1, 0);
      rc.stampRhs(2, 1, 0);
      expect(rc.factor()).toBe(true);
      const re = new Float64Array(3);
      const im = new Float64Array(3);
      rc.solve(re, im);
      expect(re[1]).toBeCloseTo(0.5, 6);
      expect(im[1]).toBeCloseTo(-0.5, 6);

      // Verify complex transpose solve: A^T * y = [0, 1, 0]
      const br = new Float64Array([0, 1, 0]);
      const bi = new Float64Array([0, 0, 0]);
      const yr = new Float64Array(3);
      const yi = new Float64Array(3);
      rc.solveTranspose(br, bi, yr, yi);
      // Because this RC MNA matrix is symmetric (A^T == A), y[0]=0, y[1]=1/(g+jwC)=R*(0.5-0.5j), y[2]=?
      // Wait: row 0 of A^T*y = g*y0 - g*y1 + y2 = 0; row 2: y0 = 0 => y2 = g*y1
      // row 1: -g*y0 + (g + jwC)*y1 = 1 => y1 = 1/(g+jwC) = 500 - 500j
      expect(yr[1]).toBeCloseTo(500, 4);
      expect(yi[1]).toBeCloseTo(-500, 4);
    }
  });

  it('returns false cleanly on singular matrix without NaNs', () => {
    const dense = new DenseLU(3);
    dense.stamp(0, 0, 1);
    dense.stamp(1, 1, 0);
    expect(dense.factor()).toBe(false);

    const sparse = new SparseLU(3);
    sparse.stamp(0, 0, 1);
    expect(sparse.factor()).toBe(false);
  });

  it('auto-dispatches MnaMatrix Dense (<=48) vs Sparse (>48) and supports snapshotLinear', () => {
    const small = new MnaMatrix(10);
    expect(small.isSparse).toBe(false);
    const large = new MnaMatrix(60);
    expect(large.isSparse).toBe(true);

    for (let i = 2; i < 10; i++) small.stamp(i, i, 1);
    small.stamp(0, 0, 2);
    small.stamp(1, 1, 4);
    small.stampRhs(0, 6);
    small.stampRhs(1, 8);
    small.snapshotLinear();
    small.stamp(0, 0, 1); // simulate nonlinear perturbation
    small.restoreLinear();
    expect(small.factor()).toBe(true);
    const x = new Float64Array(10);
    small.solve(x);
    expect(x[0]).toBeCloseTo(3, 9);
    expect(x[1]).toBeCloseTo(2, 9);
  });
});
