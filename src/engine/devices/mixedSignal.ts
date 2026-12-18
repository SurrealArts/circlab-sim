import { parseSiValue } from '../utils/si';
import {
  type AcStampContext,
  type DeviceModel,
  type HistoryUpdateContext,
  type NonlinearStampContext,
  type StampContext,
  VT_DEFAULT,
  nodeV
} from './interface';
import type { ComponentInstance } from '../model/types';

function getNum(comp: ComponentInstance, key: string, fallback: number, params: Record<string, number>): number {
  const v = parseSiValue(comp.params[key], params);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

/** Voltage-Controlled Oscillator — Pins: [vIn (0), out (1)]. */
export const VcoModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const [nIn, nOut] = ctx.nodes;
    const f0 = Math.max(0.1, getNum(ctx.comp, 'f0', 1000, ctx.params));
    const amp = getNum(ctx.comp, 'amplitude', 5, ctx.params);
    const wf = String(ctx.comp.params.waveform ?? 'square');
    const rOut = 50;
    const gOut = 1 / rOut;

    ctx.mna.stampConductance(nIn, 0, 1e-7);
    const ph = ((ctx.state.vPrev % 1) + 1) % 1;
    let vTarget = 0;
    if (wf === 'sine') vTarget = amp * (0.5 + 0.5 * Math.sin(2 * Math.PI * ph));
    else if (wf === 'triangle') vTarget = amp * (ph < 0.5 ? ph * 2 : 2 - ph * 2);
    else vTarget = ph < 0.5 ? amp : 0;

    ctx.mna.stampConductance(nOut, 0, gOut);
    ctx.mna.stampCurrentSource(0, nOut, gOut * vTarget * ctx.sourceScale);
    ctx.state.visual.operatingRegion = `${f0.toFixed(0)}Hz`;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const [nIn, nOut] = ctx.nodes;
    const f0 = Math.max(0.1, getNum(ctx.comp, 'f0', 1000, ctx.params));
    const kv = getNum(ctx.comp, 'kv', 500, ctx.params);
    const vIn = nodeV(ctx.x, nIn);
    const fInst = Math.max(0.1, f0 + kv * vIn);
    if (ctx.dt > 0) {
      ctx.state.vPrev = (ctx.state.vPrev + fInst * ctx.dt) % 1000;
    }
    ctx.state.visual.operatingRegion = `${Math.round(fInst)}Hz`;
    ctx.state.pinCurrents[0] = vIn * 1e-7;
    ctx.state.pinCurrents[1] = -nodeV(ctx.x, nOut) / 50;
  }
};

/** 4-Bit Binary DAC — Pins: [d0 (0), d1 (1), d2 (2), d3 (3), out (4)]. */
export const DacModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const vRef = getNum(ctx.comp, 'vRef', 5, ctx.params);
    const vTh = getNum(ctx.comp, 'vThresh', 2.0, ctx.params);
    let code = 0;
    for (let i = 0; i < 4; i++) {
      ctx.mna.stampConductance(ctx.nodes[i], 0, 1e-7);
      if (nodeV(ctx.xPrev, ctx.nodes[i]) >= vTh) code |= 1 << i;
    }
    const vOut = vRef * (code / 15);
    const gOut = 1 / 50;
    ctx.mna.stampConductance(ctx.nodes[4], 0, gOut);
    ctx.mna.stampCurrentSource(0, ctx.nodes[4], gOut * vOut);
    ctx.state.counter = code;
    ctx.state.visual.operatingRegion = `${code}/15=${vOut.toFixed(2)}V`;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const vRef = getNum(ctx.comp, 'vRef', 5, ctx.params);
    const vOut = vRef * (ctx.state.counter / 15);
    ctx.state.pinCurrents[4] = (vOut - nodeV(ctx.x, ctx.nodes[4])) / 50;
  }
};

/** 4-Bit Flash ADC — Pins: [in (0), d0 (1), d1 (2), d2 (3), d3 (4)]. */
export const AdcModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const vRef = Math.max(0.1, getNum(ctx.comp, 'vRef', 5, ctx.params));
    const vHigh = getNum(ctx.comp, 'vHigh', 5, ctx.params);
    const vIn = nodeV(ctx.xPrev, ctx.nodes[0]);
    ctx.mna.stampConductance(ctx.nodes[0], 0, 1e-7);
    const code = Math.max(0, Math.min(15, Math.round((vIn / vRef) * 15)));
    const gOut = 1 / 50;
    for (let i = 0; i < 4; i++) {
      const bit = (code >> i) & 1;
      const nOut = ctx.nodes[1 + i];
      ctx.mna.stampConductance(nOut, 0, gOut);
      ctx.mna.stampCurrentSource(0, nOut, gOut * (bit ? vHigh : 0));
    }
    ctx.state.counter = code;
    ctx.state.visual.operatingRegion = `0b${code.toString(2).padStart(4, '0')}`;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    ctx.state.pinCurrents[0] = nodeV(ctx.x, ctx.nodes[0]) * 1e-7;
  }
};

/** Type-II Phase/Frequency Comparator — Pins: [sig (0), comp (1), out (2)]. */
export const PhaseCompModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const [nSig, nComp, nOut] = ctx.nodes;
    const vHigh = getNum(ctx.comp, 'vHigh', 5, ctx.params);
    ctx.mna.stampConductance(nSig, 0, 1e-7);
    ctx.mna.stampConductance(nComp, 0, 1e-7);
    if (ctx.state.latch === 1) {
      ctx.mna.stampConductance(nOut, 0, 1 / 50);
      ctx.mna.stampCurrentSource(0, nOut, vHigh / 50);
    } else if (ctx.state.latch === -1) {
      ctx.mna.stampConductance(nOut, 0, 1 / 50);
    } else {
      ctx.mna.stampConductance(nOut, 0, 1e-9);
    }
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const vTh = getNum(ctx.comp, 'vThresh', 2.0, ctx.params);
    const sig = nodeV(ctx.x, ctx.nodes[0]) >= vTh ? 1 : 0;
    const cmp = nodeV(ctx.x, ctx.nodes[1]) >= vTh ? 1 : 0;
    if (sig === 1 && ctx.state.prevClk === 0) {
      ctx.state.latch = ctx.state.latch < 1 ? ctx.state.latch + 1 : 1;
    }
    if (cmp === 1 && ctx.state.prevClk2 === 0) {
      ctx.state.latch = ctx.state.latch > -1 ? ctx.state.latch - 1 : -1;
    }
    ctx.state.prevClk = sig;
    ctx.state.prevClk2 = cmp;
    ctx.state.visual.operatingRegion = ctx.state.latch === 1 ? 'PUMP+' : ctx.state.latch === -1 ? 'PUMP-' : 'HIZ';
  }
};

/** Retriggerable Monostable One-Shot — Pins: [trig (0), q (1), qn (2)]. */
export const MonostableModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const vHigh = getNum(ctx.comp, 'vHigh', 5, ctx.params);
    const active = ctx.state.vPrev > 0;
    const gOut = 1 / 45;
    ctx.mna.stampConductance(ctx.nodes[0], 0, 1e-7);
    ctx.mna.stampConductance(ctx.nodes[1], 0, gOut);
    ctx.mna.stampConductance(ctx.nodes[2], 0, gOut);
    ctx.mna.stampCurrentSource(0, ctx.nodes[1], gOut * (active ? vHigh : 0));
    ctx.mna.stampCurrentSource(0, ctx.nodes[2], gOut * (active ? 0 : vHigh));
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const pw = Math.max(1e-6, getNum(ctx.comp, 'pulseWidth', 5e-3, ctx.params));
    const trig = nodeV(ctx.x, ctx.nodes[0]) >= 2.0 ? 1 : 0;
    if (trig === 1 && ctx.state.prevClk === 0) {
      ctx.state.vPrev = pw;
    } else if (ctx.state.vPrev > 0 && ctx.dt > 0) {
      ctx.state.vPrev = Math.max(0, ctx.state.vPrev - ctx.dt);
    }
    ctx.state.prevClk = trig;
    ctx.state.visual.operatingRegion = ctx.state.vPrev > 0 ? 'PULSE' : 'IDLE';
  }
};

/** Non-Inverting Schmitt Trigger — Pins: [a (0), y (1)]. */
export const SchmittNonInvModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const vtPlus = getNum(ctx.comp, 'vtPlus', 2.9, ctx.params);
    const vtMinus = getNum(ctx.comp, 'vtMinus', 1.9, ctx.params);
    const vHigh = getNum(ctx.comp, 'vHigh', 5, ctx.params);
    const vIn = nodeV(ctx.xPrev, ctx.nodes[0]);
    if (vIn >= vtPlus) ctx.state.latch = 1;
    else if (vIn <= vtMinus) ctx.state.latch = 0;
    const gOut = 1 / 45;
    ctx.mna.stampConductance(ctx.nodes[0], 0, 1e-8);
    ctx.mna.stampConductance(ctx.nodes[1], 0, gOut);
    ctx.mna.stampCurrentSource(0, ctx.nodes[1], gOut * (ctx.state.latch ? vHigh : 0));
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    ctx.state.pinCurrents[0] = nodeV(ctx.x, ctx.nodes[0]) * 1e-8;
  }
};

/** Active-High Enable Tristate Buffer — Pins: [a (0), y (1), en (2)]. */
export const TristateModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const [nA, nY, nEn] = ctx.nodes;
    const vTh = getNum(ctx.comp, 'vThresh', 2.0, ctx.params);
    const vHigh = getNum(ctx.comp, 'vHigh', 5, ctx.params);
    const enabled = nodeV(ctx.xPrev, nEn) >= vTh;
    ctx.mna.stampConductance(nA, 0, 1e-8);
    ctx.mna.stampConductance(nEn, 0, 1e-8);
    if (enabled) {
      const gOut = 1 / 45;
      const hi = nodeV(ctx.xPrev, nA) >= vTh;
      ctx.mna.stampConductance(nY, 0, gOut);
      ctx.mna.stampCurrentSource(0, nY, gOut * (hi ? vHigh : 0));
      ctx.state.region = hi ? 'HI' : 'LO';
    } else {
      ctx.mna.stampConductance(nY, 0, 1e-9);
      ctx.state.region = 'HIZ';
    }
    ctx.state.visual.operatingRegion = ctx.state.region;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    ctx.state.pinCurrents[1] = 0;
  }
};

/** 4:1 Bidirectional Analog Multiplexer (CD4052-style) — Pins: [i0, i1, i2, i3, s0, s1, com]. */
export const AnalogMuxModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 50, ctx.params));
    const vTh = getNum(ctx.comp, 'vThresh', 2.0, ctx.params);
    const s0 = nodeV(ctx.xPrev, ctx.nodes[4]) >= vTh ? 1 : 0;
    const s1 = nodeV(ctx.xPrev, ctx.nodes[5]) >= vTh ? 1 : 0;
    const sel = s0 + (s1 << 1);
    const nCom = ctx.nodes[6];
    for (let i = 0; i < 4; i++) {
      ctx.mna.stampConductance(ctx.nodes[i], nCom, i === sel ? 1 / rOn : 1e-8);
    }
    ctx.mna.stampConductance(ctx.nodes[4], 0, 1e-8);
    ctx.mna.stampConductance(ctx.nodes[5], 0, 1e-8);
    ctx.state.counter = sel;
    ctx.state.visual.operatingRegion = `CH${sel}`;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 50, ctx.params));
    const sel = ctx.state.counter;
    const vCom = nodeV(ctx.x, ctx.nodes[6]);
    let iSum = 0;
    for (let i = 0; i < 4; i++) {
      const ik = (nodeV(ctx.x, ctx.nodes[i]) - vCom) * (i === sel ? 1 / rOn : 1e-8);
      ctx.state.pinCurrents[i] = ik;
      iSum += ik;
    }
    ctx.state.pinCurrents[6] = -iSum;
  }
};

/** Operational Transconductance Amplifier (LM13700-style) — Pins: [vp (0), vn (1), ibias (2), out (3)]. */
export const OtaModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const [nP, nN, nBias, nOut] = ctx.nodes;
    const rOut = Math.max(1e3, getNum(ctx.comp, 'rOut', 1e6, ctx.params));
    const iBiasParam = Math.max(1e-6, getNum(ctx.comp, 'iBias', 200e-6, ctx.params));
    const gBiasIn = 1 / 100;
    let iBias = iBiasParam;
    if (nBias > 0) {
      const vb = nodeV(ctx.xPrev, nBias);
      ctx.mna.stampConductance(nBias, 0, gBiasIn);
      ctx.mna.stampCurrentSource(0, nBias, -0.7 * gBiasIn);
      const iPin = Math.max(0, (vb - 0.7) * gBiasIn);
      if (iPin > 1e-6) iBias = iPin;
    }

    const vDiff = nodeV(ctx.xPrev, nP) - nodeV(ctx.xPrev, nN);
    const scale = 2 * VT_DEFAULT;
    const u = Math.max(-20, Math.min(20, vDiff / scale));
    const th = Math.tanh(u);
    const iOut = iBias * th;
    const gm = (iBias / scale) * (1 - th * th);

    ctx.mna.stampConductance(nP, nN, 1e-7);
    ctx.mna.stampConductance(nOut, 0, 1 / rOut);
    if (nOut > 0) {
      if (nP > 0) ctx.mna.stamp(nOut - 1, nP - 1, -gm);
      if (nN > 0) ctx.mna.stamp(nOut - 1, nN - 1, gm);
      ctx.mna.stampRhs(nOut - 1, iOut - gm * vDiff);
    }
    const prev = ctx.state.vJunc1;
    ctx.state.vJunc1 = vDiff;
    ctx.state.vJunc2 = iOut;
    return Math.abs(vDiff - prev) <= 1e-4;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    ctx.state.pinCurrents[3] = -ctx.state.vJunc2;
  }
};

/** Ideal Linear Gyrator (transforms C -> L) — Pins: [p1 (0), n1 (1), p2 (2), n2 (3)]. */
export const GyratorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const r = Math.max(1e-3, getNum(ctx.comp, 'resistance', 1000, ctx.params));
    const g = 1 / r;
    const [p1, n1, p2, n2] = ctx.nodes;
    // I1 = +g * (V(p2) - V(n2)), I2 = -g * (V(p1) - V(n1))
    if (p1 > 0) {
      if (p2 > 0) ctx.mna.stamp(p1 - 1, p2 - 1, g);
      if (n2 > 0) ctx.mna.stamp(p1 - 1, n2 - 1, -g);
    }
    if (n1 > 0) {
      if (p2 > 0) ctx.mna.stamp(n1 - 1, p2 - 1, -g);
      if (n2 > 0) ctx.mna.stamp(n1 - 1, n2 - 1, g);
    }
    if (p2 > 0) {
      if (p1 > 0) ctx.mna.stamp(p2 - 1, p1 - 1, -g);
      if (n1 > 0) ctx.mna.stamp(p2 - 1, n1 - 1, g);
    }
    if (n2 > 0) {
      if (p1 > 0) ctx.mna.stamp(n2 - 1, p1 - 1, g);
      if (n1 > 0) ctx.mna.stamp(n2 - 1, n1 - 1, -g);
    }
  },
  stampAC(ctx: AcStampContext) {
    const r = Math.max(1e-3, getNum(ctx.comp, 'resistance', 1000, ctx.params));
    const g = 1 / r;
    const [p1, n1, p2, n2] = ctx.nodes;
    if (p1 > 0) {
      if (p2 > 0) ctx.mna.stamp(p1 - 1, p2 - 1, g, 0);
      if (n2 > 0) ctx.mna.stamp(p1 - 1, n2 - 1, -g, 0);
    }
    if (n1 > 0) {
      if (p2 > 0) ctx.mna.stamp(n1 - 1, p2 - 1, -g, 0);
      if (n2 > 0) ctx.mna.stamp(n1 - 1, n2 - 1, g, 0);
    }
    if (p2 > 0) {
      if (p1 > 0) ctx.mna.stamp(p2 - 1, p1 - 1, -g, 0);
      if (n1 > 0) ctx.mna.stamp(p2 - 1, n1 - 1, g, 0);
    }
    if (n2 > 0) {
      if (p1 > 0) ctx.mna.stamp(n2 - 1, p1 - 1, g, 0);
      if (n1 > 0) ctx.mna.stamp(n2 - 1, n1 - 1, -g, 0);
    }
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const r = Math.max(1e-3, getNum(ctx.comp, 'resistance', 1000, ctx.params));
    const g = 1 / r;
    const v1 = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const v2 = nodeV(ctx.x, ctx.nodes[2]) - nodeV(ctx.x, ctx.nodes[3]);
    const i1 = g * v2;
    const i2 = -g * v1;
    ctx.state.pinCurrents[0] = i1;
    ctx.state.pinCurrents[1] = -i1;
    ctx.state.pinCurrents[2] = i2;
    ctx.state.pinCurrents[3] = -i2;
  }
};

/** Hewlett-Packard Linear-Drift Memristor — Pins: [a (0), b (1)]. */
export const MemristorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    if (ctx.state.latch === 0) {
      ctx.state.vPrev = Math.max(0, Math.min(1, getNum(ctx.comp, 'wInit', 0.5, ctx.params)));
      ctx.state.latch = 1;
    }
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 100, ctx.params));
    const rOff = Math.max(rOn, getNum(ctx.comp, 'rOff', 16000, ctx.params));
    const w = ctx.state.vPrev;
    const r = rOn * w + rOff * (1 - w);
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1 / r);
    ctx.state.visual.operatingRegion = `R=${Math.round(r)}Ω`;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 100, ctx.params));
    const rOff = Math.max(rOn, getNum(ctx.comp, 'rOff', 16000, ctx.params));
    const mobility = Math.max(0.1, getNum(ctx.comp, 'mobility', 200, ctx.params));
    const w = ctx.state.vPrev;
    const r = rOn * w + rOff * (1 - w);
    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const i = v / r;
    if (ctx.dt > 0) {
      ctx.state.vPrev = Math.max(0, Math.min(1, w + mobility * i * ctx.dt));
    }
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = i * i * r;
  }
};

/** Breakdown Spark Gap — Pins: [a (0), b (1)]. */
export const SparkGapModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const vBreak = Math.max(20, getNum(ctx.comp, 'vBreak', 1000, ctx.params));
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 10, ctx.params));
    const rOff = Math.max(1e4, getNum(ctx.comp, 'rOff', 1e9, ctx.params));
    const v = Math.abs(nodeV(ctx.xPrev, ctx.nodes[0]) - nodeV(ctx.xPrev, ctx.nodes[1]));
    const on = ctx.state.latch === 1 || v >= vBreak;
    if (on && !ctx.isDc) ctx.state.latch = 1;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], on ? 1 / rOn : 1 / rOff);
    ctx.state.region = on ? 'ARC' : 'OPEN';
    ctx.state.visual.operatingRegion = ctx.state.region;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const vBreak = Math.max(20, getNum(ctx.comp, 'vBreak', 1000, ctx.params));
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 10, ctx.params));
    const rOff = Math.max(1e4, getNum(ctx.comp, 'rOff', 1e9, ctx.params));
    const iHold = Math.max(1e-4, getNum(ctx.comp, 'iHold', 10e-3, ctx.params));
    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const i = v * (ctx.state.latch === 1 ? 1 / rOn : 1 / rOff);
    if (ctx.state.latch === 1) {
      if (Math.abs(i) < iHold) ctx.state.latch = 0;
    } else if (Math.abs(v) >= vBreak) {
      ctx.state.latch = 1;
    }
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = Math.abs(v * i);
  }
};

/** Second-Generation Current Conveyor (CCII±) — Pins: [Y (0), X (1), Z (2)]; 1 extra var Ix. */
export const Cc2Model: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const pol = Number(ctx.comp.params.polarity ?? 1) < 0 ? -1 : 1;
    const [nY, nX, nZ] = ctx.nodes;
    const row = ctx.extraRows[0];
    // KCL: I_X comes out via extra var row (so X row gets +1, KVL row enforces Vx - Vy = 0), I_Z = pol * I_X
    if (nX > 0) {
      ctx.mna.stamp(nX - 1, row, 1);
      ctx.mna.stamp(row, nX - 1, 1);
    }
    if (nY > 0) ctx.mna.stamp(row, nY - 1, -1);
    if (nZ > 0) ctx.mna.stamp(nZ - 1, row, -pol);
    ctx.mna.stampConductance(nY, 0, 1e-9);
  },
  stampAC(ctx: AcStampContext) {
    const pol = Number(ctx.comp.params.polarity ?? 1) < 0 ? -1 : 1;
    const [nY, nX, nZ] = ctx.nodes;
    const row = ctx.extraRows[0];
    if (nX > 0) {
      ctx.mna.stamp(nX - 1, row, 1, 0);
      ctx.mna.stamp(row, nX - 1, 1, 0);
    }
    if (nY > 0) ctx.mna.stamp(row, nY - 1, -1, 0);
    if (nZ > 0) ctx.mna.stamp(nZ - 1, row, -pol, 0);
    ctx.mna.stampAdmittance(nY, 0, 1e-9, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const pol = Number(ctx.comp.params.polarity ?? 1) < 0 ? -1 : 1;
    const ix = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = 0;
    ctx.state.pinCurrents[1] = ix;
    ctx.state.pinCurrents[2] = -pol * ix;
  }
};

/** Voltage-Controlled SPDT Analog Switch — Pins: [com (0), a/NC (1), b/NO (2), ctl (3)]. */
export const AnalogSwitch2Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 50, ctx.params));
    const vTh = getNum(ctx.comp, 'vThresh', 2.0, ctx.params);
    const selB = nodeV(ctx.xPrev, ctx.nodes[3]) >= vTh;
    const gOn = 1 / rOn;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], selB ? 1e-9 : gOn);
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[2], selB ? gOn : 1e-9);
    ctx.mna.stampConductance(ctx.nodes[3], 0, 1e-9);
    ctx.state.visual.operatingRegion = selB ? 'NO' : 'NC';
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 50, ctx.params));
    const vTh = getNum(ctx.comp, 'vThresh', 2.0, ctx.params);
    const selB = nodeV(ctx.x, ctx.nodes[3]) >= vTh;
    const gOn = 1 / rOn;
    const ia = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) * (selB ? 1e-9 : gOn);
    const ib = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[2])) * (selB ? gOn : 1e-9);
    ctx.state.pinCurrents[0] = ia + ib;
    ctx.state.pinCurrents[1] = -ia;
    ctx.state.pinCurrents[2] = -ib;
  }
};

/** LM3900 Norton Current-Differencing Amplifier — Pins: [I+ (0), I- (1), OUT (2)]. */
export const NortonAmpModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const gain = Math.max(100, getNum(ctx.comp, 'gain', 50000, ctx.params));
    const vPlus = getNum(ctx.comp, 'vPlus', 12, ctx.params);
    const vMinus = getNum(ctx.comp, 'vMinus', 0, ctx.params);
    const [nIp, nIm, nOut] = ctx.nodes;
    const rIn = 100;
    const gIn = 1 / rIn;

    // Input current-mirror diode clamps at ~0.65V
    ctx.mna.stampConductance(nIp, 0, gIn);
    ctx.mna.stampCurrentSource(0, nIp, 0.65 * gIn);
    ctx.mna.stampConductance(nIm, 0, gIn);
    ctx.mna.stampCurrentSource(0, nIm, 0.65 * gIn);

    const vp = nodeV(ctx.xPrev, nIp);
    const vm = nodeV(ctx.xPrev, nIm);
    const iPlus = Math.max(0, (vp - 0.65) * gIn);
    const iMinus = Math.max(0, (vm - 0.65) * gIn);
    const vTarget = Math.min(vPlus, Math.max(vMinus, gain * (iPlus - iMinus) + (vPlus + vMinus) * 0.25));

    const rOut = 50;
    const gOut = 1 / rOut;
    ctx.mna.stampConductance(nOut, 0, gOut);
    ctx.mna.stampCurrentSource(0, nOut, vTarget * gOut);
    ctx.state.vJunc1 = iPlus - iMinus;
    ctx.state.vJunc2 = vTarget;
    return Math.abs(vTarget - ctx.state.vPrev) <= 1e-2 || ((ctx.state.vPrev = vTarget), false);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rOut = 50;
    const vOut = nodeV(ctx.x, ctx.nodes[2]);
    ctx.state.pinCurrents[2] = (ctx.state.vJunc2 - vOut) / rOut;
  }
};
