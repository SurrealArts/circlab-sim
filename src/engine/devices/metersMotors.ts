import { formatSiValue, parseSiValue } from '../utils/si';
import {
  type AcStampContext,
  type DeviceModel,
  type HistoryUpdateContext,
  type StampContext,
  nodeV
} from './interface';
import type { ComponentInstance } from '../model/types';

function getNum(comp: ComponentInstance, key: string, fallback: number, params: Record<string, number>): number {
  const v = parseSiValue(comp.params[key], params);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

/** Electromechanical Brushed DC Motor (Armature R + Back-EMF V = Ke*omega + J/B inertia). */
export const DcMotorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const rArm = Math.max(0.1, getNum(ctx.comp, 'rArm', 2.0, ctx.params));
    const ke = Math.max(1e-4, getNum(ctx.comp, 'ke', 0.05, ctx.params));
    const omega = ctx.state.vPrev;
    const vEmf = ke * omega;
    const gArm = 1 / rArm;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], gArm);
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], -gArm * vEmf);
  },
  stampAC(ctx: AcStampContext) {
    const rArm = Math.max(0.1, getNum(ctx.comp, 'rArm', 2.0, ctx.params));
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 1 / rArm, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rArm = Math.max(0.1, getNum(ctx.comp, 'rArm', 2.0, ctx.params));
    const ke = Math.max(1e-4, getNum(ctx.comp, 'ke', 0.05, ctx.params));
    const j = Math.max(1e-6, getNum(ctx.comp, 'inertia', 1e-4, ctx.params));
    const damp = Math.max(1e-6, getNum(ctx.comp, 'friction', 5e-4, ctx.params));

    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const omega = ctx.state.vPrev;
    const iArm = (v - ke * omega) / rArm;
    if (ctx.dt > 0) {
      const alpha = (ke * iArm - damp * omega) / j;
      const nextOmega = omega + alpha * ctx.dt;
      ctx.state.vPrev = nextOmega;
      ctx.state.vJunc1 = (ctx.state.vJunc1 + nextOmega * ctx.dt) % (Math.PI * 2);
    }
    const rpm = Math.round((ctx.state.vPrev * 60) / (Math.PI * 2));
    ctx.state.pinCurrents[0] = iArm;
    ctx.state.pinCurrents[1] = -iArm;
    ctx.state.powerW = iArm * iArm * rArm;
    ctx.state.visual.motorAngle = ctx.state.vJunc1;
    ctx.state.visual.motorRpm = rpm;
    ctx.state.visual.readingText = `${rpm} RPM`;
  }
};

/** Schematic Digital Voltmeter (10 MΩ input impedance) — Pins: [+ (0), - (1)]. */
export const VoltmeterModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const rIn = Math.max(1e3, getNum(ctx.comp, 'rIn', 1e7, ctx.params));
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1 / rIn);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const txt = formatSiValue(v, 'V', 3);
    ctx.state.visual.readingText = txt;
    ctx.state.visual.operatingRegion = txt;
  }
};

/** Zero-Drop Series Schematic Ammeter — Pins: [+ (0), - (1)]. */
export const AmmeterModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], 0);
  },
  stampAC(ctx: AcStampContext) {
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], 0, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    const txt = formatSiValue(i, 'A', 3);
    ctx.state.visual.readingText = txt;
    ctx.state.visual.operatingRegion = txt;
  }
};

/** Schematic Ohmmeter (1 mA test current + 1 MΩ shunt) — Pins: [+ (0), - (1)]. */
export const OhmmeterModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const iTest = Math.max(1e-6, getNum(ctx.comp, 'iTest', 1e-3, ctx.params));
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1e-6);
    ctx.mna.stampCurrentSource(ctx.nodes[1], ctx.nodes[0], iTest * ctx.sourceScale);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const iTest = Math.max(1e-6, getNum(ctx.comp, 'iTest', 1e-3, ctx.params));
    const v = Math.max(0, nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]));
    const iDut = iTest - v * 1e-6;
    const rMeas = iDut > 1e-8 ? v / iDut : Infinity;
    const txt = !Number.isFinite(rMeas) || rMeas > 900e3 ? 'OL' : formatSiValue(rMeas, 'Ω', 3);
    ctx.state.pinCurrents[0] = -iDut;
    ctx.state.pinCurrents[1] = iDut;
    ctx.state.visual.readingText = txt;
    ctx.state.visual.operatingRegion = txt;
  }
};

/** 4-Terminal Real-Time Wattmeter — Pins: [iIn (0), iOut (1), vP (2), vN (3)]. */
export const WattmeterModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], 0);
    ctx.mna.stampConductance(ctx.nodes[2], ctx.nodes[3], 1e-7);
  },
  stampAC(ctx: AcStampContext) {
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], 0, 0);
    ctx.mna.stampAdmittance(ctx.nodes[2], ctx.nodes[3], 1e-7, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    const v = nodeV(ctx.x, ctx.nodes[2]) - nodeV(ctx.x, ctx.nodes[3]);
    const pInst = v * i;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = pInst;
    const txt = formatSiValue(pInst, 'W', 3);
    ctx.state.visual.readingText = txt;
    ctx.state.visual.operatingRegion = txt;
  }
};
