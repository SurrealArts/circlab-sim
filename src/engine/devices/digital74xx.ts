import { getComponentPins } from '../model/subcircuit';
import type { ComponentInstance, PinDef } from '../model/types';
import {
  GMIN_DEFAULT,
  nodeV,
  pNum,
  type DeviceModel,
  type DigitalStepContext,
  type HistoryUpdateContext,
  type StampContext
} from './interface';

const G_HIZ = 1e-9;

interface FamilyElectrical {
  rIn: number;
  rOutH: number;
  rOutL: number;
  vIhFrac: number;
  vIlFrac: number;
  vIhAbs?: number;
  vIlAbs?: number;
  vOlOffset: number;
  vOhDrop: number;
}

const FAMILY_HC: FamilyElectrical = {
  rIn: 1e9,
  rOutH: 45,
  rOutL: 45,
  vIhFrac: 0.65,
  vIlFrac: 0.30,
  vOlOffset: 0.0,
  vOhDrop: 0.0
};

const FAMILY_LS: FamilyElectrical = {
  rIn: 40e3,
  rOutH: 120,
  rOutL: 25,
  vIhFrac: 0.4,
  vIlFrac: 0.16,
  vIhAbs: 2.0,
  vIlAbs: 0.8,
  vOlOffset: 0.1,
  vOhDrop: 0.8
};

export function getFamily(comp: ComponentInstance): FamilyElectrical {
  return String(comp.params.family ?? '74HC') === '74LS' ? FAMILY_LS : FAMILY_HC;
}

// Cache pin-name -> pin-index and PinDef[] per component type + dipMode
const pinMapCache = new Map<string, Record<string, number>>();
const pinListCache = new Map<string, PinDef[]>();

export function getPinsCached(comp: ComponentInstance): { pins: PinDef[]; map: Record<string, number> } {
  const dip = Number(comp.params.dipMode ?? 0) === 1 ? 1 : 0;
  const key = `${comp.type}:${dip}`;
  let map = pinMapCache.get(key);
  let pins = pinListCache.get(key);
  if (!map || !pins) {
    pins = getComponentPins(comp);
    map = {};
    pins.forEach((p, idx) => {
      map![p.name] = idx;
    });
    pinMapCache.set(key, map);
    pinListCache.set(key, pins);
  }
  return { pins, map };
}

interface RailInfo {
  powered: boolean;
  nVcc: number;
  nGnd: number;
  vdd: number;
  vss: number;
}

export function readRails(comp: ComponentInstance, nodes: number[], x?: Float64Array): RailInfo {
  const dip = Number(comp.params.dipMode ?? 0) === 1;
  if (!dip) {
    return { powered: true, nVcc: 0, nGnd: 0, vdd: 5.0, vss: 0.0 };
  }
  const { map } = getPinsCached(comp);
  const iVcc = map.VCC;
  const iGnd = map.GND;
  if (iVcc === undefined || iGnd === undefined) {
    return { powered: false, nVcc: 0, nGnd: 0, vdd: 0, vss: 0 };
  }
  const nVcc = nodes[iVcc] ?? 0;
  const nGnd = nodes[iGnd] ?? 0;
  if (!x) {
    return { powered: nVcc !== nGnd && nVcc > 0, nVcc, nGnd, vdd: 5.0, vss: 0.0 };
  }
  const vVcc = nodeV(x, nVcc);
  const vGnd = nodeV(x, nGnd);
  const diff = vVcc - vGnd;
  return {
    powered: diff >= 2.0 && diff <= 18.0,
    nVcc,
    nGnd,
    vdd: vVcc,
    vss: vGnd
  };
}

export function readLogicBit(
  x: Float64Array,
  node: number,
  rails: RailInfo,
  fam: FamilyElectrical,
  defaultHigh = false
): number {
  if (node === 0 && !defaultHigh) return 0;
  const v = nodeV(x, node) - rails.vss;
  const vth = fam.vIhAbs !== undefined ? 0.5 * (fam.vIhAbs + (fam.vIlAbs ?? 0.8)) : 0.5 * (rails.vdd - rails.vss);
  return v >= vth ? 1 : 0;
}

function ensureDigArrays(state: DigitalStepContext['state'], pinCount: number): {
  digOut: Int8Array;
  pending: Int8Array;
  times: Float64Array;
} {
  if (!state.digOut || state.digOut.length !== pinCount) {
    state.digOut = new Int8Array(pinCount).fill(-2); // -2 = uninitialized sentinel
  }
  if (!state.digPendingOut || state.digPendingOut.length !== pinCount) {
    state.digPendingOut = new Int8Array(pinCount).fill(-2);
  }
  if (!state.tlineBuf2 || state.tlineBuf2.length !== pinCount) {
    state.tlineBuf2 = new Float64Array(pinCount).fill(-1);
  }
  return { digOut: state.digOut, pending: state.digPendingOut, times: state.tlineBuf2 };
}

/**
 * Apply next desired output vector across pins with optional propagation delay `tpd`.
 * Returns true if any active output logic level actually changed in `state.digOut`.
 */
export function commitDigitalOutputs(
  ctx: DigitalStepContext,
  desired: Int8Array,
  tpd: number
): boolean {
  const { digOut, pending, times } = ensureDigArrays(ctx.state, desired.length);
  const immediate = ctx.time === 0 && ctx.dt <= 1e-6;
  let anyChanged = false;

  for (let i = 0; i < desired.length; i++) {
    const target = desired[i];
    if (target === -2) continue;

    if (digOut[i] === -2 || immediate || tpd <= ctx.dt) {
      if (digOut[i] !== target) {
        digOut[i] = target;
        anyChanged = true;
      }
      pending[i] = target;
      times[i] = -1;
      continue;
    }

    // Event-driven t_pd scheduling when tpd > dt
    if (times[i] >= 0 && ctx.time >= times[i] - 1e-15) {
      if (digOut[i] !== pending[i]) {
        digOut[i] = pending[i];
        anyChanged = true;
      }
      times[i] = -1;
    }

    if (target !== digOut[i]) {
      if (times[i] < 0 || pending[i] !== target) {
        pending[i] = target;
        times[i] = ctx.time + tpd;
      }
    } else if (times[i] >= 0 && pending[i] !== target) {
      times[i] = -1;
    }
  }
  return anyChanged;
}

/** Stamp weak 40k pull-ups on active-low TTL control inputs (~LT, ~BI, ~RBI, ~PRE, ~CLR, etc.) */
function stampControlPullUps(ctx: StampContext, pinNames: string[], isDip: boolean): void {
  const { map } = getPinsCached(ctx.comp);
  const gPull = 1 / 40e3;
  const nVcc = isDip ? (ctx.nodes[map.VCC] ?? 0) : 0;
  for (const name of pinNames) {
    const idx = map[name];
    if (idx === undefined) continue;
    const node = ctx.nodes[idx] ?? 0;
    if (node <= 0) continue;
    if (isDip) {
      if (nVcc > 0) ctx.mna.stampConductance(node, nVcc, gPull);
    } else {
      ctx.mna.stampConductance(node, 0, gPull);
      ctx.mna.stampCurrentSource(0, node, gPull * 5.0 * ctx.sourceScale);
    }
  }
}

/** Stamp all driven outputs in `state.digOut` using Norton equivalents (fast & branch-free) */
export function stampDigitalOutputs(
  ctx: StampContext,
  outputPinNames: string[],
  openCollectorLowOnly = false,
  pullUpInputs: string[] = []
): void {
  const isDip = Number(ctx.comp.params.dipMode ?? 0) === 1;
  const { pins, map } = getPinsCached(ctx.comp);
  const fam = getFamily(ctx.comp);
  const { digOut } = ensureDigArrays(ctx.state, pins.length);

  if (pullUpInputs.length > 0) {
    stampControlPullUps(ctx, pullUpInputs, isDip);
  }

  // Clamp DIP standby leakage on VCC->GND (~1 mA equivalent 5k)
  if (isDip && map.VCC !== undefined && map.GND !== undefined) {
    const nVcc = ctx.nodes[map.VCC] ?? 0;
    const nGnd = ctx.nodes[map.GND] ?? 0;
    if (nVcc > 0) ctx.mna.stampConductance(nVcc, nGnd, 1e-4);
  }

  const nGndRef = isDip && map.GND !== undefined ? (ctx.nodes[map.GND] ?? 0) : 0;
  const nVccRef = isDip && map.VCC !== undefined ? (ctx.nodes[map.VCC] ?? 0) : 0;

  // Stamp weak input/pin leakage on every non-GND pin so unconnected digital inputs never leave 0 diagonals
  for (let i = 0; i < ctx.nodes.length; i++) {
    const nPin = ctx.nodes[i] ?? 0;
    if (nPin > 0 && nPin !== nGndRef) {
      ctx.mna.stampConductance(nPin, nGndRef, G_HIZ);
    }
  }

  for (const name of outputPinNames) {
    const idx = map[name];
    if (idx === undefined) continue;
    const nOut = ctx.nodes[idx] ?? 0;
    if (nOut <= 0) continue;

    const val = digOut[idx];
    if (val === 0) {
      // Logic LOW: pull to GND/VSS via rOutL
      const g = 1 / fam.rOutL;
      ctx.mna.stampConductance(nOut, nGndRef, g);
      if (!openCollectorLowOnly && fam.vOlOffset !== 0) {
        ctx.mna.stampCurrentSource(nGndRef, nOut, g * fam.vOlOffset * ctx.sourceScale);
      }
    } else if (val === 1 && !openCollectorLowOnly) {
      // Logic HIGH: pull toward VCC / 5V via rOutH
      const g = 1 / fam.rOutH;
      if (isDip) {
        ctx.mna.stampConductance(nOut, nVccRef, g);
        if (fam.vOhDrop !== 0) {
          ctx.mna.stampCurrentSource(nOut, nVccRef, g * fam.vOhDrop * ctx.sourceScale);
        }
      } else {
        const vTarget = Math.max(0, 5.0 - fam.vOhDrop);
        ctx.mna.stampConductance(nOut, 0, g);
        ctx.mna.stampCurrentSource(0, nOut, g * vTarget * ctx.sourceScale);
      }
    } else {
      // Hi-Z (-1) or uninitialized (-2) or OC HIGH
      ctx.mna.stampConductance(nOut, 0, G_HIZ);
    }
  }
}

function updateDigitalPinCurrents(ctx: HistoryUpdateContext, outputPinNames: string[], openCollectorLowOnly = false): void {
  const isDip = Number(ctx.comp.params.dipMode ?? 0) === 1;
  const { pins, map } = getPinsCached(ctx.comp);
  const fam = getFamily(ctx.comp);
  const digOut = ctx.state.digOut;
  const vss = isDip && map.GND !== undefined ? nodeV(ctx.x, ctx.nodes[map.GND] ?? 0) : 0;
  const vdd = isDip && map.VCC !== undefined ? nodeV(ctx.x, ctx.nodes[map.VCC] ?? 0) : 5.0;

  let totalOutCurrent = 0;
  for (let i = 0; i < pins.length; i++) ctx.state.pinCurrents[i] = 0;

  if (digOut) {
    for (const name of outputPinNames) {
      const idx = map[name];
      if (idx === undefined) continue;
      const vPin = nodeV(ctx.x, ctx.nodes[idx] ?? 0);
      const st = digOut[idx];
      let cur = 0;
      if (st === 0) {
        const vT = openCollectorLowOnly ? vss : vss + fam.vOlOffset;
        cur = (vPin - vT) / fam.rOutL;
      } else if (st === 1 && !openCollectorLowOnly) {
        const vT = Math.max(vss, vdd - fam.vOhDrop);
        cur = (vPin - vT) / fam.rOutH;
      }
      ctx.state.pinCurrents[idx] = cur;
      totalOutCurrent += Math.abs(cur);
    }
  }
  ctx.state.powerW = totalOutCurrent * 0.25;
}

// =========================================================================
// Interactive Logic Input, Logic Probe & Square Clock
// =========================================================================

export const LogicInputModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const st = Number(ctx.comp.params.state ?? 0) === 1;
    const vHigh = pNum(ctx.comp, 'vHigh', 5, ctx.params);
    const vLow = pNum(ctx.comp, 'vLow', 0, ctx.params);
    const vTarget = (st ? vHigh : vLow) * ctx.sourceScale;
    const g = 1 / 25;
    ctx.mna.stampConductance(ctx.nodes[0], 0, g);
    ctx.mna.stampCurrentSource(0, ctx.nodes[0], g * vTarget);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const st = Number(ctx.comp.params.state ?? 0) === 1;
    const vHigh = pNum(ctx.comp, 'vHigh', 5, ctx.params);
    const vLow = pNum(ctx.comp, 'vLow', 0, ctx.params);
    const v = nodeV(ctx.x, ctx.nodes[0]);
    const i = ((st ? vHigh : vLow) - v) / 25;
    ctx.state.pinCurrents[0] = i;
    ctx.state.visual.logicState = st ? 'HI' : 'LO';
  }
};

export const LogicOutputModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    ctx.mna.stampConductance(ctx.nodes[0], 0, GMIN_DEFAULT);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const v = nodeV(ctx.x, ctx.nodes[0]);
    const vThresh = pNum(ctx.comp, 'vThresh', 2.0, ctx.params);
    ctx.state.pinCurrents[0] = 0;
    ctx.state.visual.logicState = v >= vThresh ? 'HI' : 'LO';
  }
};

export const ClockModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const freq = Math.max(0.01, pNum(ctx.comp, 'freq', 2, ctx.params));
    const vHigh = pNum(ctx.comp, 'vHigh', 5, ctx.params);
    const vLow = pNum(ctx.comp, 'vLow', 0, ctx.params);
    const duty = Math.max(0.05, Math.min(0.95, pNum(ctx.comp, 'duty', 0.5, ctx.params)));
    const phase = (ctx.time * freq) % 1;
    const hi = ctx.time === 0 ? false : phase < duty;
    const vTarget = (hi ? vHigh : vLow) * ctx.sourceScale;
    const g = 1 / 25;
    ctx.mna.stampConductance(ctx.nodes[0], 0, g);
    ctx.mna.stampCurrentSource(0, ctx.nodes[0], g * vTarget);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const v = nodeV(ctx.x, ctx.nodes[0]);
    ctx.state.visual.logicState = v >= 2.0 ? 'HI' : 'LO';
  }
};

// =========================================================================
// Primitive Gates & Flip-Flops
// =========================================================================

function createSingleGateModel(
  pinNames: string[],
  outNames: string[],
  pullUpInputs: string[],
  evalFn: (bits: number[], ctx: DigitalStepContext, rails: RailInfo, fam: FamilyElectrical) => number[]
): DeviceModel {
  return {
    extraVarCount: () => 0,
    internalNodeCount: () => 0,
    isNonlinear: () => false,
    isDynamic: () => false,
    stampLinear(ctx: StampContext) {
      stampDigitalOutputs(ctx, outNames, false, pullUpInputs);
    },
    stepDigital(ctx: DigitalStepContext): boolean {
      const { pins, map } = getPinsCached(ctx.comp);
      const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
      const fam = getFamily(ctx.comp);
      const desired = new Int8Array(pins.length).fill(-2);

      if (!rails.powered) {
        for (const o of outNames) {
          const idx = map[o];
          if (idx !== undefined) desired[idx] = -1;
        }
        ctx.state.visual.logicState = 'HIZ';
        return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 10e-9, {}));
      }

      const bits = pinNames.map((n) => {
        const idx = map[n];
        return idx !== undefined ? readLogicBit(ctx.x, ctx.nodes[idx] ?? 0, rails, fam, pullUpInputs.includes(n)) : 0;
      });
      const outs = evalFn(bits, ctx, rails, fam);
      outNames.forEach((o, i) => {
        const idx = map[o];
        if (idx !== undefined) desired[idx] = outs[i] ?? 0;
      });
      ctx.state.visual.logicState = outs[0] === 1 ? 'HI' : 'LO';
      return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 10e-9, {}));
    },
    updateHistory(ctx: HistoryUpdateContext) {
      updateDigitalPinCurrents(ctx, outNames, false);
    }
  };
}

export const GateNotModel = createSingleGateModel(['A'], ['Y'], [], ([a]) => [a ? 0 : 1]);
export const GateAndModel = createSingleGateModel(['A', 'B'], ['Y'], [], ([a, b]) => [a & b]);
export const GateNandModel = createSingleGateModel(['A', 'B'], ['Y'], [], ([a, b]) => [(a & b) ? 0 : 1]);
export const GateOrModel = createSingleGateModel(['A', 'B'], ['Y'], [], ([a, b]) => [a | b]);
export const GateNorModel = createSingleGateModel(['A', 'B'], ['Y'], [], ([a, b]) => [(a | b) ? 0 : 1]);
export const GateXorModel = createSingleGateModel(['A', 'B'], ['Y'], [], ([a, b]) => [a ^ b]);
export const GateXnorModel = createSingleGateModel(['A', 'B'], ['Y'], [], ([a, b]) => [(a ^ b) ? 0 : 1]);

export const SchmittInvModel = createSingleGateModel(['A'], ['Y'], [], (_bits, ctx, rails) => {
  const { map } = getPinsCached(ctx.comp);
  const vIn = nodeV(ctx.x, ctx.nodes[map.A] ?? 0) - rails.vss;
  const vtP = pNum(ctx.comp, 'vtPlus', 2.9, {});
  const vtM = pNum(ctx.comp, 'vtMinus', 1.9, {});
  if (ctx.state.latch === 0 && vIn >= vtP) ctx.state.latch = 1;
  else if (ctx.state.latch === 1 && vIn <= vtM) ctx.state.latch = 0;
  return [ctx.state.latch ? 0 : 1];
});

export const DffModel = createSingleGateModel(['D', 'CLK', '~PRE', '~CLR'], ['Q', '~Q'], ['~PRE', '~CLR'], ([d, clk, preN, clrN], ctx) => {
  if (clrN === 0) {
    ctx.state.latch = 0;
  } else if (preN === 0) {
    ctx.state.latch = 1;
  } else {
    const prev = ctx.state.prevClk;
    if (prev === 0 && clk === 1 && ctx.time > 0) {
      ctx.state.latch = d;
    }
  }
  ctx.state.prevClk = clk;
  return [ctx.state.latch, ctx.state.latch ? 0 : 1];
});

export const JkffModel = createSingleGateModel(['J', 'CLK', 'K', '~CLR'], ['Q', '~Q'], ['~CLR'], ([j, clk, k, clrN], ctx) => {
  if (clrN === 0) {
    ctx.state.latch = 0;
  } else {
    const prev = ctx.state.prevClk;
    if (prev === 1 && clk === 0 && ctx.time > 0) {
      if (j === 1 && k === 0) ctx.state.latch = 1;
      else if (j === 0 && k === 1) ctx.state.latch = 0;
      else if (j === 1 && k === 1) ctx.state.latch = ctx.state.latch ? 0 : 1;
    }
  }
  ctx.state.prevClk = clk;
  return [ctx.state.latch, ctx.state.latch ? 0 : 1];
});

// =========================================================================
// 74-Series Packages (Hybrid Functional + Physical DIP)
// =========================================================================

function createQuad2GateModel(fn: (a: number, b: number) => number): DeviceModel {
  const outNames = ['1Y', '2Y', '3Y', '4Y'];
  return {
    extraVarCount: () => 0,
    internalNodeCount: () => 0,
    isNonlinear: () => false,
    isDynamic: () => false,
    stampLinear(ctx: StampContext) {
      stampDigitalOutputs(ctx, outNames, false);
    },
    stepDigital(ctx: DigitalStepContext): boolean {
      const { pins, map } = getPinsCached(ctx.comp);
      const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
      const fam = getFamily(ctx.comp);
      const desired = new Int8Array(pins.length).fill(-2);
      const tpd = pNum(ctx.comp, 'tpd', 10e-9, {});

      if (!rails.powered) {
        for (const o of outNames) {
          const oi = map[o];
          if (oi !== undefined) desired[oi] = -1;
        }
        ctx.state.visual.logicState = 'HIZ';
        return commitDigitalOutputs(ctx, desired, tpd);
      }

      for (let g = 1; g <= 4; g++) {
        const ia = map[`${g}A`];
        const ib = map[`${g}B`];
        const iy = map[`${g}Y`];
        if (ia === undefined || ib === undefined || iy === undefined) continue;
        const a = readLogicBit(ctx.x, ctx.nodes[ia] ?? 0, rails, fam);
        const b = readLogicBit(ctx.x, ctx.nodes[ib] ?? 0, rails, fam);
        desired[iy] = fn(a, b);
      }
      ctx.state.visual.logicState = 'HI';
      return commitDigitalOutputs(ctx, desired, tpd);
    },
    updateHistory(ctx: HistoryUpdateContext) {
      updateDigitalPinCurrents(ctx, outNames, false);
    }
  };
}

export const Ic7400Model = createQuad2GateModel((a, b) => ((a & b) ? 0 : 1));
export const Ic7402Model = createQuad2GateModel((a, b) => ((a | b) ? 0 : 1));
export const Ic7408Model = createQuad2GateModel((a, b) => (a & b));
export const Ic7432Model = createQuad2GateModel((a, b) => (a | b));
export const Ic7486Model = createQuad2GateModel((a, b) => (a ^ b));

const INV_OUTS = ['1Y', '2Y', '3Y', '4Y', '5Y', '6Y'];
export const Ic7404Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    stampDigitalOutputs(ctx, INV_OUTS, false);
  },
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const fam = getFamily(ctx.comp);
    const desired = new Int8Array(pins.length).fill(-2);
    const tpd = pNum(ctx.comp, 'tpd', 10e-9, {});

    if (!rails.powered) {
      for (const o of INV_OUTS) {
        const oi = map[o];
        if (oi !== undefined) desired[oi] = -1;
      }
      ctx.state.visual.logicState = 'HIZ';
      return commitDigitalOutputs(ctx, desired, tpd);
    }

    for (let g = 1; g <= 6; g++) {
      const ia = map[`${g}A`];
      const iy = map[`${g}Y`];
      if (ia === undefined || iy === undefined) continue;
      const a = readLogicBit(ctx.x, ctx.nodes[ia] ?? 0, rails, fam);
      desired[iy] = a ? 0 : 1;
    }
    ctx.state.visual.logicState = 'HI';
    return commitDigitalOutputs(ctx, desired, tpd);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    updateDigitalPinCurrents(ctx, INV_OUTS, false);
  }
};

/**
 * TI SN7447A / SN74LS47 / SN7448 BCD-to-7-Segment truth table:
 * Columns: [a, b, c, d, e, f, g] (1 = segment lit)
 */
const BCD_7SEG_PATTERNS: ReadonlyArray<readonly number[]> = [
  [1, 1, 1, 1, 1, 1, 0], // 0
  [0, 1, 1, 0, 0, 0, 0], // 1
  [1, 1, 0, 1, 1, 0, 1], // 2
  [1, 1, 1, 1, 0, 0, 1], // 3
  [0, 1, 1, 0, 0, 1, 1], // 4
  [1, 0, 1, 1, 0, 1, 1], // 5
  [0, 0, 1, 1, 1, 1, 1], // 6
  [1, 1, 1, 0, 0, 0, 0], // 7
  [1, 1, 1, 1, 1, 1, 1], // 8
  [1, 1, 1, 0, 0, 1, 1], // 9
  [0, 0, 0, 1, 1, 0, 1], // 10
  [0, 0, 1, 1, 0, 0, 1], // 11
  [0, 1, 0, 0, 0, 1, 1], // 12
  [1, 0, 0, 1, 0, 1, 1], // 13
  [0, 0, 0, 1, 1, 1, 1], // 14
  [0, 0, 0, 0, 0, 0, 0]  // 15 (blank)
];

function createBcdDecoderModel(activeLowOpenCollector: boolean): DeviceModel {
  const outNames = activeLowOpenCollector
    ? ['~a', '~b', '~c', '~d', '~e', '~f', '~g']
    : ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const ctrlPullUps = ['~LT', '~RBI', '~BI'];

  return {
    extraVarCount: () => 0,
    internalNodeCount: () => 0,
    isNonlinear: () => false,
    isDynamic: () => false,
    stampLinear(ctx: StampContext) {
      stampDigitalOutputs(ctx, outNames, activeLowOpenCollector, ctrlPullUps);
    },
    stepDigital(ctx: DigitalStepContext): boolean {
      const { pins, map } = getPinsCached(ctx.comp);
      const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
      const fam = getFamily(ctx.comp);
      const desired = new Int8Array(pins.length).fill(-2);
      const tpd = pNum(ctx.comp, 'tpd', 15e-9, {});

      if (!rails.powered) {
        for (const o of outNames) {
          const oi = map[o];
          if (oi !== undefined) desired[oi] = -1;
        }
        ctx.state.visual.logicState = 'HIZ';
        return commitDigitalOutputs(ctx, desired, tpd);
      }

      const bit = (name: string, defHi = false) => {
        const idx = map[name];
        return idx !== undefined ? readLogicBit(ctx.x, ctx.nodes[idx] ?? 0, rails, fam, defHi) : (defHi ? 1 : 0);
      };

      const a = bit('A');
      const b = bit('B');
      const c = bit('C');
      const d = bit('D');
      const ltN = bit('~LT', true);
      const biN = bit('~BI', true);
      const rbiN = bit('~RBI', true);
      const bcd = a | (b << 1) | (c << 2) | (d << 3);

      let segs: readonly number[];
      if (biN === 0) {
        segs = BCD_7SEG_PATTERNS[15]; // all off
      } else if (ltN === 0) {
        segs = BCD_7SEG_PATTERNS[8]; // lamp test: all 7 ON
      } else if (bcd === 0 && rbiN === 0) {
        segs = BCD_7SEG_PATTERNS[15]; // ripple blanking 0
      } else {
        segs = BCD_7SEG_PATTERNS[bcd];
      }

      outNames.forEach((o, i) => {
        const oi = map[o];
        if (oi === undefined) return;
        const on = segs[i] === 1;
        if (activeLowOpenCollector) {
          // Open collector active-low: 0 = pull low via 25R, -1 = Hi-Z OFF
          desired[oi] = on ? 0 : -1;
        } else {
          // 7448 active-high push-pull
          desired[oi] = on ? 1 : 0;
        }
      });

      ctx.state.visual.hexValue = bcd;
      ctx.state.visual.logicState = biN === 0 ? 'LO' : 'HI';
      return commitDigitalOutputs(ctx, desired, tpd);
    },
    updateHistory(ctx: HistoryUpdateContext) {
      updateDigitalPinCurrents(ctx, outNames, activeLowOpenCollector);
    }
  };
}

export const Ic7447Model = createBcdDecoderModel(true);
export const Ic7448Model = createBcdDecoderModel(false);

const COUNTER_OUTS = ['QA', 'QB', 'QC', 'QD'];

function createCounterModel(decadeMod5: boolean): DeviceModel {
  return {
    extraVarCount: () => 0,
    internalNodeCount: () => 0,
    isNonlinear: () => false,
    isDynamic: () => false,
    stampLinear(ctx: StampContext) {
      stampDigitalOutputs(ctx, COUNTER_OUTS, false);
    },
    stepDigital(ctx: DigitalStepContext): boolean {
      const { pins, map } = getPinsCached(ctx.comp);
      const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
      const fam = getFamily(ctx.comp);
      const desired = new Int8Array(pins.length).fill(-2);
      const tpd = pNum(ctx.comp, 'tpd', 12e-9, {});

      if (!rails.powered) {
        for (const o of COUNTER_OUTS) {
          const oi = map[o];
          if (oi !== undefined) desired[oi] = -1;
        }
        ctx.state.visual.logicState = 'HIZ';
        return commitDigitalOutputs(ctx, desired, tpd);
      }

      const bit = (name: string) => {
        const idx = map[name];
        return idx !== undefined ? readLogicBit(ctx.x, ctx.nodes[idx] ?? 0, rails, fam) : 0;
      };

      const cka = bit('CKA');
      const ckb = bit('CKB');
      const r0 = bit('R0(1)') & bit('R0(2)');
      const r9 = decadeMod5 ? (bit('R9(1)') & bit('R9(2)')) : 0;

      const isInit = ctx.time === 0 && ctx.dt <= 1e-6;
      if (r9 === 1) {
        ctx.state.latch = 1;  // QA = 1
        ctx.state.counter = 4; // QD=1, QC=0, QB=0 -> 1001 (9)
      } else if (r0 === 1) {
        ctx.state.latch = 0;
        ctx.state.counter = 0;
      } else if (!isInit) {
        // Falling-edge triggered CKA (-> ÷2 QA) and CKB (-> ÷5 or ÷8 QB..QD)
        if (ctx.state.prevClk === 1 && cka === 0) {
          ctx.state.latch = ctx.state.latch ? 0 : 1;
        }
        if (ctx.state.prevClk2 === 1 && ckb === 0) {
          ctx.state.counter = decadeMod5
            ? (ctx.state.counter + 1) % 5
            : (ctx.state.counter + 1) & 7;
        }
      }

      ctx.state.prevClk = cka;
      ctx.state.prevClk2 = ckb;

      const qa = ctx.state.latch & 1;
      const hi3 = ctx.state.counter;
      const qb = hi3 & 1;
      const qc = (hi3 >> 1) & 1;
      const qd = (hi3 >> 2) & 1;

      desired[map.QA] = qa;
      desired[map.QB] = qb;
      desired[map.QC] = qc;
      desired[map.QD] = qd;

      const val = qa | (qb << 1) | (qc << 2) | (qd << 3);
      ctx.state.visual.hexValue = val;
      ctx.state.visual.logicState = 'HI';
      return commitDigitalOutputs(ctx, desired, tpd);
    },
    updateHistory(ctx: HistoryUpdateContext) {
      updateDigitalPinCurrents(ctx, COUNTER_OUTS, false);
    }
  };
}

export const Ic7490Model = createCounterModel(true);
export const Ic7493Model = createCounterModel(false);

const FF7474_OUTS = ['1Q', '~1Q', '2Q', '~2Q'];
export const Ic7474Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    stampDigitalOutputs(ctx, FF7474_OUTS, false, ['~1PRE', '~1CLR', '~2PRE', '~2CLR']);
  },
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const fam = getFamily(ctx.comp);
    const desired = new Int8Array(pins.length).fill(-2);
    const tpd = pNum(ctx.comp, 'tpd', 10e-9, {});

    if (!rails.powered) {
      for (const o of FF7474_OUTS) desired[map[o]] = -1;
      return commitDigitalOutputs(ctx, desired, tpd);
    }

    const bit = (n: string, defHi = false) => {
      const idx = map[n];
      return idx !== undefined ? readLogicBit(ctx.x, ctx.nodes[idx] ?? 0, rails, fam, defHi) : (defHi ? 1 : 0);
    };

    const isInit = ctx.time === 0 && ctx.dt <= 1e-6;
    // FF1
    const c1 = bit('1CLK');
    if (bit('~1CLR', true) === 0) ctx.state.latch = 0;
    else if (bit('~1PRE', true) === 0) ctx.state.latch = 1;
    else if (!isInit && ctx.state.prevClk === 0 && c1 === 1) ctx.state.latch = bit('1D');
    ctx.state.prevClk = c1;

    // FF2
    const c2 = bit('2CLK');
    if (bit('~2CLR', true) === 0) ctx.state.latch2 = 0;
    else if (bit('~2PRE', true) === 0) ctx.state.latch2 = 1;
    else if (!isInit && ctx.state.prevClk2 === 0 && c2 === 1) ctx.state.latch2 = bit('2D');
    ctx.state.prevClk2 = c2;

    desired[map['1Q']] = ctx.state.latch & 1;
    desired[map['~1Q']] = ctx.state.latch ? 0 : 1;
    desired[map['2Q']] = ctx.state.latch2 & 1;
    desired[map['~2Q']] = ctx.state.latch2 ? 0 : 1;
    return commitDigitalOutputs(ctx, desired, tpd);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    updateDigitalPinCurrents(ctx, FF7474_OUTS, false);
  }
};

const OUT_74138 = ['~Y0', '~Y1', '~Y2', '~Y3', '~Y4', '~Y5', '~Y6', '~Y7'];
export const Ic74138Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    stampDigitalOutputs(ctx, OUT_74138, false, ['G1']);
  },
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const fam = getFamily(ctx.comp);
    const desired = new Int8Array(pins.length).fill(-2);
    const tpd = pNum(ctx.comp, 'tpd', 12e-9, {});

    if (!rails.powered) {
      for (const o of OUT_74138) desired[map[o]] = -1;
      return commitDigitalOutputs(ctx, desired, tpd);
    }

    const bit = (n: string, defHi = false) => {
      const idx = map[n];
      return idx !== undefined ? readLogicBit(ctx.x, ctx.nodes[idx] ?? 0, rails, fam, defHi) : (defHi ? 1 : 0);
    };

    const enabled = bit('G1', true) === 1 && bit('~G2A') === 0 && bit('~G2B') === 0;
    const sel = bit('A') | (bit('B') << 1) | (bit('C') << 2);
    OUT_74138.forEach((o, i) => {
      desired[map[o]] = enabled && i === sel ? 0 : 1;
    });
    return commitDigitalOutputs(ctx, desired, tpd);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    updateDigitalPinCurrents(ctx, OUT_74138, false);
  }
};

const OUT_74151 = ['Y', '~W'];
export const Ic74151Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    stampDigitalOutputs(ctx, OUT_74151, false);
  },
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const fam = getFamily(ctx.comp);
    const desired = new Int8Array(pins.length).fill(-2);
    const tpd = pNum(ctx.comp, 'tpd', 12e-9, {});

    if (!rails.powered) {
      for (const o of OUT_74151) desired[map[o]] = -1;
      return commitDigitalOutputs(ctx, desired, tpd);
    }

    const bit = (n: string) => {
      const idx = map[n];
      return idx !== undefined ? readLogicBit(ctx.x, ctx.nodes[idx] ?? 0, rails, fam) : 0;
    };
    const enN = bit('~EN');
    const sel = bit('S0') | (bit('S1') << 1) | (bit('S2') << 2);
    const y = enN === 0 ? bit(`D${sel}`) : 0;
    desired[map.Y] = y;
    desired[map['~W']] = y ? 0 : 1;
    return commitDigitalOutputs(ctx, desired, tpd);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    updateDigitalPinCurrents(ctx, OUT_74151, false);
  }
};

const OUT_74595 = ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'];
export const Ic74595Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    stampDigitalOutputs(ctx, OUT_74595, false, ['~SRCLR']);
  },
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const fam = getFamily(ctx.comp);
    const desired = new Int8Array(pins.length).fill(-2);
    const tpd = pNum(ctx.comp, 'tpd', 12e-9, {});

    if (!rails.powered) {
      for (const o of OUT_74595) desired[map[o]] = -1;
      return commitDigitalOutputs(ctx, desired, tpd);
    }

    const bit = (n: string, defHi = false) => {
      const idx = map[n];
      return idx !== undefined ? readLogicBit(ctx.x, ctx.nodes[idx] ?? 0, rails, fam, defHi) : (defHi ? 1 : 0);
    };

    const isInit = ctx.time === 0 && ctx.dt <= 1e-6;
    const srclk = bit('SRCLK');
    const rclk = bit('RCLK');
    const srclrN = bit('~SRCLR', true);
    const oeN = bit('~OE');

    if (srclrN === 0) {
      ctx.state.counter = 0; // shift register cleared
    } else if (!isInit && ctx.state.prevClk === 0 && srclk === 1) {
      ctx.state.counter = ((ctx.state.counter << 1) | bit('SER')) & 0xff;
    }

    if (!isInit && ctx.state.prevClk2 === 0 && rclk === 1) {
      ctx.state.latch = ctx.state.counter & 0xff; // storage latch updated
    }

    ctx.state.prevClk = srclk;
    ctx.state.prevClk2 = rclk;

    OUT_74595.forEach((o, i) => {
      desired[map[o]] = oeN === 1 ? -1 : ((ctx.state.latch >> i) & 1);
    });
    return commitDigitalOutputs(ctx, desired, tpd);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    updateDigitalPinCurrents(ctx, OUT_74595, false);
  }
};
