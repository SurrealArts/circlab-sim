import { parseSiValue } from '../utils/si';
import {
  type AcStampContext,
  type DeviceModel,
  type HistoryUpdateContext,
  type IntegrationMethod,
  KB,
  type NoiseContext,
  type NoiseSource,
  type StampContext,
  effectiveDtScale,
  nodeV
} from './interface';
import type { ComponentInstance } from '../model/types';

function resolveVal(comp: ComponentInstance, key: string, fallback: number, params: Record<string, number>): number {
  const v = parseSiValue(comp.params[key], params);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

export const ResistorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const r = Math.max(1e-6, resolveVal(ctx.comp, 'resistance', 1000, ctx.params));
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1 / r);
  },
  stampAC(ctx: AcStampContext) {
    const r = Math.max(1e-6, resolveVal(ctx.comp, 'resistance', 1000, ctx.params));
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 1 / r, 0);
  },
  noiseGenerators(ctx: NoiseContext): NoiseSource[] {
    const r = Math.max(1e-6, resolveVal(ctx.comp, 'resistance', 1000, ctx.params));
    return [{
      nPlus: ctx.nodes[0],
      nMinus: ctx.nodes[1],
      psdA2PerHz: (4 * KB * ctx.tempK) / r,
      label: ctx.comp.refDes
    }];
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const r = Math.max(1e-6, resolveVal(ctx.comp, 'resistance', 1000, ctx.params));
    const va = nodeV(ctx.x, ctx.nodes[0]);
    const vb = nodeV(ctx.x, ctx.nodes[1]);
    const i = (va - vb) / r;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = i * i * r;
  },
  toSpiceLine(comp, nodeNames) {
    const r = resolveVal(comp, 'resistance', 1000, {});
    return `${comp.refDes} ${nodeNames[0]} ${nodeNames[1]} ${r}`;
  }
};

export const CapacitorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: (comp) => (Number(comp.params.esr ?? 0) > 0 ? 1 : 0),
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const esr = Math.max(0, resolveVal(ctx.comp, 'esr', 0, ctx.params));
    if (esr > 0 && ctx.internalNodes.length > 0) {
      ctx.mna.stampConductance(ctx.nodes[0], ctx.internalNodes[0], 1 / esr);
    }
  },
  stampDc(ctx: StampContext) {
    const nPos = ctx.internalNodes.length > 0 ? ctx.internalNodes[0] : ctx.nodes[0];
    ctx.mna.stampConductance(nPos, ctx.nodes[1], 1e-12);
  },
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const c = Math.max(1e-15, resolveVal(ctx.comp, 'capacitance', 1e-6, ctx.params));
    const nPos = ctx.internalNodes.length > 0 ? ctx.internalNodes[0] : ctx.nodes[0];
    const nNeg = ctx.nodes[1];

    if (method === 'be') {
      const geq = c / dt;
      const ieq = -geq * ctx.state.vPrev;
      ctx.mna.stampConductance(nPos, nNeg, geq);
      ctx.mna.stampCurrentSource(nPos, nNeg, ieq);
    } else if (method === 'trap') {
      const geq = (2 * c) / dt;
      const ieq = -geq * ctx.state.vPrev - ctx.state.iPrev;
      ctx.mna.stampConductance(nPos, nNeg, geq);
      ctx.mna.stampCurrentSource(nPos, nNeg, ieq);
    } else if (method === 'trbdf2_s1') {
      const gamma = 2 - Math.SQRT2;
      const geq = (2 * c) / (gamma * dt);
      const ieq = -geq * ctx.state.vPrev - ctx.state.iPrev;
      ctx.mna.stampConductance(nPos, nNeg, geq);
      ctx.mna.stampCurrentSource(nPos, nNeg, ieq);
    } else {
      // trbdf2_s2
      const gamma = 2 - Math.SQRT2;
      const geq = (2 * c) / (gamma * dt);
      const vStage = ctx.state.vStage ?? ctx.state.vPrev;
      const ieq =
        -(c / (gamma * (1 - gamma) * dt)) * vStage +
        (((1 - gamma) * c) / (gamma * dt)) * ctx.state.vPrev;
      ctx.mna.stampConductance(nPos, nNeg, geq);
      ctx.mna.stampCurrentSource(nPos, nNeg, ieq);
    }
  },
  stampAC(ctx: AcStampContext) {
    const c = Math.max(1e-15, resolveVal(ctx.comp, 'capacitance', 1e-6, ctx.params));
    const esr = Math.max(0, resolveVal(ctx.comp, 'esr', 0, ctx.params));
    if (esr > 0 && ctx.internalNodes.length > 0) {
      ctx.mna.stampAdmittance(ctx.nodes[0], ctx.internalNodes[0], 1 / esr, 0);
      ctx.mna.stampAdmittance(ctx.internalNodes[0], ctx.nodes[1], 0, ctx.omega * c);
    } else {
      ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 0, ctx.omega * c);
    }
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const c = Math.max(1e-15, resolveVal(ctx.comp, 'capacitance', 1e-6, ctx.params));
    const nPos = ctx.internalNodes.length > 0 ? ctx.internalNodes[0] : ctx.nodes[0];
    const vCap = nodeV(ctx.x, nPos) - nodeV(ctx.x, ctx.nodes[1]);
    let iCap = 0;
    if (ctx.dt > 0) {
      if (ctx.method === 'be') {
        iCap = (c / ctx.dt) * (vCap - ctx.state.vPrev);
      } else if (ctx.method === 'trap') {
        iCap = ((2 * c) / ctx.dt) * (vCap - ctx.state.vPrev) - ctx.state.iPrev;
      } else if (ctx.method === 'trbdf2_s1') {
        const gamma = 2 - Math.SQRT2;
        iCap = ((2 * c) / (gamma * ctx.dt)) * (vCap - ctx.state.vPrev) - ctx.state.iPrev;
        ctx.state.vStage = vCap;
        ctx.state.iStage = iCap;
        ctx.state.pinCurrents[0] = iCap;
        ctx.state.pinCurrents[1] = -iCap;
        return;
      } else {
        const gamma = 2 - Math.SQRT2;
        const vStage = ctx.state.vStage ?? ctx.state.vPrev;
        iCap =
          ((2 - gamma) / ((1 - gamma) * ctx.dt)) * c * vCap -
          (c / (gamma * (1 - gamma) * ctx.dt)) * vStage +
          (((1 - gamma) * c) / (gamma * ctx.dt)) * ctx.state.vPrev;
      }
    }
    ctx.state.vPrev = vCap;
    ctx.state.iPrev = iCap;
    ctx.state.pinCurrents[0] = iCap;
    ctx.state.pinCurrents[1] = -iCap;
    const esr = Math.max(0, resolveVal(ctx.comp, 'esr', 0, ctx.params));
    ctx.state.powerW = iCap * iCap * esr;
  },
  toSpiceLine(comp, nodeNames) {
    const c = resolveVal(comp, 'capacitance', 1e-6, {});
    return `${comp.refDes} ${nodeNames[0]} ${nodeNames[1]} ${c}`;
  }
};

export const InductorModel: DeviceModel = {
  extraVarCount: () => 1, // Explicit branch current I_L
  internalNodeCount: (comp) => (Number(comp.params.dcr ?? 0) > 0 ? 1 : 0),
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const dcr = Math.max(0, resolveVal(ctx.comp, 'dcr', 0.05, ctx.params));
    const nPos = ctx.internalNodes.length > 0 ? ctx.internalNodes[0] : ctx.nodes[0];
    if (dcr > 0 && ctx.internalNodes.length > 0) {
      ctx.mna.stampConductance(ctx.nodes[0], nPos, 1 / dcr);
    }
    const row = ctx.extraRows[0];
    if (nPos > 0) {
      ctx.mna.stamp(nPos - 1, row, 1);
      ctx.mna.stamp(row, nPos - 1, 1);
    }
    if (ctx.nodes[1] > 0) {
      ctx.mna.stamp(ctx.nodes[1] - 1, row, -1);
      ctx.mna.stamp(row, ctx.nodes[1] - 1, -1);
    }
  },
  stampDc(ctx: StampContext) {
    // At DC, V_L = 0 (ideal short; DCR is already stamped in stampLinear)
    ctx.mna.stamp(ctx.extraRows[0], ctx.extraRows[0], -1e-9);
  },
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const l = Math.max(1e-12, resolveVal(ctx.comp, 'inductance', 10e-3, ctx.params));
    const row = ctx.extraRows[0];
    if (method === 'be') {
      const rEq = l / dt;
      ctx.mna.stamp(row, row, -rEq);
      ctx.mna.stampRhs(row, -rEq * ctx.state.iPrev);
    } else if (method === 'trap') {
      const rEq = (2 * l) / dt;
      ctx.mna.stamp(row, row, -rEq);
      ctx.mna.stampRhs(row, -rEq * ctx.state.iPrev - ctx.state.vPrev);
    } else if (method === 'trbdf2_s1') {
      const gamma = 2 - Math.SQRT2;
      const rEq = (2 * l) / (gamma * dt);
      ctx.mna.stamp(row, row, -rEq);
      ctx.mna.stampRhs(row, -rEq * ctx.state.iPrev - ctx.state.vPrev);
    } else {
      const gamma = 2 - Math.SQRT2;
      const rEq = (2 * l) / (gamma * dt);
      const iStage = ctx.state.iStage ?? ctx.state.iPrev;
      ctx.mna.stamp(row, row, -rEq);
      ctx.mna.stampRhs(
        row,
        -(l / (gamma * (1 - gamma) * dt)) * iStage + (((1 - gamma) * l) / (gamma * dt)) * ctx.state.iPrev
      );
    }
  },
  stampAC(ctx: AcStampContext) {
    const l = Math.max(1e-12, resolveVal(ctx.comp, 'inductance', 10e-3, ctx.params));
    const dcr = Math.max(0, resolveVal(ctx.comp, 'dcr', 0.05, ctx.params));
    const nPos = ctx.internalNodes.length > 0 ? ctx.internalNodes[0] : ctx.nodes[0];
    if (dcr > 0 && ctx.internalNodes.length > 0) {
      ctx.mna.stampAdmittance(ctx.nodes[0], nPos, 1 / dcr, 0);
    }
    const row = ctx.extraRows[0];
    if (nPos > 0) {
      ctx.mna.stamp(nPos - 1, row, 1, 0);
      ctx.mna.stamp(row, nPos - 1, 1, 0);
    }
    if (ctx.nodes[1] > 0) {
      ctx.mna.stamp(ctx.nodes[1] - 1, row, -1, 0);
      ctx.mna.stamp(row, ctx.nodes[1] - 1, -1, 0);
    }
    ctx.mna.stamp(row, row, 0, -ctx.omega * l);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const iL = ctx.x[ctx.extraRows[0]];
    const nPos = ctx.internalNodes.length > 0 ? ctx.internalNodes[0] : ctx.nodes[0];
    const vL = nodeV(ctx.x, nPos) - nodeV(ctx.x, ctx.nodes[1]);
    if (ctx.method === 'trbdf2_s1') {
      ctx.state.vStage = vL;
      ctx.state.iStage = iL;
    } else {
      ctx.state.vPrev = vL;
      ctx.state.iPrev = iL;
    }
    ctx.state.pinCurrents[0] = iL;
    ctx.state.pinCurrents[1] = -iL;
    const dcr = Math.max(0, resolveVal(ctx.comp, 'dcr', 0.05, ctx.params));
    ctx.state.powerW = iL * iL * dcr;
  },
  toSpiceLine(comp, nodeNames) {
    const l = resolveVal(comp, 'inductance', 10e-3, {});
    return `${comp.refDes} ${nodeNames[0]} ${nodeNames[1]} ${l}`;
  }
};

export const PotentiometerModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const rTotal = Math.max(1e-3, resolveVal(ctx.comp, 'resistance', 10000, ctx.params));
    let pos = Math.min(0.999, Math.max(0.001, Number(ctx.comp.params.position ?? 0.5)));
    if (ctx.comp.params.taper === 'log') {
      pos = Math.pow(pos, 2.2);
    }
    const r1 = rTotal * pos;
    const r2 = rTotal * (1 - pos);
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[2], 1 / r1);
    ctx.mna.stampConductance(ctx.nodes[2], ctx.nodes[1], 1 / r2);
  },
  stampAC(ctx: AcStampContext) {
    const rTotal = Math.max(1e-3, resolveVal(ctx.comp, 'resistance', 10000, ctx.params));
    let pos = Math.min(0.999, Math.max(0.001, Number(ctx.comp.params.position ?? 0.5)));
    if (ctx.comp.params.taper === 'log') pos = Math.pow(pos, 2.2);
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[2], 1 / (rTotal * pos), 0);
    ctx.mna.stampAdmittance(ctx.nodes[2], ctx.nodes[1], 1 / (rTotal * (1 - pos)), 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rTotal = Math.max(1e-3, resolveVal(ctx.comp, 'resistance', 10000, ctx.params));
    let pos = Math.min(0.999, Math.max(0.001, Number(ctx.comp.params.position ?? 0.5)));
    if (ctx.comp.params.taper === 'log') pos = Math.pow(pos, 2.2);
    const r1 = rTotal * pos;
    const r2 = rTotal * (1 - pos);
    const va = nodeV(ctx.x, ctx.nodes[0]);
    const vb = nodeV(ctx.x, ctx.nodes[1]);
    const vw = nodeV(ctx.x, ctx.nodes[2]);
    const i1 = (va - vw) / r1;
    const i2 = (vb - vw) / r2;
    ctx.state.pinCurrents[0] = i1;
    ctx.state.pinCurrents[1] = i2;
    ctx.state.pinCurrents[2] = -(i1 + i2);
    ctx.state.powerW = i1 * i1 * r1 + i2 * i2 * r2;
  }
};

export const TransformerModel: DeviceModel = {
  extraVarCount: () => 2, // I1, I2
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const [p1, p2, s1, s2] = ctx.nodes;
    const [r1, r2] = ctx.extraRows;
    if (p1 > 0) { ctx.mna.stamp(p1 - 1, r1, 1); ctx.mna.stamp(r1, p1 - 1, 1); }
    if (p2 > 0) { ctx.mna.stamp(p2 - 1, r1, -1); ctx.mna.stamp(r1, p2 - 1, -1); }
    if (s1 > 0) { ctx.mna.stamp(s1 - 1, r2, 1); ctx.mna.stamp(r2, s1 - 1, 1); }
    if (s2 > 0) { ctx.mna.stamp(s2 - 1, r2, -1); ctx.mna.stamp(r2, s2 - 1, -1); }
  },
  stampDc(ctx: StampContext) {
    const [r1, r2] = ctx.extraRows;
    ctx.mna.stamp(r1, r1, -1e-3);
    ctx.mna.stamp(r2, r2, -1e-3);
  },
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const l1 = Math.max(1e-9, resolveVal(ctx.comp, 'l1', 0.1, ctx.params));
    const l2 = Math.max(1e-9, resolveVal(ctx.comp, 'l2', 0.1, ctx.params));
    const k = Math.max(-0.9999, Math.min(0.9999, resolveVal(ctx.comp, 'coupling', 0.999, ctx.params)));
    const m = k * Math.sqrt(l1 * l2);
    const [r1, r2] = ctx.extraRows;
    const { isBe, scale } = effectiveDtScale(method, dt);
    ctx.mna.stamp(r1, r1, -l1 * scale);
    ctx.mna.stamp(r1, r2, -m * scale);
    ctx.mna.stamp(r2, r1, -m * scale);
    ctx.mna.stamp(r2, r2, -l2 * scale);

    const i1 = ctx.state.iPrev;
    const i2 = ctx.state.iPrev2 ?? 0;
    const v1 = ctx.state.vPrev;
    const v2 = ctx.state.vPrev2 ?? 0;
    if (isBe) {
      ctx.mna.stampRhs(r1, -(l1 * i1 + m * i2) * scale);
      ctx.mna.stampRhs(r2, -(m * i1 + l2 * i2) * scale);
    } else {
      ctx.mna.stampRhs(r1, -(l1 * i1 + m * i2) * scale - v1);
      ctx.mna.stampRhs(r2, -(m * i1 + l2 * i2) * scale - v2);
    }
  },
  stampAC(ctx: AcStampContext) {
    const l1 = Math.max(1e-9, resolveVal(ctx.comp, 'l1', 0.1, ctx.params));
    const l2 = Math.max(1e-9, resolveVal(ctx.comp, 'l2', 0.1, ctx.params));
    const k = Math.max(-0.9999, Math.min(0.9999, resolveVal(ctx.comp, 'coupling', 0.999, ctx.params)));
    const m = k * Math.sqrt(l1 * l2);
    const [p1, p2, s1, s2] = ctx.nodes;
    const [r1, r2] = ctx.extraRows;
    if (p1 > 0) { ctx.mna.stamp(p1 - 1, r1, 1, 0); ctx.mna.stamp(r1, p1 - 1, 1, 0); }
    if (p2 > 0) { ctx.mna.stamp(p2 - 1, r1, -1, 0); ctx.mna.stamp(r1, p2 - 1, -1, 0); }
    if (s1 > 0) { ctx.mna.stamp(s1 - 1, r2, 1, 0); ctx.mna.stamp(r2, s1 - 1, 1, 0); }
    if (s2 > 0) { ctx.mna.stamp(s2 - 1, r2, -1, 0); ctx.mna.stamp(r2, s2 - 1, -1, 0); }
    ctx.mna.stamp(r1, r1, -1e-4, -ctx.omega * l1);
    ctx.mna.stamp(r1, r2, 0, -ctx.omega * m);
    ctx.mna.stamp(r2, r1, 0, -ctx.omega * m);
    ctx.mna.stamp(r2, r2, -1e-4, -ctx.omega * l2);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i1 = ctx.x[ctx.extraRows[0]];
    const i2 = ctx.x[ctx.extraRows[1]];
    ctx.state.iPrev = i1;
    ctx.state.iPrev2 = i2;
    ctx.state.vPrev = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    ctx.state.vPrev2 = nodeV(ctx.x, ctx.nodes[2]) - nodeV(ctx.x, ctx.nodes[3]);
    ctx.state.pinCurrents[0] = i1;
    ctx.state.pinCurrents[1] = -i1;
    ctx.state.pinCurrents[2] = i2;
    ctx.state.pinCurrents[3] = -i2;
  }
};

/** 3-Winding Custom Transformer (pins: p1, p2, s1a, s1b, s2a, s2b; 3 extra branch currents). */
export const CustomTransformerModel: DeviceModel = {
  extraVarCount: () => 3, // I1, I2, I3
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const [p1, p2, s1a, s1b, s2a, s2b] = ctx.nodes;
    const [r1, r2, r3] = ctx.extraRows;
    const pairs: Array<[number, number, number]> = [
      [p1, p2, r1],
      [s1a, s1b, r2],
      [s2a, s2b, r3]
    ];
    for (const [a, b, r] of pairs) {
      if (a > 0) { ctx.mna.stamp(a - 1, r, 1); ctx.mna.stamp(r, a - 1, 1); }
      if (b > 0) { ctx.mna.stamp(b - 1, r, -1); ctx.mna.stamp(r, b - 1, -1); }
    }
  },
  stampDc(ctx: StampContext) {
    const [r1, r2, r3] = ctx.extraRows;
    ctx.mna.stamp(r1, r1, -1e-3);
    ctx.mna.stamp(r2, r2, -1e-3);
    ctx.mna.stamp(r3, r3, -1e-3);
  },
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const l1 = Math.max(1e-9, resolveVal(ctx.comp, 'l1', 0.1, ctx.params));
    const n1 = Math.max(0.01, resolveVal(ctx.comp, 'ratio1', 1, ctx.params));
    const n2 = Math.max(0.01, resolveVal(ctx.comp, 'ratio2', 0.5, ctx.params));
    const l2 = l1 * n1 * n1;
    const l3 = l1 * n2 * n2;
    const k = Math.max(-0.9999, Math.min(0.9999, resolveVal(ctx.comp, 'coupling', 0.999, ctx.params)));
    const L = [
      [l1, k * Math.sqrt(l1 * l2), k * Math.sqrt(l1 * l3)],
      [k * Math.sqrt(l1 * l2), l2, k * Math.sqrt(l2 * l3)],
      [k * Math.sqrt(l1 * l3), k * Math.sqrt(l2 * l3), l3]
    ];
    const { isBe, scale } = effectiveDtScale(method, dt);
    const rows = ctx.extraRows;
    const iPrev = [ctx.state.iPrev, ctx.state.iPrev2 ?? 0, ctx.state.iStage ?? 0];
    const vPrev = [ctx.state.vPrev, ctx.state.vPrev2 ?? 0, ctx.state.vStage ?? 0];
    for (let i = 0; i < 3; i++) {
      let liSum = 0;
      for (let j = 0; j < 3; j++) {
        ctx.mna.stamp(rows[i], rows[j], -L[i][j] * scale);
        liSum += L[i][j] * iPrev[j];
      }
      ctx.mna.stampRhs(rows[i], -liSum * scale - (isBe ? 0 : vPrev[i]));
    }
  },
  stampAC(ctx: AcStampContext) {
    const l1 = Math.max(1e-9, resolveVal(ctx.comp, 'l1', 0.1, ctx.params));
    const n1 = Math.max(0.01, resolveVal(ctx.comp, 'ratio1', 1, ctx.params));
    const n2 = Math.max(0.01, resolveVal(ctx.comp, 'ratio2', 0.5, ctx.params));
    const l2 = l1 * n1 * n1;
    const l3 = l1 * n2 * n2;
    const k = Math.max(-0.9999, Math.min(0.9999, resolveVal(ctx.comp, 'coupling', 0.999, ctx.params)));
    const L = [
      [l1, k * Math.sqrt(l1 * l2), k * Math.sqrt(l1 * l3)],
      [k * Math.sqrt(l1 * l2), l2, k * Math.sqrt(l2 * l3)],
      [k * Math.sqrt(l1 * l3), k * Math.sqrt(l2 * l3), l3]
    ];
    const [p1, p2, s1a, s1b, s2a, s2b] = ctx.nodes;
    const [r1, r2, r3] = ctx.extraRows;
    const pairs: Array<[number, number, number]> = [
      [p1, p2, r1],
      [s1a, s1b, r2],
      [s2a, s2b, r3]
    ];
    for (const [a, b, r] of pairs) {
      if (a > 0) { ctx.mna.stamp(a - 1, r, 1, 0); ctx.mna.stamp(r, a - 1, 1, 0); }
      if (b > 0) { ctx.mna.stamp(b - 1, r, -1, 0); ctx.mna.stamp(r, b - 1, -1, 0); }
    }
    const rows = [r1, r2, r3];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        ctx.mna.stamp(rows[i], rows[j], i === j ? -1e-4 : 0, -ctx.omega * L[i][j]);
      }
    }
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i1 = ctx.x[ctx.extraRows[0]];
    const i2 = ctx.x[ctx.extraRows[1]];
    const i3 = ctx.x[ctx.extraRows[2]];
    ctx.state.iPrev = i1;
    ctx.state.iPrev2 = i2;
    ctx.state.iStage = i3;
    ctx.state.vPrev = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    ctx.state.vPrev2 = nodeV(ctx.x, ctx.nodes[2]) - nodeV(ctx.x, ctx.nodes[3]);
    ctx.state.vStage = nodeV(ctx.x, ctx.nodes[4]) - nodeV(ctx.x, ctx.nodes[5]);
    ctx.state.pinCurrents[0] = i1;
    ctx.state.pinCurrents[1] = -i1;
    ctx.state.pinCurrents[2] = i2;
    ctx.state.pinCurrents[3] = -i2;
    ctx.state.pinCurrents[4] = i3;
    ctx.state.pinCurrents[5] = -i3;
  }
};

/** Center-Tapped Transformer (pins: p1, p2, s1, ct, s2; 3 extra branch current variables). */
export const TappedTransformerModel: DeviceModel = {
  extraVarCount: () => 3, // I1, I2a, I2b
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const [p1, p2, s1, ct, s2] = ctx.nodes;
    const [r1, r2, r3] = ctx.extraRows;
    if (p1 > 0) { ctx.mna.stamp(p1 - 1, r1, 1); ctx.mna.stamp(r1, p1 - 1, 1); }
    if (p2 > 0) { ctx.mna.stamp(p2 - 1, r1, -1); ctx.mna.stamp(r1, p2 - 1, -1); }
    if (s1 > 0) { ctx.mna.stamp(s1 - 1, r2, 1); ctx.mna.stamp(r2, s1 - 1, 1); }
    if (ct > 0) { ctx.mna.stamp(ct - 1, r2, -1); ctx.mna.stamp(r2, ct - 1, -1); }
    if (ct > 0) { ctx.mna.stamp(ct - 1, r3, 1); ctx.mna.stamp(r3, ct - 1, 1); }
    if (s2 > 0) { ctx.mna.stamp(s2 - 1, r3, -1); ctx.mna.stamp(r3, s2 - 1, -1); }
  },
  stampDc(ctx: StampContext) {
    const [r1, r2, r3] = ctx.extraRows;
    ctx.mna.stamp(r1, r1, -1e-3);
    ctx.mna.stamp(r2, r2, -1e-3);
    ctx.mna.stamp(r3, r3, -1e-3);
  },
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const l1 = Math.max(1e-9, resolveVal(ctx.comp, 'l1', 0.1, ctx.params));
    const ratio = Math.max(0.05, resolveVal(ctx.comp, 'turnsRatio', 1, ctx.params));
    const l2Half = l1 * ratio * ratio * 0.25;
    const k = Math.max(-0.9999, Math.min(0.9999, resolveVal(ctx.comp, 'coupling', 0.999, ctx.params)));
    const m12 = k * Math.sqrt(l1 * l2Half);
    const m23 = k * l2Half;
    const [r1, r2, r3] = ctx.extraRows;
    const { isBe, scale } = effectiveDtScale(method, dt);

    ctx.mna.stamp(r1, r1, -l1 * scale);
    ctx.mna.stamp(r1, r2, -m12 * scale);
    ctx.mna.stamp(r1, r3, -m12 * scale);
    ctx.mna.stamp(r2, r1, -m12 * scale);
    ctx.mna.stamp(r2, r2, -l2Half * scale);
    ctx.mna.stamp(r2, r3, -m23 * scale);
    ctx.mna.stamp(r3, r1, -m12 * scale);
    ctx.mna.stamp(r3, r2, -m23 * scale);
    ctx.mna.stamp(r3, r3, -l2Half * scale);

    const i1 = ctx.state.iPrev;
    const i2 = ctx.state.iPrev2 ?? 0;
    const i3 = ctx.state.iStage ?? 0;
    const v1 = ctx.state.vPrev;
    const v2 = ctx.state.vPrev2 ?? 0;
    const v3 = ctx.state.vStage ?? 0;

    const rhs1 = -(l1 * i1 + m12 * i2 + m12 * i3) * scale - (isBe ? 0 : v1);
    const rhs2 = -(m12 * i1 + l2Half * i2 + m23 * i3) * scale - (isBe ? 0 : v2);
    const rhs3 = -(m12 * i1 + m23 * i2 + l2Half * i3) * scale - (isBe ? 0 : v3);
    ctx.mna.stampRhs(r1, rhs1);
    ctx.mna.stampRhs(r2, rhs2);
    ctx.mna.stampRhs(r3, rhs3);
  },
  stampAC(ctx: AcStampContext) {
    const l1 = Math.max(1e-9, resolveVal(ctx.comp, 'l1', 0.1, ctx.params));
    const ratio = Math.max(0.05, resolveVal(ctx.comp, 'turnsRatio', 1, ctx.params));
    const l2Half = l1 * ratio * ratio * 0.25;
    const k = Math.max(-0.9999, Math.min(0.9999, resolveVal(ctx.comp, 'coupling', 0.999, ctx.params)));
    const m12 = k * Math.sqrt(l1 * l2Half);
    const m23 = k * l2Half;
    const [p1, p2, s1, ct, s2] = ctx.nodes;
    const [r1, r2, r3] = ctx.extraRows;
    if (p1 > 0) { ctx.mna.stamp(p1 - 1, r1, 1, 0); ctx.mna.stamp(r1, p1 - 1, 1, 0); }
    if (p2 > 0) { ctx.mna.stamp(p2 - 1, r1, -1, 0); ctx.mna.stamp(r1, p2 - 1, -1, 0); }
    if (s1 > 0) { ctx.mna.stamp(s1 - 1, r2, 1, 0); ctx.mna.stamp(r2, s1 - 1, 1, 0); }
    if (ct > 0) { ctx.mna.stamp(ct - 1, r2, -1, 0); ctx.mna.stamp(r2, ct - 1, -1, 0); }
    if (ct > 0) { ctx.mna.stamp(ct - 1, r3, 1, 0); ctx.mna.stamp(r3, ct - 1, 1, 0); }
    if (s2 > 0) { ctx.mna.stamp(s2 - 1, r3, -1, 0); ctx.mna.stamp(r3, s2 - 1, -1, 0); }
    ctx.mna.stamp(r1, r1, -1e-4, -ctx.omega * l1);
    ctx.mna.stamp(r1, r2, 0, -ctx.omega * m12);
    ctx.mna.stamp(r1, r3, 0, -ctx.omega * m12);
    ctx.mna.stamp(r2, r1, 0, -ctx.omega * m12);
    ctx.mna.stamp(r2, r2, -1e-4, -ctx.omega * l2Half);
    ctx.mna.stamp(r2, r3, 0, -ctx.omega * m23);
    ctx.mna.stamp(r3, r1, 0, -ctx.omega * m12);
    ctx.mna.stamp(r3, r2, 0, -ctx.omega * m23);
    ctx.mna.stamp(r3, r3, -1e-4, -ctx.omega * l2Half);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i1 = ctx.x[ctx.extraRows[0]];
    const i2 = ctx.x[ctx.extraRows[1]];
    const i3 = ctx.x[ctx.extraRows[2]];
    ctx.state.iPrev = i1;
    ctx.state.iPrev2 = i2;
    ctx.state.iStage = i3;
    ctx.state.vPrev = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    ctx.state.vPrev2 = nodeV(ctx.x, ctx.nodes[2]) - nodeV(ctx.x, ctx.nodes[3]);
    ctx.state.vStage = nodeV(ctx.x, ctx.nodes[3]) - nodeV(ctx.x, ctx.nodes[4]);
    ctx.state.pinCurrents[0] = i1;
    ctx.state.pinCurrents[1] = -i1;
    ctx.state.pinCurrents[2] = i2;
    ctx.state.pinCurrents[3] = i3 - i2;
    ctx.state.pinCurrents[4] = -i3;
  }
};

export const FuseModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const r = ctx.state.blown ? 1e9 : Math.max(1e-3, resolveVal(ctx.comp, 'resistance', 0.05, ctx.params));
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1 / r);
  },
  stampAC(ctx: AcStampContext) {
    const r = ctx.state.blown ? 1e9 : Math.max(1e-3, resolveVal(ctx.comp, 'resistance', 0.05, ctx.params));
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 1 / r, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const r = ctx.state.blown ? 1e9 : Math.max(1e-3, resolveVal(ctx.comp, 'resistance', 0.05, ctx.params));
    const rating = Math.max(1e-3, resolveVal(ctx.comp, 'ratingA', 0.5, ctx.params));
    const i = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) / r;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = i * i * r;
    if (!ctx.state.blown && ctx.dt > 0) {
      if (Math.abs(i) > rating * 1.35) {
        ctx.state.energyOverload += (i * i - rating * rating) * ctx.dt;
        if (ctx.state.energyOverload > rating * rating * 0.01) {
          ctx.state.blown = true;
        }
      } else {
        ctx.state.energyOverload = Math.max(0, ctx.state.energyOverload - rating * rating * ctx.dt * 0.5);
      }
    }
    ctx.state.visual.blown = ctx.state.blown;
  }
};

export const LdrModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const r = ldrResistance(ctx.comp, ctx.params);
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1 / r);
  },
  stampAC(ctx: AcStampContext) {
    const r = ldrResistance(ctx.comp, ctx.params);
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 1 / r, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const r = ldrResistance(ctx.comp, ctx.params);
    const i = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) / r;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = i * i * r;
  }
};

function ldrResistance(comp: ComponentInstance, params: Record<string, number>): number {
  const lux = Math.max(0.1, resolveVal(comp, 'lux', 300, params));
  const rBright = Math.max(10, resolveVal(comp, 'rBright', 200, params));
  const rDark = Math.max(rBright, resolveVal(comp, 'rDark', 1e6, params));
  return Math.min(rDark, Math.max(rBright, rDark * Math.pow(lux / 1, -0.75)));
}

export const NtcModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const r = ntcResistance(ctx.comp, ctx.params);
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1 / r);
  },
  stampAC(ctx: AcStampContext) {
    const r = ntcResistance(ctx.comp, ctx.params);
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 1 / r, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const r = ntcResistance(ctx.comp, ctx.params);
    const i = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) / r;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = i * i * r;
  }
};

function ntcResistance(comp: ComponentInstance, params: Record<string, number>): number {
  const tempK = resolveVal(comp, 'tempC', 25, params) + 273.15;
  const r25 = Math.max(1, resolveVal(comp, 'r25', 10000, params));
  const beta = resolveVal(comp, 'beta', 3950, params);
  return r25 * Math.exp(beta * (1 / Math.max(50, tempK) - 1 / 298.15));
}

export const CrystalModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 1, // internal node between Lm and Cm
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const freq = Math.max(1, resolveVal(ctx.comp, 'freq', 1e6, ctx.params));
    const q = Math.max(10, resolveVal(ctx.comp, 'q', 25000, ctx.params));
    const lm = Math.max(1e-6, resolveVal(ctx.comp, 'lm', 25e-3, ctx.params));
    const omega = 2 * Math.PI * freq;
    const rm = (omega * lm) / q;
    const nInt = ctx.internalNodes[0];
    ctx.mna.stampConductance(ctx.nodes[0], nInt, 1 / rm);
    const row = ctx.extraRows[0];
    ctx.mna.stamp(nInt - 1, row, 1);
    ctx.mna.stamp(row, nInt - 1, 1);
    if (ctx.nodes[1] > 0) {
      ctx.mna.stamp(ctx.nodes[1] - 1, row, -1);
      ctx.mna.stamp(row, ctx.nodes[1] - 1, -1);
    }
  },
  stampDc(ctx: StampContext) {
    const c0 = Math.max(1e-15, resolveVal(ctx.comp, 'c0', 5e-12, ctx.params));
    void c0;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1e-12);
  },
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const freq = Math.max(1, resolveVal(ctx.comp, 'freq', 1e6, ctx.params));
    const lm = Math.max(1e-6, resolveVal(ctx.comp, 'lm', 25e-3, ctx.params));
    const c0 = Math.max(1e-15, resolveVal(ctx.comp, 'c0', 5e-12, ctx.params));
    const omega = 2 * Math.PI * freq;
    const cm = 1 / (omega * omega * lm);
    const row = ctx.extraRows[0];
    const { isBe, scale } = effectiveDtScale(method, dt);

    // Parallel C0
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], c0 * scale);
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], -c0 * scale * (ctx.state.vPrev2 ?? 0) - (isBe ? 0 : ctx.state.iPrev2 ?? 0));

    // Series Lm + Cm represented in the branch equation V = Lm*dI/dt + Vcm
    const zEq = lm * scale + 1 / (cm * scale);
    ctx.mna.stamp(row, row, -zEq);
    const vCmHist = ctx.state.vStage ?? 0;
    const iHist = ctx.state.iPrev;
    const vLHist = ctx.state.vPrev;
    const rhs = isBe
      ? -lm * scale * iHist + vCmHist
      : -lm * scale * iHist - vLHist + vCmHist - (1 / (cm * scale)) * iHist;
    ctx.mna.stampRhs(row, rhs);
  },
  stampAC(ctx: AcStampContext) {
    const freq = Math.max(1, resolveVal(ctx.comp, 'freq', 1e6, ctx.params));
    const q = Math.max(10, resolveVal(ctx.comp, 'q', 25000, ctx.params));
    const lm = Math.max(1e-6, resolveVal(ctx.comp, 'lm', 25e-3, ctx.params));
    const c0 = Math.max(1e-15, resolveVal(ctx.comp, 'c0', 5e-12, ctx.params));
    const omega0 = 2 * Math.PI * freq;
    const rm = (omega0 * lm) / q;
    const cm = 1 / (omega0 * omega0 * lm);
    const xMot = ctx.omega * lm - 1 / (Math.max(1e-9, ctx.omega) * cm);
    const denom = rm * rm + xMot * xMot;
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], rm / denom, ctx.omega * c0 - xMot / denom);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const freq = Math.max(1, resolveVal(ctx.comp, 'freq', 1e6, ctx.params));
    const lm = Math.max(1e-6, resolveVal(ctx.comp, 'lm', 25e-3, ctx.params));
    const c0 = Math.max(1e-15, resolveVal(ctx.comp, 'c0', 5e-12, ctx.params));
    const omega = 2 * Math.PI * freq;
    const cm = 1 / (omega * omega * lm);
    const iMot = ctx.x[ctx.extraRows[0]];
    const vTot = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const vC0 = vTot;
    const { isBe, effDt, scale } = effectiveDtScale(ctx.method, Math.max(1e-15, ctx.dt));
    const iC0 = ctx.dt > 0 ? c0 * scale * (vC0 - (ctx.state.vPrev2 ?? 0)) - (isBe ? 0 : (ctx.state.iPrev2 ?? 0)) : 0;
    const vMot = nodeV(ctx.x, ctx.internalNodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    if (ctx.dt > 0) {
      const vCm = (ctx.state.vStage ?? 0) + (isBe ? (effDt / cm) * iMot : (effDt / (2 * cm)) * (iMot + ctx.state.iPrev));
      ctx.state.vPrev = vMot - vCm;
      ctx.state.vStage = vCm;
    }
    ctx.state.iPrev = iMot;
    ctx.state.vPrev2 = vC0;
    ctx.state.iPrev2 = iC0;
    ctx.state.pinCurrents[0] = iMot + iC0;
    ctx.state.pinCurrents[1] = -(iMot + iC0);
  }
};

/** Lossless transmission line (exact complex phase in .ac, Bergeron characteristic impedance in .tran). */
export const TLineModel: DeviceModel = {
  extraVarCount: () => 2, // I1, I2
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const [p1, n1, p2, n2] = ctx.nodes;
    const [r1, r2] = ctx.extraRows;
    if (p1 > 0) { ctx.mna.stamp(p1 - 1, r1, 1); ctx.mna.stamp(r1, p1 - 1, 1); }
    if (n1 > 0) { ctx.mna.stamp(n1 - 1, r1, -1); ctx.mna.stamp(r1, n1 - 1, -1); }
    if (p2 > 0) { ctx.mna.stamp(p2 - 1, r2, 1); ctx.mna.stamp(r2, p2 - 1, 1); }
    if (n2 > 0) { ctx.mna.stamp(n2 - 1, r2, -1); ctx.mna.stamp(r2, n2 - 1, -1); }
  },
  stampDc(ctx: StampContext) {
    // At DC, ideal lossless line ties V1 = V2 and I1 + I2 = 0
    const [r1, r2] = ctx.extraRows;
    const z0 = Math.max(1, resolveVal(ctx.comp, 'z0', 50, ctx.params));
    ctx.mna.stamp(r1, r1, -z0);
    ctx.mna.stamp(r1, r2, -z0);
    ctx.mna.stamp(r2, r1, -z0);
    ctx.mna.stamp(r2, r2, -z0);
  },
  stampTransient(ctx: StampContext, _method: IntegrationMethod, _dt: number) {
    const z0 = Math.max(1, resolveVal(ctx.comp, 'z0', 50, ctx.params));
    const [r1, r2] = ctx.extraRows;
    // Bergeron: V1 - Z0*I1 = hist1, V2 - Z0*I2 = hist2
    ctx.mna.stamp(r1, r1, -z0);
    ctx.mna.stamp(r2, r2, -z0);
    ctx.mna.stampRhs(r1, ctx.state.vPrev);
    ctx.mna.stampRhs(r2, ctx.state.vPrev2 ?? 0);
  },
  stampAC(ctx: AcStampContext) {
    const z0 = Math.max(1, resolveVal(ctx.comp, 'z0', 50, ctx.params));
    const delay = Math.max(1e-12, resolveVal(ctx.comp, 'delay', 5e-9, ctx.params));
    const theta = ctx.omega * delay;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const [p1, n1, p2, n2] = ctx.nodes;
    const [r1, r2] = ctx.extraRows;
    if (p1 > 0) { ctx.mna.stamp(p1 - 1, r1, 1, 0); ctx.mna.stamp(r1, p1 - 1, 1, 0); }
    if (n1 > 0) { ctx.mna.stamp(n1 - 1, r1, -1, 0); ctx.mna.stamp(r1, n1 - 1, -1, 0); }
    if (p2 > 0) { ctx.mna.stamp(p2 - 1, r2, 1, 0); ctx.mna.stamp(r2, p2 - 1, 1, 0); }
    if (n2 > 0) { ctx.mna.stamp(n2 - 1, r2, -1, 0); ctx.mna.stamp(r2, n2 - 1, -1, 0); }

    // ABCD equations:
    // V1 - cos(theta)*V2 - j*Z0*sin(theta)*(-I2) = 0 -> rewrite in terms of port currents entering:
    // Use Z-matrix? Better: Bergeron in phasor domain: V1 - Z0*I1 = e^{-j*theta}*(V2 + Z0*I2)
    // => V1 - Z0*I1 - (cos - j*sin)*V2 - Z0*(cos - j*sin)*I2 = 0
    const eRe = cosT;
    const eIm = -sinT;
    ctx.mna.stamp(r1, r1, -z0, 0);
    if (p2 > 0) ctx.mna.stamp(r1, p2 - 1, -eRe, -eIm);
    if (n2 > 0) ctx.mna.stamp(r1, n2 - 1, eRe, eIm);
    ctx.mna.stamp(r1, r2, -z0 * eRe, -z0 * eIm);

    ctx.mna.stamp(r2, r2, -z0, 0);
    if (p1 > 0) ctx.mna.stamp(r2, p1 - 1, -eRe, -eIm);
    if (n1 > 0) ctx.mna.stamp(r2, n1 - 1, eRe, eIm);
    ctx.mna.stamp(r2, r1, -z0 * eRe, -z0 * eIm);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const z0 = Math.max(1, resolveVal(ctx.comp, 'z0', 50, ctx.params));
    const delay = Math.max(1e-12, resolveVal(ctx.comp, 'delay', 5e-9, ctx.params));
    const v1 = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const v2 = nodeV(ctx.x, ctx.nodes[2]) - nodeV(ctx.x, ctx.nodes[3]);
    const i1 = ctx.x[ctx.extraRows[0]];
    const i2 = ctx.x[ctx.extraRows[1]];

    const bufLen = 1024;
    if (!ctx.state.tlineBuf1 || !ctx.state.tlineBuf2) {
      ctx.state.tlineBuf1 = new Float64Array(bufLen);
      ctx.state.tlineBuf2 = new Float64Array(bufLen);
      ctx.state.tlinePtr = 0;
    }
    const ptr = ctx.state.tlinePtr ?? 0;
    ctx.state.tlineBuf1[ptr] = v2 + z0 * i2;
    ctx.state.tlineBuf2[ptr] = v1 + z0 * i1;
    const stepsDelay = Math.max(1, Math.min(bufLen - 1, Math.round(delay / Math.max(ctx.dt, 1e-12))));
    const readIdx = (ptr - stepsDelay + bufLen) % bufLen;
    ctx.state.vPrev = ctx.state.tlineBuf1[readIdx];
    ctx.state.vPrev2 = ctx.state.tlineBuf2[readIdx];
    ctx.state.tlinePtr = (ptr + 1) % bufLen;

    ctx.state.pinCurrents[0] = i1;
    ctx.state.pinCurrents[1] = -i1;
    ctx.state.pinCurrents[2] = i2;
    ctx.state.pinCurrents[3] = -i2;
  }
};
