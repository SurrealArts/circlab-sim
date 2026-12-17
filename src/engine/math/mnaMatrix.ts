import { ComplexDenseLU, DenseLU } from './luDense';
import { ComplexSparseLU, SparseLU } from './luSparse';

export const SPARSE_THRESHOLD = 48;

/**
 * Unified real MNA Matrix wrapper. Automatically picks DenseLU (N <= 48) or
 * SparseLU (N > 48), and supports fast snapshot/restore of the static linear core.
 */
export class MnaMatrix {
  readonly n: number;
  readonly isSparse: boolean;
  private dense?: DenseLU;
  private sparse?: SparseLU;
  private snapMatrix?: Float64Array;
  private snapRhs?: Float64Array;
  private snapTriplets?: Array<[number, number, number]>;

  constructor(n: number) {
    this.n = n;
    this.isSparse = n > SPARSE_THRESHOLD;
    if (this.isSparse) {
      this.sparse = new SparseLU(n);
    } else {
      this.dense = new DenseLU(n);
    }
  }

  clear(): void {
    this.dense?.clear();
    this.sparse?.clear();
  }

  stamp(r: number, c: number, val: number): void {
    if (val === 0) return;
    if (this.dense) this.dense.stamp(r, c, val);
    else this.sparse!.stamp(r, c, val);
  }

  stampRhs(r: number, val: number): void {
    if (val === 0) return;
    if (this.dense) this.dense.stampRhs(r, val);
    else this.sparse!.stampRhs(r, val);
  }

  /** Standard resistor/conductance MNA stamp between 1-based nodes (0 = GND). */
  stampConductance(n1: number, n2: number, g: number): void {
    if (g === 0) return;
    if (n1 > 0) this.stamp(n1 - 1, n1 - 1, g);
    if (n2 > 0) this.stamp(n2 - 1, n2 - 1, g);
    if (n1 > 0 && n2 > 0) {
      this.stamp(n1 - 1, n2 - 1, -g);
      this.stamp(n2 - 1, n1 - 1, -g);
    }
  }

  /** Current source flowing from nPlus -> nMinus (into nMinus, out of nPlus). */
  stampCurrentSource(nPlus: number, nMinus: number, current: number): void {
    if (current === 0) return;
    if (nPlus > 0) this.stampRhs(nPlus - 1, -current);
    if (nMinus > 0) this.stampRhs(nMinus - 1, current);
  }

  /** Ideal voltage source V(nPlus) - V(nMinus) = volts using branch row `vsRow` (0-based matrix index). */
  stampVoltageSource(nPlus: number, nMinus: number, vsRow: number, volts: number): void {
    if (nPlus > 0) {
      this.stamp(nPlus - 1, vsRow, 1);
      this.stamp(vsRow, nPlus - 1, 1);
    }
    if (nMinus > 0) {
      this.stamp(nMinus - 1, vsRow, -1);
      this.stamp(vsRow, nMinus - 1, -1);
    }
    this.stampRhs(vsRow, volts);
  }

  snapshotLinear(): void {
    if (this.dense) {
      if (!this.snapMatrix) this.snapMatrix = new Float64Array(this.dense.matrix.length);
      if (!this.snapRhs) this.snapRhs = new Float64Array(this.n);
      this.snapMatrix.set(this.dense.matrix);
      this.snapRhs.set(this.dense.rhs);
    } else if (this.sparse) {
      if (!this.snapRhs) this.snapRhs = new Float64Array(this.n);
      this.snapRhs.set(this.sparse.rhs);
      this.snapTriplets = this.sparse.exportTriplets();
    }
  }

  restoreLinear(): void {
    if (this.dense && this.snapMatrix && this.snapRhs) {
      this.dense.matrix.set(this.snapMatrix);
      this.dense.rhs.set(this.snapRhs);
    } else if (this.sparse && this.snapTriplets && this.snapRhs) {
      this.sparse.importTriplets(this.snapTriplets);
      this.sparse.rhs.set(this.snapRhs);
    }
  }

  restoreRhsOnly(): void {
    if (!this.snapRhs) return;
    if (this.dense) this.dense.rhs.set(this.snapRhs);
    else if (this.sparse) this.sparse.rhs.set(this.snapRhs);
  }

  factor(): boolean {
    if (this.n === 0) return true;
    return this.dense ? this.dense.factor() : this.sparse!.factor();
  }

  solve(out: Float64Array, customRhs?: Float64Array): void {
    if (this.n === 0) return;
    if (this.dense) this.dense.solve(out, customRhs);
    else this.sparse!.solve(out, customRhs);
  }

  solveTranspose(b: Float64Array, out: Float64Array): void {
    if (this.n === 0) return;
    if (this.dense) this.dense.solveTranspose(b, out);
    else this.sparse!.solveTranspose(b, out);
  }
}

/** Unified Complex MNA Matrix wrapper for `.ac`, RF Smith/S-parameters, and `.noise`. */
export class ComplexMnaMatrix {
  readonly n: number;
  readonly isSparse: boolean;
  private dense?: ComplexDenseLU;
  private sparse?: ComplexSparseLU;

  constructor(n: number) {
    this.n = n;
    this.isSparse = n > SPARSE_THRESHOLD;
    if (this.isSparse) this.sparse = new ComplexSparseLU(n);
    else this.dense = new ComplexDenseLU(n);
  }

  clear(): void {
    this.dense?.clear();
    this.sparse?.clear();
  }

  stamp(r: number, c: number, re: number, im: number): void {
    if (re === 0 && im === 0) return;
    if (this.dense) this.dense.stamp(r, c, re, im);
    else this.sparse!.stamp(r, c, re, im);
  }

  stampRhs(r: number, re: number, im: number): void {
    if (re === 0 && im === 0) return;
    if (this.dense) this.dense.stampRhs(r, re, im);
    else this.sparse!.stampRhs(r, re, im);
  }

  stampAdmittance(n1: number, n2: number, g: number, b: number): void {
    if (g === 0 && b === 0) return;
    if (n1 > 0) this.stamp(n1 - 1, n1 - 1, g, b);
    if (n2 > 0) this.stamp(n2 - 1, n2 - 1, g, b);
    if (n1 > 0 && n2 > 0) {
      this.stamp(n1 - 1, n2 - 1, -g, -b);
      this.stamp(n2 - 1, n1 - 1, -g, -b);
    }
  }

  stampCurrentSource(nPlus: number, nMinus: number, re: number, im: number): void {
    if (re === 0 && im === 0) return;
    if (nPlus > 0) this.stampRhs(nPlus - 1, -re, -im);
    if (nMinus > 0) this.stampRhs(nMinus - 1, re, im);
  }

  stampVoltageSource(nPlus: number, nMinus: number, vsRow: number, vRe: number, vIm: number): void {
    if (nPlus > 0) {
      this.stamp(nPlus - 1, vsRow, 1, 0);
      this.stamp(vsRow, nPlus - 1, 1, 0);
    }
    if (nMinus > 0) {
      this.stamp(nMinus - 1, vsRow, -1, 0);
      this.stamp(vsRow, nMinus - 1, -1, 0);
    }
    this.stampRhs(vsRow, vRe, vIm);
  }

  factor(): boolean {
    if (this.n === 0) return true;
    return this.dense ? this.dense.factor() : this.sparse!.factor();
  }

  solve(outRe: Float64Array, outIm: Float64Array): void {
    if (this.n === 0) return;
    if (this.dense) this.dense.solve(outRe, outIm);
    else this.sparse!.solve(outRe, outIm);
  }

  solveTranspose(bRe: Float64Array, bIm: Float64Array, outRe: Float64Array, outIm: Float64Array): void {
    if (this.n === 0) return;
    if (this.dense) this.dense.solveTranspose(bRe, bIm, outRe, outIm);
    else this.sparse!.solveTranspose(bRe, bIm, outRe, outIm);
  }
}
