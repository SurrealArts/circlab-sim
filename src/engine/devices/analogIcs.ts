import { parseSiValue } from '../utils/si';
import {
  type AcStampContext,
  type DeviceModel,
  type HistoryUpdateContext,
  type IntegrationMethod,
  type NoiseContext,
  type NoiseSource,
  type NonlinearStampContext,
  type StampContext,
  effectiveDtScale,
  nodeV
} from './interface';
import type { ComponentInstance } from '../model/types';

export const OPAMP_PRESETS: Record<string, { aol: number; gbw: number; slewRate: number; rIn: number; rOut: number; en: number }> = {
  Ideal: { aol: 1e7, gbw: 1e9, slewRate: 1e9, rIn: 1e12, rOut: 1e-3, en: 0 },
  LM741: { aol: 2e5, gbw: 1e6, slewRate: 0.5e6, rIn: 2e6, rOut: 75, en: 20e-9 },
  LM358: { aol: 1e5, gbw: 1e6, slewRate: 0.3e6, rIn: 2e6, rOut: 50, en: 40e-9 },
  TL072: { aol: 2e5, gbw: 3e6, slewRate: 13e6, rIn: 1e12, rOut: 50, en: 18e-9 },
  NE5532: { aol: 1e5, gbw: 10e6, slewRate: 9e6, rIn: 300e3, rOut: 30, en: 5e-9 }
};

function getNum(comp: ComponentInstance, key: string, fallback: number, params: Record<string, number>): number {
  const v = parseSiValue(comp.params[key], params);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

function getOpAmpParams(comp: ComponentInstance, params: Record<string, number>) {
  const idealFlag = Number(comp.params.ideal ?? 0) === 1 || comp.modelPreset === 'Ideal';
  const preset = OPAMP_PRESETS[comp.modelPreset ?? ''] ?? OPAMP_PRESETS.TL072;
  return {
    ideal: idealFlag,
    aol: getNum(comp, 'aol', preset.aol, params),
    gbw: Math.max(1e3, getNum(comp, 'gbw', preset.gbw, params)),
    slewRate: Math.max(1e3, getNum(comp, 'slewRate', preset.slewRate, params)),
    rIn: Math.max(1e3, getNum(comp, 'rIn', preset.rIn, params)),
    rOut: Math.max(1e-3, getNum(comp, 'rOut', preset.rOut, params)),
    vPlus: getNum(comp, 'vPlus', 15, params),
    vMinus: getNum(comp, 'vMinus', -15, params),
    en: getNum(comp, 'en', preset.en, params)
  };
}

const C_POLE = 1e-6; // 1uF internal dominant-pole capacitor

export const OpAmpModel: DeviceModel = {
  extraVarCount: (comp) => (Number(comp.params.ideal ?? 0) === 1 || comp.modelPreset === 'Ideal' ? 1 : 0),
  internalNodeCount: (comp) => (Number(comp.params.ideal ?? 0) === 1 || comp.modelPreset === 'Ideal' ? 0 : 1),
  isNonlinear: (comp) => !(Number(comp.params.ideal ?? 0) === 1 || comp.modelPreset === 'Ideal'),
  isDynamic: (comp) => !(Number(comp.params.ideal ?? 0) === 1 || comp.modelPreset === 'Ideal'),
  stampLinear(ctx: StampContext) {
    const p = getOpAmpParams(ctx.comp, ctx.params);
    const [nP, nN, nOut] = ctx.nodes;
    if (p.ideal) {
      const row = ctx.extraRows[0];
      if (nOut > 0) {
        ctx.mna.stamp(nOut - 1, row, 1);
      }
      if (nP > 0) ctx.mna.stamp(row, nP - 1, 1);
      if (nN > 0) ctx.mna.stamp(row, nN - 1, -1);
      return;
    }

    // Input resistance + dominant-pole node R_pole = 1 / (2*pi*fp*C_pole) where fp = GBW / Aol
    ctx.mna.stampConductance(nP, nN, 1 / p.rIn);
    const nPole = ctx.internalNodes[0];
    const fp = p.gbw / Math.max(10, p.aol);
    const rPole = 1 / (2 * Math.PI * fp * C_POLE);
    const gmPole = p.aol / rPole; // DC gain = gmPole * rPole = Aol!

    ctx.mna.stampConductance(nPole, 0, 1 / rPole);
    if (nP > 0) ctx.mna.stamp(nPole - 1, nP - 1, -gmPole);
    if (nN > 0) ctx.mna.stamp(nPole - 1, nN - 1, gmPole);
  },
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const p = getOpAmpParams(ctx.comp, ctx.params);
    if (p.ideal || dt <= 0 || ctx.internalNodes.length === 0) return;
    const nPole = ctx.internalNodes[0];
    const { isBe, scale } = effectiveDtScale(method, dt);
    const geq = C_POLE * scale;
    const ieq = isBe ? -geq * ctx.state.vPrev : -geq * ctx.state.vPrev - ctx.state.iPrev;
    ctx.mna.stampConductance(nPole, 0, geq);
    ctx.mna.stampCurrentSource(nPole, 0, ieq);
  },
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const p = getOpAmpParams(ctx.comp, ctx.params);
    if (p.ideal || ctx.internalNodes.length === 0) return true;
    const nPole = ctx.internalNodes[0];
    const nOut = ctx.nodes[2];
    const vPole = nodeV(ctx.xPrev, nPole);

    // Smooth tanh rail clamping around [vMinus, vPlus]
    const mid = 0.5 * (p.vPlus + p.vMinus);
    const halfSpan = Math.max(0.5, 0.5 * (p.vPlus - p.vMinus));
    const u = (vPole - mid) / halfSpan;
    const th = Math.tanh(u);
    const vClamp = mid + halfSpan * th;
    const dClamp = 1 - th * th; // slope in (0, 1]

    const gOut = 1 / p.rOut;
    ctx.mna.stampConductance(nOut, 0, gOut);
    if (nOut > 0) {
      ctx.mna.stamp(nOut - 1, nPole - 1, -gOut * dClamp);
      const vEq = vClamp - dClamp * vPole;
      ctx.mna.stampRhs(nOut - 1, gOut * vEq);
    }

    const prevPole = ctx.state.vJunc1;
    ctx.state.vJunc1 = vPole;
    return Math.abs(vPole - prevPole) <= ctx.reltol * Math.max(Math.abs(vPole), 1) + 1e-4;
  },
  stampAC(ctx: AcStampContext) {
    const p = getOpAmpParams(ctx.comp, ctx.params);
    const [nP, nN, nOut] = ctx.nodes;
    if (p.ideal) {
      const row = ctx.extraRows[0];
      if (nOut > 0) ctx.mna.stamp(nOut - 1, row, 1, 0);
      if (nP > 0) ctx.mna.stamp(row, nP - 1, 1, 0);
      if (nN > 0) ctx.mna.stamp(row, nN - 1, -1, 0);
      return;
    }

    const nPole = ctx.internalNodes[0];
    const fp = p.gbw / Math.max(10, p.aol);
    const rPole = 1 / (2 * Math.PI * fp * C_POLE);
    const gmPole = p.aol / rPole;

    ctx.mna.stampAdmittance(nP, nN, 1 / p.rIn, 0);
    ctx.mna.stampAdmittance(nPole, 0, 1 / rPole, ctx.omega * C_POLE);
    if (nP > 0) ctx.mna.stamp(nPole - 1, nP - 1, -gmPole, 0);
    if (nN > 0) ctx.mna.stamp(nPole - 1, nN - 1, gmPole, 0);

    // Output stage linearized slope from DC op
    const vPoleOp = nodeV(ctx.opSolution, nPole);
    const mid = 0.5 * (p.vPlus + p.vMinus);
    const halfSpan = Math.max(0.5, 0.5 * (p.vPlus - p.vMinus));
    const th = Math.tanh((vPoleOp - mid) / halfSpan);
    const dClamp = Math.max(1e-4, 1 - th * th);

    const gOut = 1 / p.rOut;
    ctx.mna.stampAdmittance(nOut, 0, gOut, 0);
    if (nOut > 0) ctx.mna.stamp(nOut - 1, nPole - 1, -gOut * dClamp, 0);
  },
  noiseGenerators(ctx: NoiseContext): NoiseSource[] {
    const p = getOpAmpParams(ctx.comp, ctx.params);
    if (p.en <= 0) return [];
    const gOut = 1 / p.rOut;
    // Refer input voltage noise e_n to output via DC gain or directly across input rIn
    return [{
      nPlus: ctx.nodes[2],
      nMinus: 0,
      psdA2PerHz: (p.en * p.aol * gOut) ** 2,
      label: `${ctx.comp.refDes} (en)`
    }];
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const p = getOpAmpParams(ctx.comp, ctx.params);
    if (p.ideal) {
      const iOut = ctx.x[ctx.extraRows[0]];
      ctx.state.pinCurrents[0] = 0;
      ctx.state.pinCurrents[1] = 0;
      ctx.state.pinCurrents[2] = iOut;
      return;
    }
    const nPole = ctx.internalNodes[0];
    const vPole = nodeV(ctx.x, nPole);
    if (ctx.dt > 0) {
      const { isBe, scale } = effectiveDtScale(ctx.method, ctx.dt);
      const iCap = isBe
        ? C_POLE * scale * (vPole - ctx.state.vPrev)
        : C_POLE * scale * (vPole - ctx.state.vPrev) - ctx.state.iPrev;
      ctx.state.vPrev = vPole;
      ctx.state.iPrev = iCap;
    }
    const mid = 0.5 * (p.vPlus + p.vMinus);
    const halfSpan = Math.max(0.5, 0.5 * (p.vPlus - p.vMinus));
    const vClamp = mid + halfSpan * Math.tanh((vPole - mid) / halfSpan);
    const vOut = nodeV(ctx.x, ctx.nodes[2]);
    const iOut = (vOut - vClamp) / p.rOut;
    const iIn = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) / p.rIn;
    ctx.state.pinCurrents[0] = iIn;
    ctx.state.pinCurrents[1] = -iIn;
    ctx.state.pinCurrents[2] = iOut;
    ctx.state.powerW = Math.abs(vOut * iOut);
  }
};

export const ComparatorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const vHigh = getNum(ctx.comp, 'vHigh', 5, ctx.params);
    const openColl = Number(ctx.comp.params.openCollector ?? 1) === 1;
    const [nP, nN, nOut] = ctx.nodes;
    const vDiff = nodeV(ctx.xPrev, nP) - nodeV(ctx.xPrev, nN);
    const hi = vDiff >= 0;
    const changed = ctx.state.latch !== (hi ? 1 : 0);
    ctx.state.latch = hi ? 1 : 0;

    if (openColl) {
      const g = hi ? 1e-8 : 1 / 25;
      ctx.mna.stampConductance(nOut, 0, g);
    } else {
      const g = 1 / 25;
      ctx.mna.stampConductance(nOut, 0, g);
      if (hi) ctx.mna.stampCurrentSource(0, nOut, vHigh * g);
    }
    return !changed;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const vOut = nodeV(ctx.x, ctx.nodes[2]);
    const openColl = Number(ctx.comp.params.openCollector ?? 1) === 1;
    const hi = ctx.state.latch === 1;
    if (openColl) ctx.state.pinCurrents[2] = hi ? vOut * 1e-8 : vOut / 25;
    else {
      const vHigh = getNum(ctx.comp, 'vHigh', 5, ctx.params);
      ctx.state.pinCurrents[2] = (vOut - (hi ? vHigh : 0)) / 25;
    }
  }
};

/**
 * NE555 Timer IC
 * Pins: [gnd, trig, out, rst, ctrl, thrs, disc, vcc]
 * Internal 5k-5k-5k resistor ladder between VCC, CTRL (2/3 VCC), 1/3 VCC, and GND.
 */
export const Ne555Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const [nGnd, , , , nCtrl, , , nVcc] = ctx.nodes;
    // Internal divider: 5k from VCC->CTRL, 10k from CTRL->GND (exact 2/3 VCC at CTRL)
    ctx.mna.stampConductance(nVcc, nCtrl, 1 / 5000);
    ctx.mna.stampConductance(nCtrl, nGnd, 1 / 10000);
  },
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const [nGnd, nTrig, nOut, nRst, nCtrl, nThrs, nDisc, nVcc] = ctx.nodes;
    const vVcc = nodeV(ctx.xPrev, nVcc);
    const vGnd = nodeV(ctx.xPrev, nGnd);
    const vCtrl = nodeV(ctx.xPrev, nCtrl);
    const vTrig = nodeV(ctx.xPrev, nTrig);
    const vThrs = nodeV(ctx.xPrev, nThrs);
    const vRst = nodeV(ctx.xPrev, nRst);

    const vUpper = vCtrl;
    const vLower = vGnd + 0.5 * (vCtrl - vGnd);
    const rstActive = vRst - vGnd < 0.7 && nRst !== nVcc; // only if reset pulled low

    let q = ctx.state.latch;
    if (rstActive) {
      q = 0;
    } else if (vTrig < vLower) {
      q = 1;
    } else if (vThrs > vUpper) {
      q = 0;
    }

    const changed = q !== ctx.state.latch;
    ctx.state.latch = q;

    const rOut = Math.max(1, getNum(ctx.comp, 'rOut', 25, ctx.params));
    const gOut = 1 / rOut;
    const vDrive = q === 1 ? Math.max(vGnd, vVcc - 0.15) : vGnd + 0.1;

    ctx.mna.stampConductance(nOut, nGnd, gOut);
    ctx.mna.stampCurrentSource(nGnd, nOut, (vDrive - vGnd) * gOut);

    // Discharge pin (pin 7): shorted to GND via 15Ω when Q === 0, else Hi-Z
    const gDisc = q === 0 ? 1 / 15 : 1e-9;
    ctx.mna.stampConductance(nDisc, nGnd, gDisc);

    return !changed;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const [nGnd, , nOut, , , , nDisc, nVcc] = ctx.nodes;
    const rOut = Math.max(1, getNum(ctx.comp, 'rOut', 25, ctx.params));
    const vDrive = ctx.state.latch === 1 ? Math.max(nodeV(ctx.x, nGnd), nodeV(ctx.x, nVcc) - 0.15) : nodeV(ctx.x, nGnd) + 0.1;
    ctx.state.pinCurrents[2] = (nodeV(ctx.x, nOut) - vDrive) / rOut;
    ctx.state.pinCurrents[6] = (nodeV(ctx.x, nDisc) - nodeV(ctx.x, nGnd)) * (ctx.state.latch === 0 ? 1 / 15 : 1e-9);
  }
};

export const RegulatorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const [nIn, nGnd, nOut] = ctx.nodes;
    const vReg = getNum(ctx.comp, 'vOut', 5, ctx.params);
    const dropout = getNum(ctx.comp, 'dropout', 1.8, ctx.params);
    const rOut = Math.max(1e-3, getNum(ctx.comp, 'rOut', 0.05, ctx.params));
    const vIn = nodeV(ctx.xPrev, nIn) - nodeV(ctx.xPrev, nGnd);
    const vTarget = Math.max(0, Math.min(vReg, vIn - dropout));
    const g = 1 / rOut;
    ctx.mna.stampConductance(nOut, nGnd, g);
    ctx.mna.stampCurrentSource(nGnd, nOut, vTarget * g);
    // Quiescent + load pass current mirrored roughly to IN
    const vOut = nodeV(ctx.xPrev, nOut) - nodeV(ctx.xPrev, nGnd);
    const iLoad = Math.max(0, (vTarget - vOut) * g);
    ctx.mna.stampCurrentSource(nIn, nGnd, iLoad + 5e-3);
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const [nIn, nGnd, nOut] = ctx.nodes;
    const vReg = getNum(ctx.comp, 'vOut', 5, ctx.params);
    const dropout = getNum(ctx.comp, 'dropout', 1.8, ctx.params);
    const rOut = Math.max(1e-3, getNum(ctx.comp, 'rOut', 0.05, ctx.params));
    const vIn = nodeV(ctx.x, nIn) - nodeV(ctx.x, nGnd);
    const vTarget = Math.max(0, Math.min(vReg, vIn - dropout));
    const vOut = nodeV(ctx.x, nOut) - nodeV(ctx.x, nGnd);
    const iOut = (vOut - vTarget) / rOut;
    ctx.state.pinCurrents[2] = iOut;
    ctx.state.pinCurrents[0] = -iOut + 5e-3;
    ctx.state.powerW = Math.max(0, (vIn - vOut) * Math.max(0, -iOut));
  }
};

export const AnalogSwitchModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const [nA, nB, nCtrl] = ctx.nodes;
    const vTh = getNum(ctx.comp, 'vThresh', 2.5, ctx.params);
    const rOn = Math.max(1e-2, getNum(ctx.comp, 'rOn', 50, ctx.params));
    const rOff = Math.max(1e4, getNum(ctx.comp, 'rOff', 1e8, ctx.params));
    const closed = nodeV(ctx.xPrev, nCtrl) >= vTh;
    const changed = ctx.state.latch !== (closed ? 1 : 0);
    ctx.state.latch = closed ? 1 : 0;
    ctx.mna.stampConductance(nA, nB, 1 / (closed ? rOn : rOff));
    return !changed;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rOn = Math.max(1e-2, getNum(ctx.comp, 'rOn', 50, ctx.params));
    const rOff = Math.max(1e4, getNum(ctx.comp, 'rOff', 1e8, ctx.params));
    const r = ctx.state.latch === 1 ? rOn : rOff;
    const i = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) / r;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
  }
};
