import { parseSiValue } from '../utils/si';
import {
  type AcStampContext,
  type DeviceModel,
  type HistoryUpdateContext,
  type IntegrationMethod,
  type NonlinearStampContext,
  type StampContext,
  VT_DEFAULT,
  nodeV,
  pnjlim,
  safeExp
} from './interface';
import type { ComponentInstance } from '../model/types';

function getNum(comp: ComponentInstance, key: string, fallback: number, params: Record<string, number>): number {
  const v = parseSiValue(comp.params[key], params);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

/**
 * Silicon Controlled Rectifier (SCR) — Pins: [a (0), k (1), g (2)].
 * Gate-to-cathode junction conducts across rGk (~100 Ω); triggers anode-cathode ON
 * when Vak > 0.65V & Ig > iTrigger or Vak > vbo; holds while Iak >= iHold.
 */
export const ScrModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const [nA, nK, nG] = ctx.nodes;
    const rOn = Math.max(0.05, getNum(ctx.comp, 'rOn', 0.2, ctx.params));
    const vF = getNum(ctx.comp, 'vOn', 0.9, ctx.params);
    const iTrig = Math.max(1e-5, getNum(ctx.comp, 'iTrigger', 1e-3, ctx.params));
    const vbo = Math.max(10, getNum(ctx.comp, 'vbo', 400, ctx.params));
    const rGk = Math.max(10, getNum(ctx.comp, 'rGk', 100, ctx.params));

    const vak = nodeV(ctx.xPrev, nA) - nodeV(ctx.xPrev, nK);
    const vgk = nodeV(ctx.xPrev, nG) - nodeV(ctx.xPrev, nK);

    // Gate-cathode diode + resistance (unidirectional gate conduction for Vgk > 0.6V)
    const gGate = vgk > 0.6 ? 1 / rGk : 1e-6;
    const iGateEq = vgk > 0.6 ? -0.6 * gGate : 0;
    ctx.mna.stampConductance(nG, nK, gGate);
    ctx.mna.stampCurrentSource(nG, nK, iGateEq);

    const ig = vgk > 0.6 ? (vgk - 0.6) / rGk : 0;
    const triggered = ctx.state.latch === 1 || (vak > 0.65 && (ig > iTrig || vak > vbo));
    if (triggered && ctx.state.latch === 0 && !ctx.isDc) {
      ctx.state.latch = 1;
    }

    const condOn = triggered && vak > vF * 0.5;
    if (condOn) {
      const gOn = 1 / rOn;
      ctx.mna.stampConductance(nA, nK, gOn);
      ctx.mna.stampCurrentSource(nA, nK, -gOn * vF);
      ctx.state.region = 'ON (LATCHED)';
    } else {
      ctx.mna.stampConductance(nA, nK, 1e-7);
      ctx.state.region = 'BLOCKING';
    }
    ctx.state.visual.operatingRegion = ctx.state.region;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const [nA, nK, nG] = ctx.nodes;
    const rOn = Math.max(0.05, getNum(ctx.comp, 'rOn', 0.2, ctx.params));
    const vF = getNum(ctx.comp, 'vOn', 0.9, ctx.params);
    const iHold = Math.max(1e-5, getNum(ctx.comp, 'iHold', 5e-3, ctx.params));
    const iTrig = Math.max(1e-5, getNum(ctx.comp, 'iTrigger', 1e-3, ctx.params));
    const vbo = Math.max(10, getNum(ctx.comp, 'vbo', 400, ctx.params));
    const rGk = Math.max(10, getNum(ctx.comp, 'rGk', 100, ctx.params));

    const vak = nodeV(ctx.x, nA) - nodeV(ctx.x, nK);
    const vgk = nodeV(ctx.x, nG) - nodeV(ctx.x, nK);
    const ig = vgk > 0.6 ? (vgk - 0.6) / rGk : vgk * 1e-6;
    const iak = ctx.state.latch === 1 ? Math.max(0, (vak - vF) / rOn) : vak * 1e-7;

    if (ctx.state.latch === 1) {
      if (iak < iHold && ig <= iTrig) ctx.state.latch = 0;
    } else if (vak > 0.65 && (ig > iTrig || vak > vbo)) {
      ctx.state.latch = 1;
    }
    ctx.state.pinCurrents[0] = iak;
    ctx.state.pinCurrents[1] = -(iak + ig);
    ctx.state.pinCurrents[2] = ig;
    ctx.state.powerW = Math.max(0, vak * iak + vgk * ig);
  }
};

/** Bidirectional Breakover DIAC — Pins: [a (0), b (1)]. */
export const DiacModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const [nA, nB] = ctx.nodes;
    const vbo = Math.max(5, getNum(ctx.comp, 'vbo', 32, ctx.params));
    const vHold = Math.min(vbo - 1, getNum(ctx.comp, 'vHold', 15, ctx.params));
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 5, ctx.params));
    const v = nodeV(ctx.xPrev, nA) - nodeV(ctx.xPrev, nB);
    const absV = Math.abs(v);
    const on = ctx.state.latch !== 0 || absV >= vbo;
    if (on) {
      if (!ctx.isDc && ctx.state.latch === 0) ctx.state.latch = v >= 0 ? 1 : -1;
      const gOn = 1 / rOn;
      const pol = ctx.state.latch !== 0 ? ctx.state.latch : v >= 0 ? 1 : -1;
      ctx.mna.stampConductance(nA, nB, gOn);
      ctx.mna.stampCurrentSource(nA, nB, -gOn * pol * vHold);
      ctx.state.region = 'CONDUCTING';
    } else {
      ctx.mna.stampConductance(nA, nB, 1e-8);
      ctx.state.region = 'OFF';
    }
    ctx.state.visual.operatingRegion = ctx.state.region;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const [nA, nB] = ctx.nodes;
    const vbo = Math.max(5, getNum(ctx.comp, 'vbo', 32, ctx.params));
    const vHold = Math.min(vbo - 1, getNum(ctx.comp, 'vHold', 15, ctx.params));
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 5, ctx.params));
    const iHold = Math.max(1e-4, getNum(ctx.comp, 'iHold', 5e-3, ctx.params));
    const v = nodeV(ctx.x, nA) - nodeV(ctx.x, nB);
    let i = v * 1e-8;
    if (ctx.state.latch !== 0) {
      const pol = ctx.state.latch;
      i = (v - pol * vHold) / rOn;
      if (i * pol < iHold) ctx.state.latch = 0;
    } else if (Math.abs(v) >= vbo) {
      ctx.state.latch = v >= 0 ? 1 : -1;
    }
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = Math.abs(v * i);
  }
};

/** Bidirectional TRIAC — Pins: [mt2 (0), mt1 (1), g (2)]. */
export const TriacModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const [n2, n1, nG] = ctx.nodes;
    const rOn = Math.max(0.05, getNum(ctx.comp, 'rOn', 0.25, ctx.params));
    const vF = getNum(ctx.comp, 'vOn', 1.0, ctx.params);
    const iTrig = Math.max(1e-5, getNum(ctx.comp, 'iTrigger', 5e-3, ctx.params));
    const vbo = Math.max(10, getNum(ctx.comp, 'vbo', 400, ctx.params));
    const rGk = Math.max(10, getNum(ctx.comp, 'rGk', 100, ctx.params));

    const vMain = nodeV(ctx.xPrev, n2) - nodeV(ctx.xPrev, n1);
    const vg1 = nodeV(ctx.xPrev, nG) - nodeV(ctx.xPrev, n1);

    const gGate = Math.abs(vg1) > 0.6 ? 1 / rGk : 1e-6;
    const vKnee = Math.abs(vg1) > 0.6 ? Math.sign(vg1) * 0.6 : 0;
    ctx.mna.stampConductance(nG, n1, gGate);
    if (vKnee !== 0) ctx.mna.stampCurrentSource(nG, n1, -gGate * vKnee);

    const ig = Math.abs(vg1) > 0.6 ? (vg1 - vKnee) / rGk : 0;
    const active = ctx.state.latch !== 0 || (Math.abs(vMain) > vF && (Math.abs(ig) > iTrig || Math.abs(vMain) > vbo));
    if (active) {
      if (!ctx.isDc && ctx.state.latch === 0) ctx.state.latch = vMain >= 0 ? 1 : -1;
      const pol = ctx.state.latch !== 0 ? ctx.state.latch : vMain >= 0 ? 1 : -1;
      const gOn = 1 / rOn;
      ctx.mna.stampConductance(n2, n1, gOn);
      ctx.mna.stampCurrentSource(n2, n1, -gOn * pol * vF);
      ctx.state.region = 'ON';
    } else {
      ctx.mna.stampConductance(n2, n1, 1e-7);
      ctx.state.region = 'BLOCKING';
    }
    ctx.state.visual.operatingRegion = ctx.state.region;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const [n2, n1, nG] = ctx.nodes;
    const rOn = Math.max(0.05, getNum(ctx.comp, 'rOn', 0.25, ctx.params));
    const vF = getNum(ctx.comp, 'vOn', 1.0, ctx.params);
    const iHold = Math.max(1e-4, getNum(ctx.comp, 'iHold', 10e-3, ctx.params));
    const iTrig = Math.max(1e-5, getNum(ctx.comp, 'iTrigger', 5e-3, ctx.params));
    const vbo = Math.max(10, getNum(ctx.comp, 'vbo', 400, ctx.params));
    const rGk = Math.max(10, getNum(ctx.comp, 'rGk', 100, ctx.params));

    const vMain = nodeV(ctx.x, n2) - nodeV(ctx.x, n1);
    const vg1 = nodeV(ctx.x, nG) - nodeV(ctx.x, n1);
    const ig = Math.abs(vg1) > 0.6 ? (vg1 - Math.sign(vg1) * 0.6) / rGk : vg1 * 1e-6;
    let iMain = vMain * 1e-7;
    if (ctx.state.latch !== 0) {
      const pol = ctx.state.latch;
      iMain = (vMain - pol * vF) / rOn;
      if (iMain * pol < iHold && Math.abs(ig) <= iTrig) ctx.state.latch = 0;
    } else if (Math.abs(vMain) > vF && (Math.abs(ig) > iTrig || Math.abs(vMain) > vbo)) {
      ctx.state.latch = vMain >= 0 ? 1 : -1;
    }
    ctx.state.pinCurrents[0] = iMain;
    ctx.state.pinCurrents[1] = -(iMain + ig);
    ctx.state.pinCurrents[2] = ig;
    ctx.state.powerW = Math.abs(vMain * iMain) + Math.abs(vg1 * ig);
  }
};

function evalVaractorCap(comp: ComponentInstance, vd: number, params: Record<string, number>): number {
  const cjo = Math.max(1e-13, getNum(comp, 'cjo', 50e-12, params));
  const vj = Math.max(0.2, getNum(comp, 'vj', 0.75, params));
  const m = Math.max(0.1, Math.min(1.5, getNum(comp, 'm', 0.5, params)));
  const vr = Math.max(-0.4 * vj, -vd);
  return cjo / Math.pow(1 + vr / vj, m);
}

/** Reverse-bias voltage-controlled Varactor / Varicap diode — Pins: [anode (0), cathode (1)]. */
export const VaractorModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => true,
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    if (dt <= 0) return;
    const c = evalVaractorCap(ctx.comp, ctx.state.vPrev, ctx.params);
    const geq = method === 'be' ? c / dt : (2 * c) / dt;
    const ieq = method === 'be' ? -geq * ctx.state.vPrev : -geq * ctx.state.vPrev - ctx.state.iPrev;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], geq);
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], ieq);
  },
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const isVal = 1e-12;
    const nVt = 1.5 * VT_DEFAULT;
    const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * isVal));
    const vRaw = nodeV(ctx.xPrev, ctx.nodes[0]) - nodeV(ctx.xPrev, ctx.nodes[1]);
    const { v: vLim, limited } = pnjlim(vRaw, ctx.state.vJunc1, nVt, vCrit);
    const { val: ef, deriv: df } = safeExp(vLim / nVt);
    const id = isVal * (ef - 1) + ctx.gmin * vLim;
    const gd = (isVal / nVt) * df + ctx.gmin;
    const ieq = id - gd * vLim;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], gd);
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], ieq);
    ctx.state.vJunc1 = vLim;
    ctx.state.vJunc2 = evalVaractorCap(ctx.comp, vLim, ctx.params);
    ctx.state.region = vLim < 0 ? `C=${(ctx.state.vJunc2 * 1e12).toFixed(1)}pF` : 'FWD';
    ctx.state.visual.operatingRegion = ctx.state.region;
    return !limited && Math.abs(vRaw - vLim) <= ctx.reltol * Math.max(Math.abs(vRaw), 1) + 1e-4;
  },
  stampAC(ctx: AcStampContext) {
    const vd = nodeV(ctx.opSolution, ctx.nodes[0]) - nodeV(ctx.opSolution, ctx.nodes[1]);
    const c = evalVaractorCap(ctx.comp, vd, ctx.params);
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 1e-9, ctx.omega * c);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const c = evalVaractorCap(ctx.comp, v, ctx.params);
    let iCap = 0;
    if (ctx.dt > 0) {
      iCap = ctx.method === 'be' ? (c / ctx.dt) * (v - ctx.state.vPrev) : ((2 * c) / ctx.dt) * (v - ctx.state.vPrev) - ctx.state.iPrev;
      ctx.state.vPrev = v;
      ctx.state.iPrev = iCap;
    }
    ctx.state.pinCurrents[0] = iCap;
    ctx.state.pinCurrents[1] = -iCap;
  }
};

/** Esaki Tunnel Diode (N-shaped negative differential resistance between Vp and Vv) — Pins: [anode (0), cathode (1)]. */
export const TunnelDiodeModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const ip = Math.max(1e-4, getNum(ctx.comp, 'ip', 5e-3, ctx.params));
    const vp = Math.max(0.03, getNum(ctx.comp, 'vp', 0.1, ctx.params));
    const iv = Math.max(1e-5, getNum(ctx.comp, 'iv', 0.5e-3, ctx.params));
    const vv = Math.max(vp + 0.15, getNum(ctx.comp, 'vv', 0.45, ctx.params));

    const vRaw = nodeV(ctx.xPrev, ctx.nodes[0]) - nodeV(ctx.xPrev, ctx.nodes[1]);
    const dvStep = vRaw - ctx.state.vJunc1;
    const v = ctx.state.vJunc1 + Math.max(-0.04, Math.min(0.04, dvStep));

    // Tunneling peak + excess valley + thermal diffusion + reverse tunneling
    const u = Math.min(12, Math.max(-10, v / vp));
    const expT = Math.exp(1 - u);
    const iTun = ip * u * expT;
    const gTun = (ip / vp) * (1 - u) * expT;

    const exArg = Math.min(35, (v - vv) / 0.055);
    const expE = Math.exp(exArg);
    const iExc = iv * expE;
    const gExc = (iv / 0.055) * expE;

    const iRev = v < 0 ? ip * (-v / vp) * 1.5 : 0;
    const gRev = v < 0 ? -(ip / vp) * 1.5 : 0;

    const id = (v >= 0 ? iTun : -iRev) + iExc + ctx.gmin * v;
    const gdRaw = (v >= 0 ? gTun : Math.abs(gRev)) + gExc + ctx.gmin;
    // Keep effective NR tangent safely bounded so MNA stays non-singular across NDR cusp
    const gd = Math.max(-0.25, gdRaw);
    const ieq = id - gd * v;

    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], gd);
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], ieq);
    ctx.state.vJunc1 = v;
    ctx.state.vJunc2 = gdRaw;
    ctx.state.region = v > vp && v < vv ? 'NDR' : v >= vv ? 'DIFFUSION' : 'TUNNEL';
    ctx.state.visual.operatingRegion = ctx.state.region;
    return Math.abs(vRaw - v) <= 1e-4;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const ip = Math.max(1e-4, getNum(ctx.comp, 'ip', 5e-3, ctx.params));
    const vp = Math.max(0.03, getNum(ctx.comp, 'vp', 0.1, ctx.params));
    const iv = Math.max(1e-5, getNum(ctx.comp, 'iv', 0.5e-3, ctx.params));
    const vv = Math.max(vp + 0.15, getNum(ctx.comp, 'vv', 0.45, ctx.params));
    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const u = Math.min(12, Math.max(-10, v / vp));
    const id = (v >= 0 ? ip * u * Math.exp(1 - u) : 1.5 * ip * (v / vp)) + iv * Math.exp(Math.min(35, (v - vv) / 0.055));
    ctx.state.pinCurrents[0] = id;
    ctx.state.pinCurrents[1] = -id;
    ctx.state.powerW = Math.abs(v * id);
  }
};

/** Vacuum Tube Triode (Child-Langmuir / Koren law) — Pins: [p (0), g (1), k (2)]. */
export const TriodeModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const mu = Math.max(2, getNum(ctx.comp, 'mu', 100, ctx.params));
    const kg = Math.max(1e-6, getNum(ctx.comp, 'kg', 2e-4, ctx.params));
    const [nP, nG, nK] = ctx.nodes;

    const vpkRaw = Math.max(0, nodeV(ctx.xPrev, nP) - nodeV(ctx.xPrev, nK));
    const vgkRaw = nodeV(ctx.xPrev, nG) - nodeV(ctx.xPrev, nK);
    const vgk = ctx.state.vJunc1 + Math.max(-2, Math.min(2, vgkRaw - ctx.state.vJunc1));
    const vpk = ctx.state.vJunc2 + Math.max(-10, Math.min(10, vpkRaw - ctx.state.vJunc2));

    // Grid conduction if Vgk > 0
    const gGrid = vgk > 0 ? 1e-3 : 1e-7;
    ctx.mna.stampConductance(nG, nK, gGrid);

    const vEff = vpk / mu + vgk;
    let ip = ctx.gmin * vpk;
    let gp = ctx.gmin;
    let gm = 0;
    if (vEff > 0 && vpk > 0) {
      const root = Math.sqrt(vEff);
      ip += kg * vEff * root;
      gm = 1.5 * kg * root;
      gp = Math.max(gp, gm / mu);
      ctx.state.region = vgk > 0 ? 'GRID_CUR' : 'ACTIVE';
    } else {
      ctx.state.region = 'CUTOFF';
    }
    ctx.state.visual.operatingRegion = ctx.state.region;

    const iEq = ip - gp * vpk - gm * vgk;
    ctx.mna.stampConductance(nP, nK, gp);
    if (nP > 0) {
      if (nG > 0) ctx.mna.stamp(nP - 1, nG - 1, gm);
      if (nK > 0) ctx.mna.stamp(nP - 1, nK - 1, -gm);
    }
    if (nK > 0) {
      if (nG > 0) ctx.mna.stamp(nK - 1, nG - 1, -gm);
      ctx.mna.stamp(nK - 1, nK - 1, gm);
    }
    ctx.mna.stampCurrentSource(nP, nK, iEq);

    ctx.state.vJunc1 = vgk;
    ctx.state.vJunc2 = vpk;
    return Math.abs(vgkRaw - vgk) < 1e-3 && Math.abs(vpkRaw - vpk) < 1e-2;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const mu = Math.max(2, getNum(ctx.comp, 'mu', 100, ctx.params));
    const kg = Math.max(1e-6, getNum(ctx.comp, 'kg', 2e-4, ctx.params));
    const [nP, nG, nK] = ctx.nodes;
    const vpk = Math.max(0, nodeV(ctx.x, nP) - nodeV(ctx.x, nK));
    const vgk = nodeV(ctx.x, nG) - nodeV(ctx.x, nK);
    const vEff = vpk / mu + vgk;
    const ip = vEff > 0 && vpk > 0 ? kg * Math.pow(vEff, 1.5) : 0;
    const ig = vgk * (vgk > 0 ? 1e-3 : 1e-7);
    ctx.state.pinCurrents[0] = ip;
    ctx.state.pinCurrents[1] = ig;
    ctx.state.pinCurrents[2] = -(ip + ig);
    ctx.state.powerW = Math.abs(vpk * ip);
  }
};

/** Galvanically isolated Optocoupler (4N25 / PC817) — Pins: [an (0), cat (1), col (2), em (3)]. */
export const OptocouplerModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const ctr = Math.max(0.05, getNum(ctx.comp, 'ctr', 0.8, ctx.params));
    const [nAn, nCat, nCol, nEm] = ctx.nodes;
    const nVt = 2.0 * VT_DEFAULT;
    const isLed = 1e-18;
    const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * isLed));
    const vLedRaw = nodeV(ctx.xPrev, nAn) - nodeV(ctx.xPrev, nCat);
    const { v: vLed, limited } = pnjlim(vLedRaw, ctx.state.vJunc1, nVt, vCrit);
    const { val: ef, deriv: df } = safeExp(vLed / nVt);
    const iLed = isLed * (ef - 1) + ctx.gmin * vLed;
    const gLed = (isLed / nVt) * df + ctx.gmin;
    ctx.mna.stampConductance(nAn, nCat, gLed);
    ctx.mna.stampCurrentSource(nAn, nCat, iLed - gLed * vLed);

    // Output phototransistor modulated by CTR * I_led with smooth Vce saturation tanh
    const vce = Math.max(0, nodeV(ctx.xPrev, nCol) - nodeV(ctx.xPrev, nEm));
    const iTarget = ctr * Math.max(0, iLed);
    const th = Math.tanh(vce / 0.25);
    const ice = iTarget * th + vce * 1e-8;
    const gce = Math.max(1e-8, iTarget * ((1 - th * th) / 0.25));
    ctx.mna.stampConductance(nCol, nEm, gce);
    ctx.mna.stampCurrentSource(nCol, nEm, ice - gce * vce);

    ctx.state.vJunc1 = vLed;
    ctx.state.vJunc2 = iLed;
    ctx.state.visual.brightness = Math.min(1, Math.max(0, iLed / 0.015));
    ctx.state.region = iLed > 5e-4 ? 'ON' : 'OFF';
    ctx.state.visual.operatingRegion = ctx.state.region;
    return !limited && Math.abs(vLedRaw - vLed) <= ctx.reltol * Math.max(Math.abs(vLedRaw), 1) + 1e-4;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const ctr = Math.max(0.05, getNum(ctx.comp, 'ctr', 0.8, ctx.params));
    const iLed = Math.max(0, ctx.state.vJunc2);
    const vce = Math.max(0, nodeV(ctx.x, ctx.nodes[2]) - nodeV(ctx.x, ctx.nodes[3]));
    const ice = ctr * iLed * Math.tanh(vce / 0.25);
    ctx.state.pinCurrents[0] = iLed;
    ctx.state.pinCurrents[1] = -iLed;
    ctx.state.pinCurrents[2] = ice;
    ctx.state.pinCurrents[3] = -ice;
    ctx.state.powerW = Math.abs(ctx.state.vJunc1 * iLed + vce * ice);
  }
};

/** 2N2646 Unijunction Transistor (UJT) — Pins: [E (0), B2 (1), B1 (2)]. */
export const UjtModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const eta = Math.min(0.92, Math.max(0.2, getNum(ctx.comp, 'eta', 0.65, ctx.params)));
    const rBB = Math.max(200, getNum(ctx.comp, 'rBB', 6000, ctx.params));
    const vValley = Math.max(0.3, getNum(ctx.comp, 'vValley', 1.5, ctx.params));
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 20, ctx.params));
    const [nE, nB2, nB1] = ctx.nodes;

    const vb2b1 = nodeV(ctx.xPrev, nB2) - nodeV(ctx.xPrev, nB1);
    const veb1 = nodeV(ctx.xPrev, nE) - nodeV(ctx.xPrev, nB1);
    const vPeak = Math.max(0.7, eta * Math.max(0, vb2b1) + 0.6);

    ctx.mna.stampConductance(nB2, nB1, 1 / rBB);
    if (ctx.state.latch === 1 || veb1 >= vPeak) {
      if (!ctx.isDc && ctx.state.latch === 0) ctx.state.latch = 1;
      const gOn = 1 / rOn;
      ctx.mna.stampConductance(nE, nB1, gOn);
      ctx.mna.stampCurrentSource(nE, nB1, -gOn * vValley);
      ctx.state.region = 'FIRED';
    } else {
      ctx.mna.stampConductance(nE, nB1, 1e-8);
      ctx.state.region = 'CUTOFF';
    }
    ctx.state.visual.operatingRegion = ctx.state.region;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const eta = Math.min(0.92, Math.max(0.2, getNum(ctx.comp, 'eta', 0.65, ctx.params)));
    const rBB = Math.max(200, getNum(ctx.comp, 'rBB', 6000, ctx.params));
    const vValley = Math.max(0.3, getNum(ctx.comp, 'vValley', 1.5, ctx.params));
    const rOn = Math.max(1, getNum(ctx.comp, 'rOn', 20, ctx.params));
    const [nE, nB2, nB1] = ctx.nodes;
    const vb2b1 = nodeV(ctx.x, nB2) - nodeV(ctx.x, nB1);
    const veb1 = nodeV(ctx.x, nE) - nodeV(ctx.x, nB1);
    const vPeak = Math.max(0.7, eta * Math.max(0, vb2b1) + 0.6);
    if (ctx.state.latch === 1) {
      if (veb1 < vValley) ctx.state.latch = 0;
    } else if (veb1 >= vPeak) {
      ctx.state.latch = 1;
    }
    const iBB = vb2b1 / rBB;
    const iE = ctx.state.latch === 1 ? Math.max(0, (veb1 - vValley) / rOn) : veb1 * 1e-8;
    ctx.state.pinCurrents[0] = iE;
    ctx.state.pinCurrents[1] = iBB;
    ctx.state.pinCurrents[2] = -(iBB + iE);
    ctx.state.powerW = Math.abs(vb2b1 * iBB + veb1 * iE);
  }
};
