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

/** Y-Connected 3-Phase AC Motor — Pins: [U (0), V (1), W (2)], 1 internal star neutral. */
export const ThreePhaseMotorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 1,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const r = Math.max(0.2, getNum(ctx.comp, 'rStator', 4, ctx.params));
    const nStar = ctx.internalNodes[0];
    const g = 1 / r;
    for (let i = 0; i < 3; i++) ctx.mna.stampConductance(ctx.nodes[i], nStar, g);
    ctx.mna.stampConductance(nStar, 0, 1e-6);
  },
  stampAC(ctx: AcStampContext) {
    const r = Math.max(0.2, getNum(ctx.comp, 'rStator', 4, ctx.params));
    const l = Math.max(1e-5, getNum(ctx.comp, 'lStator', 0.02, ctx.params));
    const zMag2 = r * r + (ctx.omega * l) * (ctx.omega * l);
    const g = r / zMag2;
    const b = -(ctx.omega * l) / zMag2;
    const nStar = ctx.internalNodes[0];
    for (let i = 0; i < 3; i++) ctx.mna.stampAdmittance(ctx.nodes[i], nStar, g, b);
    ctx.mna.stampAdmittance(nStar, 0, 1e-6, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const r = Math.max(0.2, getNum(ctx.comp, 'rStator', 4, ctx.params));
    const poles = Math.max(1, Math.round(getNum(ctx.comp, 'poles', 2, ctx.params)));
    const nStar = ctx.internalNodes[0];
    const vn = nodeV(ctx.x, nStar);
    const vu = nodeV(ctx.x, ctx.nodes[0]) - vn;
    const vv = nodeV(ctx.x, ctx.nodes[1]) - vn;
    const vw = nodeV(ctx.x, ctx.nodes[2]) - vn;
    const alpha = (2 * vu - vv - vw) / 3;
    const beta = (vv - vw) / Math.sqrt(3);
    const mag = Math.hypot(alpha, beta);
    const theta = Math.atan2(beta, alpha);
    let rpm = 0;
    if (ctx.dt > 0 && mag > 0.2) {
      let dTheta = theta - ctx.state.vPrev;
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      ctx.state.vPrev = theta;
      const omegaMech = dTheta / (ctx.dt * poles);
      ctx.state.vJunc1 = (ctx.state.vJunc1 + omegaMech * ctx.dt) % (Math.PI * 2);
      rpm = Math.round((omegaMech * 60) / (Math.PI * 2));
    }
    ctx.state.pinCurrents[0] = vu / r;
    ctx.state.pinCurrents[1] = vv / r;
    ctx.state.pinCurrents[2] = vw / r;
    ctx.state.powerW = (vu * vu + vv * vv + vw * vw) / r;
    ctx.state.visual.motorAngle = ctx.state.vJunc1;
    ctx.state.visual.motorRpm = rpm;
    ctx.state.visual.readingText = `${rpm} RPM`;
  }
};

/** 1-Pin Threshold Stop Trigger Monitor — Pins: [in (0)]. */
export const StopTriggerModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    ctx.mna.stampConductance(ctx.nodes[0], 0, 1e-9);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const v = nodeV(ctx.x, ctx.nodes[0]);
    const th = getNum(ctx.comp, 'threshold', 2.5, ctx.params);
    const falling = String(ctx.comp.params.edge ?? 'rising') === 'falling';
    const hit = falling ? v <= th : v >= th;
    if (hit) ctx.state.latch = 1;
    ctx.state.visual.operatingRegion = ctx.state.latch === 1 ? 'TRIPPED' : 'ARMED';
    ctx.state.visual.readingText = ctx.state.latch === 1 ? 'TRIPPED' : formatSiValue(v, 'V', 2);
  }
};

/** 1-Pin Non-Invasive Test Point Voltage Badge — Pins: [p (0)]. */
export const TestPointModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    ctx.mna.stampConductance(ctx.nodes[0], 0, 1e-9);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const v = nodeV(ctx.x, ctx.nodes[0]);
    const txt = formatSiValue(v, 'V', 3);
    ctx.state.visual.readingText = txt;
    ctx.state.visual.operatingRegion = txt;
  }
};
