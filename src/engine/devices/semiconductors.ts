import { parseSiValue } from '../utils/si';
import {
  type AcStampContext,
  type DeviceModel,
  type HistoryUpdateContext,
  type IntegrationMethod,
  type NoiseContext,
  type NoiseSource,
  type NonlinearStampContext,
  Q_E,
  type StampContext,
  VT_DEFAULT,
  effectiveDtScale,
  fetlim,
  nodeV,
  pnjlim,
  safeExp
} from './interface';
import type { ComponentInstance } from '../model/types';

export const DIODE_PRESETS: Record<string, { is: number; n: number; rs: number; bv: number; ibv: number; cjo: number }> = {
  '1N4148': { is: 2.52e-9, n: 1.752, rs: 0.568, bv: 75, ibv: 1e-4, cjo: 4e-12 },
  '1N4007': { is: 7.02e-9, n: 1.8, rs: 0.04, bv: 1000, ibv: 1e-4, cjo: 15e-12 },
  '1N5819': { is: 3.2e-5, n: 1.08, rs: 0.05, bv: 40, ibv: 5e-4, cjo: 110e-12 },
  '1N4733A (5.1V)': { is: 1e-12, n: 1.5, rs: 2.0, bv: 5.1, ibv: 5e-3, cjo: 30e-12 },
  '1N4728A (3.3V)': { is: 1e-12, n: 1.5, rs: 2.5, bv: 3.3, ibv: 5e-3, cjo: 35e-12 },
  '1N4742A (12V)': { is: 1e-12, n: 1.5, rs: 3.0, bv: 12.0, ibv: 5e-3, cjo: 25e-12 }
};

export const BJT_PRESETS: Record<string, { bf: number; br: number; is: number; vaf: number; cje: number; cjc: number }> = {
  '2N2222': { bf: 200, br: 3, is: 1.434e-14, vaf: 74, cje: 22e-12, cjc: 8e-12 },
  '2N3904': { bf: 300, br: 4, is: 6.734e-15, vaf: 74, cje: 4.5e-12, cjc: 3.6e-12 },
  'BC547': { bf: 290, br: 5, is: 1.8e-14, vaf: 80, cje: 10e-12, cjc: 4.5e-12 },
  '2N2907': { bf: 180, br: 3, is: 6.5e-15, vaf: 60, cje: 20e-12, cjc: 8e-12 },
  '2N3906': { bf: 220, br: 4, is: 1.4e-14, vaf: 30, cje: 8e-12, cjc: 4.5e-12 },
  'BC557': { bf: 220, br: 4, is: 1.5e-14, vaf: 50, cje: 10e-12, cjc: 5e-12 }
};

export const MOS_PRESETS: Record<string, { vth: number; kp: number; lambda: number; cgs: number; cgd: number }> = {
  '2N7000': { vth: 2.1, kp: 0.35, lambda: 0.02, cgs: 50e-12, cgd: 15e-12 },
  'IRF540N': { vth: 3.2, kp: 18.0, lambda: 0.015, cgs: 1700e-12, cgd: 250e-12 },
  'BS250': { vth: -2.2, kp: 0.25, lambda: 0.02, cgs: 50e-12, cgd: 15e-12 },
  'IRF9540': { vth: -3.4, kp: 10.0, lambda: 0.015, cgs: 1400e-12, cgd: 200e-12 }
};

function getNum(comp: ComponentInstance, key: string, fallback: number, params: Record<string, number>): number {
  const v = parseSiValue(comp.params[key], params);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

function getDiodeParams(comp: ComponentInstance, params: Record<string, number>) {
  const preset = DIODE_PRESETS[comp.modelPreset ?? ''] ?? (comp.type === 'zener' ? DIODE_PRESETS['1N4733A (5.1V)'] : DIODE_PRESETS['1N4148']);
  return {
    is: getNum(comp, 'is', preset.is, params),
    n: Math.max(0.5, getNum(comp, 'n', preset.n, params)),
    rs: Math.max(0, getNum(comp, 'rs', preset.rs, params)),
    bv: Math.max(0.5, getNum(comp, 'bv', preset.bv, params)),
    ibv: Math.max(1e-9, getNum(comp, 'ibv', preset.ibv, params)),
    cjo: Math.max(0, getNum(comp, 'cjo', preset.cjo, params))
  };
}

function evalDiodeIV(vJ: number, p: ReturnType<typeof getDiodeParams>, gmin: number): { id: number; gd: number } {
  const nVt = p.n * VT_DEFAULT;
  const { val: ef, deriv: df } = safeExp(vJ / nVt);
  let id = p.is * (ef - 1) + gmin * vJ;
  let gd = (p.is / nVt) * df + gmin;

  if (vJ < -p.bv + 5 * nVt) {
    const nbvVt = nVt;
    const { val: eb, deriv: db } = safeExp((-vJ - p.bv) / nbvVt);
    id -= p.ibv * eb;
    gd += (p.ibv / nbvVt) * db;
  }
  return { id, gd };
}

export const DiodeModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: (comp) => Number(comp.params.cjo ?? 4e-12) > 0,
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const dp = getDiodeParams(ctx.comp, ctx.params);
    if (dp.cjo <= 0 || dt <= 0) return;
    const { isBe, scale } = effectiveDtScale(method, dt);
    const geq = dp.cjo * scale;
    const ieq = isBe ? -geq * ctx.state.vPrev : -geq * ctx.state.vPrev - ctx.state.iPrev;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], geq);
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], ieq);
  },
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const dp = getDiodeParams(ctx.comp, ctx.params);
    const nVt = dp.n * VT_DEFAULT;
    const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * dp.is));
    const prevV = ctx.state.vJunc1;
    const vRaw = nodeV(ctx.xPrev, ctx.nodes[0]) - nodeV(ctx.xPrev, ctx.nodes[1]);

    const { id: i0, gd: g0 } = evalDiodeIV(prevV, dp, ctx.gmin);
    const vTarget = dp.rs > 0 ? prevV - (prevV + i0 * dp.rs - vRaw) / (1 + g0 * dp.rs) : vRaw;

    let vLim = vTarget;
    let limited = false;
    if (vTarget >= -dp.bv * 0.5) {
      const r = pnjlim(vTarget, prevV, nVt, vCrit);
      vLim = r.v;
      limited = r.limited;
    } else {
      // Limit reverse breakdown step toward -bv
      const revTarget = -(vTarget + dp.bv);
      const revPrev = -(prevV + dp.bv);
      const r = pnjlim(revTarget, revPrev, nVt, vCrit);
      vLim = -r.v - dp.bv;
      limited = r.limited;
    }

    const { id: iJunc, gd: gJunc } = evalDiodeIV(vLim, dp, ctx.gmin);
    const gEff = dp.rs > 0 ? gJunc / (1 + dp.rs * gJunc) : gJunc;
    const vTotLim = vLim + iJunc * dp.rs;
    const iEq = iJunc - gEff * vTotLim;

    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], gEff);
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], iEq);

    ctx.state.vJunc1 = vLim;
    ctx.state.vJunc2 = gEff;
    ctx.state.vStage = iEq;

    const tol = ctx.reltol * Math.max(Math.abs(vLim), Math.abs(prevV)) + 1e-4;
    return !limited && Math.abs(vLim - prevV) <= tol;
  },
  stampAC(ctx: AcStampContext) {
    const dp = getDiodeParams(ctx.comp, ctx.params);
    const { gd } = evalDiodeIV(ctx.state.vJunc1, dp, 1e-12);
    const gEff = dp.rs > 0 ? gd / (1 + dp.rs * gd) : gd;
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], gEff, ctx.omega * dp.cjo);
  },
  noiseGenerators(ctx: NoiseContext): NoiseSource[] {
    const iD = Math.abs(ctx.state.pinCurrents[0]);
    return [{
      nPlus: ctx.nodes[0],
      nMinus: ctx.nodes[1],
      psdA2PerHz: 2 * Q_E * iD,
      label: `${ctx.comp.refDes} (shot)`
    }];
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const dp = getDiodeParams(ctx.comp, ctx.params);
    const vTot = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const iCond = ctx.state.vJunc2 * vTot + (ctx.state.vStage ?? 0);
    let iCap = 0;
    if (ctx.dt > 0 && dp.cjo > 0) {
      const { isBe, scale } = effectiveDtScale(ctx.method, ctx.dt);
      iCap = isBe
        ? dp.cjo * scale * (vTot - ctx.state.vPrev)
        : dp.cjo * scale * (vTot - ctx.state.vPrev) - ctx.state.iPrev;
      ctx.state.vPrev = vTot;
      ctx.state.iPrev = iCap;
    }
    const iTot = iCond + iCap;
    ctx.state.pinCurrents[0] = iTot;
    ctx.state.pinCurrents[1] = -iTot;
    ctx.state.powerW = Math.max(0, vTot * iCond);
  },
  toSpiceLine(comp, nodeNames) {
    return `${comp.refDes} ${nodeNames[0]} ${nodeNames[1]} ${comp.modelPreset ?? '1N4148'}`;
  }
};

function getBjtParams(comp: ComponentInstance, params: Record<string, number>) {
  const isDarl = comp.type === 'darlingtonNpn' || comp.type === 'darlingtonPnp';
  const isPnp = comp.type === 'pnp' || comp.type === 'darlingtonPnp';
  const preset = BJT_PRESETS[comp.modelPreset ?? ''] ?? (isPnp ? BJT_PRESETS['2N2907'] : BJT_PRESETS['2N2222']);
  return {
    bf: Math.max(1, getNum(comp, 'bf', isDarl ? 10000 : preset.bf, params)),
    br: Math.max(0.1, getNum(comp, 'br', preset.br, params)),
    is: Math.max(1e-18, getNum(comp, 'is', preset.is, params)),
    vaf: Math.max(5, getNum(comp, 'vaf', preset.vaf, params)),
    cje: Math.max(0, getNum(comp, 'cje', preset.cje, params)),
    cjc: Math.max(0, getNum(comp, 'cjc', preset.cjc, params)),
    nf: isDarl ? 2.0 : 1.0
  };
}

function evalBjt(
  vbe: number,
  vbc: number,
  p: ReturnType<typeof getBjtParams>,
  gmin: number
) {
  const vtF = p.nf * VT_DEFAULT;
  const vtR = VT_DEFAULT;
  const { val: ef, deriv: df } = safeExp(vbe / vtF);
  const { val: er, deriv: dr } = safeExp(vbc / vtR);
  const iF = p.is * (ef - 1);
  const gF = (p.is / vtF) * df;
  const iR = p.is * (er - 1);
  const gR = (p.is / vtR) * dr;

  const vce = vbe - vbc;
  const early = Math.max(0.2, 1 + vce / p.vaf);
  const dEarlyDvbe = vce / p.vaf > -0.8 ? 1 / p.vaf : 0;
  const dEarlyDvbc = -dEarlyDvbe;

  const ic = (iF - iR) * early - iR / p.br + gmin * vce;
  const ib = iF / p.bf + iR / p.br + gmin * (vbe + vbc);

  // Partial derivatives w.r.t. (vbe, vbc)
  const dIc_dVbe = gF * early + (iF - iR) * dEarlyDvbe + gmin;
  const dIc_dVbc = -gR * early + (iF - iR) * dEarlyDvbc - gR / p.br - gmin;
  const dIb_dVbe = gF / p.bf + gmin;
  const dIb_dVbc = gR / p.br + gmin;

  return { ic, ib, dIc_dVbe, dIc_dVbc, dIb_dVbe, dIb_dVbc };
}

/** Ebers-Moll BJT (NPN pins: [B, C, E]; PNP pins: [B, E, C] — mapped by pin id!). */
export const BjtModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => true,
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const bp = getBjtParams(ctx.comp, ctx.params);
    if (dt <= 0) return;
    const isPnp = ctx.comp.type === 'pnp' || ctx.comp.type === 'darlingtonPnp';
    const nB = ctx.nodes[0];
    const nC = isPnp ? ctx.nodes[2] : ctx.nodes[1];
    const nE = isPnp ? ctx.nodes[1] : ctx.nodes[2];
    const { isBe, scale } = effectiveDtScale(method, dt);

    if (bp.cje > 0) {
      const g = bp.cje * scale;
      ctx.mna.stampConductance(nB, nE, g);
      ctx.mna.stampCurrentSource(nB, nE, -g * ctx.state.vPrev - (isBe ? 0 : ctx.state.iPrev));
    }
    if (bp.cjc > 0) {
      const g = bp.cjc * scale;
      ctx.mna.stampConductance(nB, nC, g);
      ctx.mna.stampCurrentSource(nB, nC, -g * (ctx.state.vPrev2 ?? 0) - (isBe ? 0 : ctx.state.iPrev2 ?? 0));
    }
  },
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const isPnp = ctx.comp.type === 'pnp' || ctx.comp.type === 'darlingtonPnp';
    const pol = isPnp ? -1 : 1;
    const nB = ctx.nodes[0];
    const nC = isPnp ? ctx.nodes[2] : ctx.nodes[1];
    const nE = isPnp ? ctx.nodes[1] : ctx.nodes[2];
    const bp = getBjtParams(ctx.comp, ctx.params);
    const vtF = bp.nf * VT_DEFAULT;
    const vCrit = vtF * Math.log(vtF / (Math.SQRT2 * bp.is));

    const vbeRaw = pol * (nodeV(ctx.xPrev, nB) - nodeV(ctx.xPrev, nE));
    const vbcRaw = pol * (nodeV(ctx.xPrev, nB) - nodeV(ctx.xPrev, nC));
    const rBe = pnjlim(vbeRaw, ctx.state.vJunc1, vtF, vCrit);
    const rBc = pnjlim(vbcRaw, ctx.state.vJunc2, VT_DEFAULT, vCrit);
    const vbe = rBe.v;
    const vbc = rBc.v;

    const e = evalBjt(vbe, vbc, bp, ctx.gmin);
    const ie = -(e.ic + e.ib);

    // Linearized stamp: I = I_0 + dI/dVbe * (Vbe - vbe) + dI/dVbc * (Vbc - vbc)
    // Stamp Jacobian into (B, C, E)
    const stampJ = (rowNode: number, cBe: number, cBc: number) => {
      if (rowNode <= 0) return;
      const r = rowNode - 1;
      if (nB > 0) ctx.mna.stamp(r, nB - 1, cBe + cBc);
      if (nE > 0) ctx.mna.stamp(r, nE - 1, -cBe);
      if (nC > 0) ctx.mna.stamp(r, nC - 1, -cBc);
    };

    const dIe_dVbe = -(e.dIc_dVbe + e.dIb_dVbe);
    const dIe_dVbc = -(e.dIc_dVbc + e.dIb_dVbc);

    stampJ(nB, e.dIb_dVbe, e.dIb_dVbc);
    stampJ(nC, e.dIc_dVbe, e.dIc_dVbc);
    stampJ(nE, dIe_dVbe, dIe_dVbc);

    // Norton RHS equivalents (subtract Jacobian * operating point, scaled by pol)
    const ibEq = pol * (e.ib - e.dIb_dVbe * vbe - e.dIb_dVbc * vbc);
    const icEq = pol * (e.ic - e.dIc_dVbe * vbe - e.dIc_dVbc * vbc);
    const ieEq = pol * (ie - dIe_dVbe * vbe - dIe_dVbc * vbc);

    if (nB > 0) ctx.mna.stampRhs(nB - 1, -ibEq);
    if (nC > 0) ctx.mna.stampRhs(nC - 1, -icEq);
    if (nE > 0) ctx.mna.stampRhs(nE - 1, -ieEq);

    ctx.state.vJunc1 = vbe;
    ctx.state.vJunc2 = vbc;
    ctx.state.region =
      vbe < 0.4 && vbc < 0.4 ? 'CUTOFF' : vbe >= 0.4 && vbc >= 0.4 ? 'SAT' : vbe >= 0.4 ? 'ACTIVE' : 'REVERSE';
    ctx.state.visual.operatingRegion = ctx.state.region;

    const tolBe = ctx.reltol * Math.max(Math.abs(vbeRaw), Math.abs(vbe)) + 1e-4;
    const tolBc = ctx.reltol * Math.max(Math.abs(vbcRaw), Math.abs(vbc)) + 1e-4;
    return !rBe.limited && !rBc.limited && Math.abs(vbeRaw - vbe) <= tolBe && Math.abs(vbcRaw - vbc) <= tolBc;
  },
  stampAC(ctx: AcStampContext) {
    const isPnp = ctx.comp.type === 'pnp' || ctx.comp.type === 'darlingtonPnp';
    const nB = ctx.nodes[0];
    const nC = isPnp ? ctx.nodes[2] : ctx.nodes[1];
    const nE = isPnp ? ctx.nodes[1] : ctx.nodes[2];
    const bp = getBjtParams(ctx.comp, ctx.params);
    const e = evalBjt(ctx.state.vJunc1, ctx.state.vJunc2, bp, 1e-12);

    const stampSmall = (rowNode: number, cBe: number, cBc: number) => {
      if (rowNode <= 0) return;
      const r = rowNode - 1;
      if (nB > 0) ctx.mna.stamp(r, nB - 1, cBe + cBc, 0);
      if (nE > 0) ctx.mna.stamp(r, nE - 1, -cBe, 0);
      if (nC > 0) ctx.mna.stamp(r, nC - 1, -cBc, 0);
    };
    stampSmall(nB, e.dIb_dVbe, e.dIb_dVbc);
    stampSmall(nC, e.dIc_dVbe, e.dIc_dVbc);
    stampSmall(nE, -(e.dIc_dVbe + e.dIb_dVbe), -(e.dIc_dVbc + e.dIb_dVbc));

    if (bp.cje > 0) ctx.mna.stampAdmittance(nB, nE, 0, ctx.omega * bp.cje);
    if (bp.cjc > 0) ctx.mna.stampAdmittance(nB, nC, 0, ctx.omega * bp.cjc);
  },
  noiseGenerators(ctx: NoiseContext): NoiseSource[] {
    const isPnp = ctx.comp.type === 'pnp' || ctx.comp.type === 'darlingtonPnp';
    const nB = ctx.nodes[0];
    const nC = isPnp ? ctx.nodes[2] : ctx.nodes[1];
    const nE = isPnp ? ctx.nodes[1] : ctx.nodes[2];
    const bp = getBjtParams(ctx.comp, ctx.params);
    const e = evalBjt(ctx.state.vJunc1, ctx.state.vJunc2, bp, 1e-12);
    return [
      { nPlus: nB, nMinus: nE, psdA2PerHz: 2 * Q_E * Math.abs(e.ib), label: `${ctx.comp.refDes} (Ib shot)` },
      { nPlus: nC, nMinus: nE, psdA2PerHz: 2 * Q_E * Math.abs(e.ic), label: `${ctx.comp.refDes} (Ic shot)` }
    ];
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const isPnp = ctx.comp.type === 'pnp' || ctx.comp.type === 'darlingtonPnp';
    const pol = isPnp ? -1 : 1;
    const nB = ctx.nodes[0];
    const nC = isPnp ? ctx.nodes[2] : ctx.nodes[1];
    const nE = isPnp ? ctx.nodes[1] : ctx.nodes[2];
    const bp = getBjtParams(ctx.comp, ctx.params);
    const vbe = pol * (nodeV(ctx.x, nB) - nodeV(ctx.x, nE));
    const vbc = pol * (nodeV(ctx.x, nB) - nodeV(ctx.x, nC));
    const e = evalBjt(ctx.state.vJunc1, ctx.state.vJunc2, bp, 1e-12);

    const ib = pol * e.ib;
    const ic = pol * e.ic;
    const ie = -(ib + ic);
    ctx.state.pinCurrents[0] = ib;
    if (isPnp) {
      ctx.state.pinCurrents[1] = ie;
      ctx.state.pinCurrents[2] = ic;
    } else {
      ctx.state.pinCurrents[1] = ic;
      ctx.state.pinCurrents[2] = ie;
    }
    ctx.state.powerW = Math.abs(vbe * e.ib + (vbe - vbc) * e.ic);

    if (ctx.dt > 0) {
      const { isBe, scale } = effectiveDtScale(ctx.method, ctx.dt);
      const vBE_raw = nodeV(ctx.x, nB) - nodeV(ctx.x, nE);
      const vBC_raw = nodeV(ctx.x, nB) - nodeV(ctx.x, nC);
      if (bp.cje > 0) {
        ctx.state.iPrev = isBe ? bp.cje * scale * (vBE_raw - ctx.state.vPrev) : bp.cje * scale * (vBE_raw - ctx.state.vPrev) - ctx.state.iPrev;
        ctx.state.vPrev = vBE_raw;
      }
      if (bp.cjc > 0) {
        ctx.state.iPrev2 = isBe ? bp.cjc * scale * (vBC_raw - (ctx.state.vPrev2 ?? 0)) : bp.cjc * scale * (vBC_raw - (ctx.state.vPrev2 ?? 0)) - (ctx.state.iPrev2 ?? 0);
        ctx.state.vPrev2 = vBC_raw;
      }
    }
  }
};

function getMosParams(comp: ComponentInstance, params: Record<string, number>) {
  const isPmos = comp.type === 'pmos';
  const preset = MOS_PRESETS[comp.modelPreset ?? ''] ?? (isPmos ? MOS_PRESETS['BS250'] : MOS_PRESETS['2N7000']);
  return {
    vth: Math.abs(getNum(comp, 'vth', preset.vth, params)),
    kp: Math.max(1e-5, getNum(comp, 'kp', preset.kp, params)),
    lambda: Math.max(0, getNum(comp, 'lambda', preset.lambda, params)),
    cgs: Math.max(0, getNum(comp, 'cgs', preset.cgs, params)),
    cgd: Math.max(0, getNum(comp, 'cgd', preset.cgd, params))
  };
}

function evalMos(vgs: number, vds: number, mp: ReturnType<typeof getMosParams>, gmin: number) {
  const vov = vgs - mp.vth;
  if (vov <= 0) {
    return { id: gmin * vds, gm: 0, gds: gmin, region: 'CUTOFF' };
  }
  if (vds < vov) {
    // Triode
    const id = mp.kp * (vov * vds - 0.5 * vds * vds) * (1 + mp.lambda * vds) + gmin * vds;
    const gm = mp.kp * vds * (1 + mp.lambda * vds);
    const gds = Math.max(gmin, mp.kp * (vov - vds) * (1 + mp.lambda * vds) + mp.kp * (vov * vds - 0.5 * vds * vds) * mp.lambda);
    return { id, gm, gds, region: 'TRIODE' };
  }
  // Saturation
  const idBase = 0.5 * mp.kp * vov * vov;
  const id = idBase * (1 + mp.lambda * vds) + gmin * vds;
  const gm = mp.kp * vov * (1 + mp.lambda * vds);
  const gds = Math.max(gmin, idBase * mp.lambda);
  return { id, gm, gds, region: 'SAT' };
}

/** Symmetric Level-1 Shichman-Hodges MOSFET (NMOS: [G, D, S]; PMOS: [G, S, D]). */
export const MosfetModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => true,
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    if (dt <= 0) return;
    const mp = getMosParams(ctx.comp, ctx.params);
    const isPmos = ctx.comp.type === 'pmos';
    const nG = ctx.nodes[0];
    const nD = isPmos ? ctx.nodes[2] : ctx.nodes[1];
    const nS = isPmos ? ctx.nodes[1] : ctx.nodes[2];
    const { isBe, scale } = effectiveDtScale(method, dt);
    if (mp.cgs > 0) {
      const g = mp.cgs * scale;
      ctx.mna.stampConductance(nG, nS, g);
      ctx.mna.stampCurrentSource(nG, nS, -g * ctx.state.vPrev - (isBe ? 0 : ctx.state.iPrev));
    }
    if (mp.cgd > 0) {
      const g = mp.cgd * scale;
      ctx.mna.stampConductance(nG, nD, g);
      ctx.mna.stampCurrentSource(nG, nD, -g * (ctx.state.vPrev2 ?? 0) - (isBe ? 0 : ctx.state.iPrev2 ?? 0));
    }
  },
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const isPmos = ctx.comp.type === 'pmos';
    const pol = isPmos ? -1 : 1;
    const nG = ctx.nodes[0];
    const nD = isPmos ? ctx.nodes[2] : ctx.nodes[1];
    const nS = isPmos ? ctx.nodes[1] : ctx.nodes[2];
    const mp = getMosParams(ctx.comp, ctx.params);

    const vdsRaw = pol * (nodeV(ctx.xPrev, nD) - nodeV(ctx.xPrev, nS));
    const rev = vdsRaw < 0;
    const effD = rev ? nS : nD;
    const effS = rev ? nD : nS;

    const vgsRaw = pol * (nodeV(ctx.xPrev, nG) - nodeV(ctx.xPrev, effS));
    const vdsEffRaw = Math.abs(vdsRaw);
    const { v: vgs, limited } = fetlim(vgsRaw, ctx.state.vJunc1, mp.vth);

    const m = evalMos(vgs, vdsEffRaw, mp, ctx.gmin + 1e-11);
    const iEq = pol * (m.id - m.gm * vgs - m.gds * vdsEffRaw);

    ctx.mna.stampConductance(effD, effS, m.gds);
    if (effD > 0) {
      if (nG > 0) ctx.mna.stamp(effD - 1, nG - 1, m.gm);
      if (effS > 0) ctx.mna.stamp(effD - 1, effS - 1, -m.gm);
    }
    if (effS > 0) {
      if (nG > 0) ctx.mna.stamp(effS - 1, nG - 1, -m.gm);
      ctx.mna.stamp(effS - 1, effS - 1, m.gm);
    }
    ctx.mna.stampCurrentSource(effD, effS, iEq);

    ctx.state.vJunc1 = vgs;
    ctx.state.vJunc2 = vdsEffRaw;
    ctx.state.latch = rev ? 1 : 0;
    ctx.state.region = m.region;
    ctx.state.visual.operatingRegion = m.region;

    return !limited && Math.abs(vgsRaw - vgs) <= ctx.reltol * Math.max(Math.abs(vgs), 1) + 1e-3;
  },
  stampAC(ctx: AcStampContext) {
    const isPmos = ctx.comp.type === 'pmos';
    const nG = ctx.nodes[0];
    const nD = isPmos ? ctx.nodes[2] : ctx.nodes[1];
    const nS = isPmos ? ctx.nodes[1] : ctx.nodes[2];
    const mp = getMosParams(ctx.comp, ctx.params);
    const rev = ctx.state.latch === 1;
    const effD = rev ? nS : nD;
    const effS = rev ? nD : nS;
    const m = evalMos(ctx.state.vJunc1, ctx.state.vJunc2, mp, 1e-11);

    ctx.mna.stampAdmittance(effD, effS, m.gds, 0);
    if (effD > 0 && nG > 0) ctx.mna.stamp(effD - 1, nG - 1, m.gm, 0);
    if (effD > 0 && effS > 0) ctx.mna.stamp(effD - 1, effS - 1, -m.gm, 0);
    if (effS > 0 && nG > 0) ctx.mna.stamp(effS - 1, nG - 1, -m.gm, 0);
    if (effS > 0) ctx.mna.stamp(effS - 1, effS - 1, m.gm, 0);

    if (mp.cgs > 0) ctx.mna.stampAdmittance(nG, nS, 0, ctx.omega * mp.cgs);
    if (mp.cgd > 0) ctx.mna.stampAdmittance(nG, nD, 0, ctx.omega * mp.cgd);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const isPmos = ctx.comp.type === 'pmos';
    const pol = isPmos ? -1 : 1;
    const nG = ctx.nodes[0];
    const nD = isPmos ? ctx.nodes[2] : ctx.nodes[1];
    const nS = isPmos ? ctx.nodes[1] : ctx.nodes[2];
    const mp = getMosParams(ctx.comp, ctx.params);
    const rev = ctx.state.latch === 1;
    const dir = rev ? -1 : 1;
    const m = evalMos(ctx.state.vJunc1, ctx.state.vJunc2, mp, 1e-11);
    const id = pol * dir * m.id;
    ctx.state.pinCurrents[0] = 0;
    if (isPmos) {
      ctx.state.pinCurrents[1] = -id;
      ctx.state.pinCurrents[2] = id;
    } else {
      ctx.state.pinCurrents[1] = id;
      ctx.state.pinCurrents[2] = -id;
    }
    ctx.state.powerW = Math.abs(ctx.state.vJunc2 * m.id);
    if (ctx.dt > 0) {
      const { isBe, scale } = effectiveDtScale(ctx.method, ctx.dt);
      const vgs = nodeV(ctx.x, nG) - nodeV(ctx.x, nS);
      const vgd = nodeV(ctx.x, nG) - nodeV(ctx.x, nD);
      if (mp.cgs > 0) {
        ctx.state.iPrev = isBe ? mp.cgs * scale * (vgs - ctx.state.vPrev) : mp.cgs * scale * (vgs - ctx.state.vPrev) - ctx.state.iPrev;
        ctx.state.vPrev = vgs;
      }
      if (mp.cgd > 0) {
        ctx.state.iPrev2 = isBe ? mp.cgd * scale * (vgd - (ctx.state.vPrev2 ?? 0)) : mp.cgd * scale * (vgd - (ctx.state.vPrev2 ?? 0)) - (ctx.state.iPrev2 ?? 0);
        ctx.state.vPrev2 = vgd;
      }
    }
  }
};

export const JfetModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const isP = ctx.comp.type === 'pjfet';
    const pol = isP ? -1 : 1;
    const vto = getNum(ctx.comp, 'vto', -1.8, ctx.params); // pinch-off (negative in SPICE N/P-JFET convention)
    const beta = Math.max(1e-6, getNum(ctx.comp, 'beta', 1.3e-3, ctx.params));
    const nG = ctx.nodes[0];
    const nD = isP ? ctx.nodes[2] : ctx.nodes[1];
    const nS = isP ? ctx.nodes[1] : ctx.nodes[2];
    const vdsSigned = pol * (nodeV(ctx.xPrev, nD) - nodeV(ctx.xPrev, nS));
    const rev = vdsSigned < 0;
    const effD = rev ? nS : nD;
    const effS = rev ? nD : nS;
    const vgsRaw = pol * (nodeV(ctx.xPrev, nG) - nodeV(ctx.xPrev, effS));
    const vds = Math.abs(vdsSigned);
    const { v: vgs, limited } = fetlim(vgsRaw, ctx.state.vJunc1, vto);

    const vov = vgs - vto;
    let id = ctx.gmin * vds;
    let gm = 0;
    let gds = ctx.gmin + 1e-11;
    let region = 'CUTOFF';
    if (vov > 0) {
      if (vds < vov) {
        id += beta * (2 * vov * vds - vds * vds);
        gm = 2 * beta * vds;
        gds = Math.max(gds, 2 * beta * (vov - vds));
        region = 'TRIODE';
      } else {
        id += beta * vov * vov;
        gm = 2 * beta * vov;
        region = 'SAT';
      }
    }
    const iEq = pol * (id - gm * vgs - gds * vds);
    ctx.mna.stampConductance(effD, effS, gds);
    if (effD > 0) {
      if (nG > 0) ctx.mna.stamp(effD - 1, nG - 1, gm);
      if (effS > 0) ctx.mna.stamp(effD - 1, effS - 1, -gm);
    }
    if (effS > 0) {
      if (nG > 0) ctx.mna.stamp(effS - 1, nG - 1, -gm);
      ctx.mna.stamp(effS - 1, effS - 1, gm);
    }
    ctx.mna.stampCurrentSource(effD, effS, iEq);
    ctx.state.vJunc1 = vgs;
    ctx.state.vJunc2 = vds;
    ctx.state.latch = rev ? 1 : 0;
    ctx.state.region = region;
    ctx.state.visual.operatingRegion = region;
    return !limited && Math.abs(vgsRaw - vgs) <= 1e-3;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const isP = ctx.comp.type === 'pjfet';
    const pol = isP ? -1 : 1;
    const dir = ctx.state.latch === 1 ? -1 : 1;
    const vto = getNum(ctx.comp, 'vto', -1.8, ctx.params);
    const beta = Math.max(1e-6, getNum(ctx.comp, 'beta', 1.3e-3, ctx.params));
    const vov = ctx.state.vJunc1 - vto;
    const vds = ctx.state.vJunc2;
    const idMag = vov <= 0 ? 0 : vds < vov ? beta * (2 * vov * vds - vds * vds) : beta * vov * vov;
    const id = pol * dir * idMag;
    ctx.state.pinCurrents[0] = 0;
    if (isP) {
      ctx.state.pinCurrents[1] = -id;
      ctx.state.pinCurrents[2] = id;
    } else {
      ctx.state.pinCurrents[1] = id;
      ctx.state.pinCurrents[2] = -id;
    }
  }
};
