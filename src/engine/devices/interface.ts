import type { ComplexMnaMatrix, MnaMatrix } from '../math/mnaMatrix';
import type { ComponentInstance } from '../model/types';

export type IntegrationMethod = 'trap' | 'be' | 'trbdf2_s1' | 'trbdf2_s2';

export const TRBDF2_GAMMA = 2 - Math.SQRT2;

export function effectiveDtScale(method: IntegrationMethod, dt: number): { isBe: boolean; effDt: number; scale: number } {
  if (method === 'be') return { isBe: true, effDt: dt, scale: 1 / dt };
  if (method === 'trbdf2_s1') {
    const eff = TRBDF2_GAMMA * dt;
    return { isBe: false, effDt: eff, scale: 2 / eff };
  }
  if (method === 'trbdf2_s2') {
    const eff = (1 - TRBDF2_GAMMA) * dt;
    return { isBe: true, effDt: eff, scale: 1 / eff };
  }
  return { isBe: false, effDt: dt, scale: 2 / dt };
}

export const VT_DEFAULT = 0.02585199; // kT/q at 300K
export const GMIN_DEFAULT = 1e-12;
export const KB = 1.380649e-23;
export const Q_E = 1.602176634e-19;

export interface DeviceVisualState {
  brightness?: number;
  rgb?: [number, number, number];
  blown?: boolean;
  relayClosed?: boolean;
  segCurrents?: number[];
  hexValue?: number;
  logicState?: 'HI' | 'LO' | 'MID' | 'HIZ';
  operatingRegion?: string;
  psuMode?: 'CV' | 'CC' | 'OFF';
  readingText?: string;
  motorAngle?: number;
  motorRpm?: number;
  matrixValues?: number[];
}

export interface DeviceState {
  /** Scratch/history floats for reactive & nonlinear devices */
  vPrev: number;
  iPrev: number;
  vStage?: number;
  iStage?: number;
  vPrev2?: number;
  iPrev2?: number;
  /** Nonlinear junction voltages from last NR step (pnjlim/fetlim) */
  vJunc1: number;
  vJunc2: number;
  /** Thermal/SOA accumulator */
  energyOverload: number;
  blown: boolean;
  /** Relay / logic / 555 / flip-flop discrete state */
  latch: number;
  latch2: number;
  prevClk: number;
  prevClk2: number;
  counter: number;
  /** TLine circular delay history */
  tlineBuf1?: Float64Array;
  tlineBuf2?: Float64Array;
  tlinePtr?: number;
  /** Non-volatile/latching digital memory (e.g., 16x4 SRAM) */
  mem?: Uint8Array;
  /** Digital pin output states (0 = LO, 1 = HI, -1 = HIZ) & pending transition time */
  digOut?: Int8Array;
  digPendingOut?: Int8Array;
  digTransitionTime?: number;
  /** Operating region string for UI */
  region?: string;
  /** Current per pin (aligned with catalog pins) */
  pinCurrents: Float64Array;
  /** Component total power dissipation (W) */
  powerW: number;
  visual: DeviceVisualState;
}

export function createDeviceState(pinCount: number): DeviceState {
  return {
    vPrev: 0,
    iPrev: 0,
    vJunc1: 0,
    vJunc2: 0,
    energyOverload: 0,
    blown: false,
    latch: 0,
    latch2: 0,
    prevClk: 0,
    prevClk2: 0,
    counter: 0,
    pinCurrents: new Float64Array(pinCount),
    powerW: 0,
    visual: {}
  };
}

export interface StampContext {
  mna: MnaMatrix;
  nodes: number[];
  extraRows: number[];
  internalNodes: number[];
  comp: ComponentInstance;
  state: DeviceState;
  params: Record<string, number>;
  time: number;
  sourceScale: number;
  gmin: number;
  isDc?: boolean;
}

export interface NonlinearStampContext extends StampContext {
  xPrev: Float64Array;
  xCur?: Float64Array;
  dt: number;
  isDc: boolean;
  /** Set to false if any junction step exceeded tolerance */
  converged: boolean;
  reltol: number;
  vntol: number;
  abstol: number;
}

export interface AcStampContext {
  mna: ComplexMnaMatrix;
  nodes: number[];
  extraRows: number[];
  internalNodes: number[];
  comp: ComponentInstance;
  state: DeviceState;
  params: Record<string, number>;
  omega: number;
  opSolution: Float64Array;
  /** Optional port excitation override for 2-port S-param extraction */
  activeRfPort?: number;
  rfExciteMag?: number;
}

export interface NoiseSource {
  nPlus: number;
  nMinus: number;
  /** Current noise PSD in A^2/Hz */
  psdA2PerHz: number;
  label: string;
}

export interface NoiseContext {
  nodes: number[];
  extraRows: number[];
  internalNodes: number[];
  comp: ComponentInstance;
  state: DeviceState;
  params: Record<string, number>;
  freqHz: number;
  tempK: number;
  opSolution: Float64Array;
}

export interface DigitalStepContext {
  nodes: number[];
  comp: ComponentInstance;
  state: DeviceState;
  x: Float64Array;
  time: number;
  dt: number;
}

export interface HistoryUpdateContext {
  nodes: number[];
  extraRows: number[];
  internalNodes: number[];
  comp: ComponentInstance;
  state: DeviceState;
  params: Record<string, number>;
  x: Float64Array;
  dt: number;
  method: IntegrationMethod;
  time: number;
}

export interface DeviceModel {
  extraVarCount(comp: ComponentInstance): number;
  internalNodeCount(comp: ComponentInstance): number;
  isNonlinear(comp: ComponentInstance): boolean;
  isDynamic(comp: ComponentInstance): boolean;
  stampLinear?(ctx: StampContext): void;
  stampDc?(ctx: StampContext): void;
  stampTransient?(ctx: StampContext, method: IntegrationMethod, dt: number): void;
  /** Return false if NR needs another iteration */
  stampNonlinear?(ctx: NonlinearStampContext): boolean;
  stampAC?(ctx: AcStampContext): void;
  noiseGenerators?(ctx: NoiseContext): NoiseSource[];
  /** Returns true if a digital output changed (triggers 2-step BE damper / breakpoint) */
  stepDigital?(ctx: DigitalStepContext): boolean;
  updateHistory(ctx: HistoryUpdateContext): void;
  toSpiceLine?(comp: ComponentInstance, nodeNames: string[]): string;
}

/**
 * SPICE3 `pnjlim` logarithmic junction voltage limiter.
 * Returns `{ vLimited, limited }` where `limited` forces another NR iteration.
 */
export function pnjlim(vNew: number, vOld: number, vt: number, vCrit: number): { v: number; limited: boolean } {
  if (vNew > vCrit && Math.abs(vNew - vOld) > 2 * vt) {
    if (vOld > 0) {
      const arg = 1 + (vNew - vOld) / vt;
      if (arg > 0) {
        return { v: vOld + vt * Math.log(arg), limited: true };
      }
      return { v: vCrit, limited: true };
    }
    return { v: vt * Math.log(Math.max(vNew / vt, 1e-12)), limited: true };
  }
  return { v: vNew, limited: false };
}

/** Safe exponential evaluation with linear tangential continuation above expMax (40). */
export function safeExp(arg: number): { val: number; deriv: number } {
  const LIM = 40;
  if (arg > LIM) {
    const e = Math.exp(LIM);
    return { val: e * (1 + (arg - LIM)), deriv: e };
  }
  if (arg < -80) {
    return { val: Math.exp(-80), deriv: Math.exp(-80) };
  }
  const e = Math.exp(arg);
  return { val: e, deriv: e };
}

/** MOSFET / JFET step limiter across Vth and pinch-off boundaries. */
export function fetlim(vNew: number, vOld: number, vTo: number): { v: number; limited: boolean } {
  const vtstlo = Math.abs(vOld - vTo) + 1.0;
  const vtsthi = 2 * Math.abs(vOld - vTo) + 2.0;
  const dv = vNew - vOld;
  if (vNew > vTo && vOld <= vTo) {
    const clamped = Math.min(vNew, vTo + 1.0);
    return { v: clamped, limited: clamped !== vNew };
  }
  if (vNew < vTo && vOld >= vTo) {
    const clamped = Math.max(vNew, vTo - 1.0);
    return { v: clamped, limited: clamped !== vNew };
  }
  if (Math.abs(dv) > vtsthi) {
    return { v: vOld + Math.sign(dv) * vtstlo, limited: true };
  }
  return { v: vNew, limited: false };
}

export function nodeV(x: Float64Array, node: number): number {
  return node > 0 ? x[node - 1] : 0;
}

export function pNum(comp: ComponentInstance, key: string, fallback: number, globalParams: Record<string, number>): number {
  const raw = comp.params[key];
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (typeof raw === 'string') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
    if (raw.startsWith('{') && raw.endsWith('}')) {
      const k = raw.slice(1, -1).trim();
      if (Number.isFinite(globalParams[k])) return globalParams[k];
    }
  }
  return fallback;
}
