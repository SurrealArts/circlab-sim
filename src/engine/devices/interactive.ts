import { parseSiValue } from '../utils/si';
import {
  type AcStampContext,
  type DeviceModel,
  type HistoryUpdateContext,
  type IntegrationMethod,
  type NonlinearStampContext,
  type StampContext,
  VT_DEFAULT,
  effectiveDtScale,
  nodeV,
  pnjlim,
  safeExp
} from './interface';
import type { ComponentInstance } from '../model/types';

const R_ON = 0.01;
const R_OFF = 1e9;
const G_ON = 1 / R_ON;
const G_OFF = 1 / R_OFF;

const LED_PARAMS: Record<string, { is: number; n: number; rs: number }> = {
  red: { is: 1.2e-18, n: 1.85, rs: 4.5 },
  amber: { is: 1.0e-18, n: 1.85, rs: 4.5 },
  yellow: { is: 8e-19, n: 1.9, rs: 5.0 },
  green: { is: 2e-19, n: 2.0, rs: 6.0 },
  blue: { is: 1e-24, n: 2.2, rs: 8.0 },
  white: { is: 5e-25, n: 2.25, rs: 8.5 }
};

function resolveVal(comp: ComponentInstance, key: string, fallback: number, params: Record<string, number>): number {
  const v = parseSiValue(comp.params[key], params);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

export const SpstModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const closed = Number(ctx.comp.params.closed ?? 0) === 1;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], closed ? G_ON : G_OFF);
  },
  stampAC(ctx: AcStampContext) {
    const closed = Number(ctx.comp.params.closed ?? 0) === 1;
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], closed ? G_ON : G_OFF, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const closed = Number(ctx.comp.params.closed ?? 0) === 1;
    const g = closed ? G_ON : G_OFF;
    const i = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) * g;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = (i * i) / g;
  }
};

export const PushbuttonModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const nc = Number(ctx.comp.params.normallyClosed ?? 0) === 1;
    const pressed = Number(ctx.comp.params.pressed ?? 0) === 1;
    const closed = nc ? !pressed : pressed;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], closed ? G_ON : G_OFF);
  },
  stampAC(ctx: AcStampContext) {
    const nc = Number(ctx.comp.params.normallyClosed ?? 0) === 1;
    const pressed = Number(ctx.comp.params.pressed ?? 0) === 1;
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], (nc ? !pressed : pressed) ? G_ON : G_OFF, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const nc = Number(ctx.comp.params.normallyClosed ?? 0) === 1;
    const pressed = Number(ctx.comp.params.pressed ?? 0) === 1;
    const g = (nc ? !pressed : pressed) ? G_ON : G_OFF;
    const i = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) * g;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
  }
};

export const SpdtModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const pos = Number(ctx.comp.params.position ?? 0) === 1;
    const [com, a, b] = ctx.nodes;
    ctx.mna.stampConductance(com, a, pos ? G_OFF : G_ON);
    ctx.mna.stampConductance(com, b, pos ? G_ON : G_OFF);
  },
  stampAC(ctx: AcStampContext) {
    const pos = Number(ctx.comp.params.position ?? 0) === 1;
    const [com, a, b] = ctx.nodes;
    ctx.mna.stampAdmittance(com, a, pos ? G_OFF : G_ON, 0);
    ctx.mna.stampAdmittance(com, b, pos ? G_ON : G_OFF, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const pos = Number(ctx.comp.params.position ?? 0) === 1;
    const [com, a, b] = ctx.nodes;
    const vCom = nodeV(ctx.x, com);
    const ia = (vCom - nodeV(ctx.x, a)) * (pos ? G_OFF : G_ON);
    const ib = (vCom - nodeV(ctx.x, b)) * (pos ? G_ON : G_OFF);
    ctx.state.pinCurrents[0] = ia + ib;
    ctx.state.pinCurrents[1] = -ia;
    ctx.state.pinCurrents[2] = -ib;
  }
};

export const DpdtModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const pos = Number(ctx.comp.params.position ?? 0) === 1;
    const [c1, a1, b1, c2, a2, b2] = ctx.nodes;
    ctx.mna.stampConductance(c1, a1, pos ? G_OFF : G_ON);
    ctx.mna.stampConductance(c1, b1, pos ? G_ON : G_OFF);
    ctx.mna.stampConductance(c2, a2, pos ? G_OFF : G_ON);
    ctx.mna.stampConductance(c2, b2, pos ? G_ON : G_OFF);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const pos = Number(ctx.comp.params.position ?? 0) === 1;
    const [c1, a1, b1, c2, a2, b2] = ctx.nodes;
    const ia1 = (nodeV(ctx.x, c1) - nodeV(ctx.x, a1)) * (pos ? G_OFF : G_ON);
    const ib1 = (nodeV(ctx.x, c1) - nodeV(ctx.x, b1)) * (pos ? G_ON : G_OFF);
    const ia2 = (nodeV(ctx.x, c2) - nodeV(ctx.x, a2)) * (pos ? G_OFF : G_ON);
    const ib2 = (nodeV(ctx.x, c2) - nodeV(ctx.x, b2)) * (pos ? G_ON : G_OFF);
    ctx.state.pinCurrents[0] = ia1 + ib1;
    ctx.state.pinCurrents[1] = -ia1;
    ctx.state.pinCurrents[2] = -ib1;
    ctx.state.pinCurrents[3] = ia2 + ib2;
    ctx.state.pinCurrents[4] = -ia2;
    ctx.state.pinCurrents[5] = -ib2;
  }
};

export const DipSwitch4Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const mask = Number(ctx.comp.params.mask ?? 0) | 0;
    for (let i = 0; i < 4; i++) {
      const closed = ((mask >> i) & 1) === 1;
      ctx.mna.stampConductance(ctx.nodes[i], ctx.nodes[4 + i], closed ? G_ON : G_OFF);
    }
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const mask = Number(ctx.comp.params.mask ?? 0) | 0;
    for (let i = 0; i < 4; i++) {
      const closed = ((mask >> i) & 1) === 1;
      const g = closed ? G_ON : G_OFF;
      const cur = (nodeV(ctx.x, ctx.nodes[i]) - nodeV(ctx.x, ctx.nodes[4 + i])) * g;
      ctx.state.pinCurrents[i] = cur;
      ctx.state.pinCurrents[4 + i] = -cur;
    }
  }
};

export const RelayModel: DeviceModel = {
  extraVarCount: () => 1, // coil inductor current
  internalNodeCount: () => 1,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const rCoil = Math.max(1, resolveVal(ctx.comp, 'rCoil', 200, ctx.params));
    const nInt = ctx.internalNodes[0];
    ctx.mna.stampConductance(ctx.nodes[0], nInt, 1 / rCoil);
    const row = ctx.extraRows[0];
    ctx.mna.stamp(nInt - 1, row, 1);
    ctx.mna.stamp(row, nInt - 1, 1);
    if (ctx.nodes[1] > 0) {
      ctx.mna.stamp(ctx.nodes[1] - 1, row, -1);
      ctx.mna.stamp(row, ctx.nodes[1] - 1, -1);
    }
    const closed = ctx.state.latch === 1;
    const [, , com, nc, no] = ctx.nodes;
    ctx.mna.stampConductance(com, nc, closed ? G_OFF : G_ON);
    ctx.mna.stampConductance(com, no, closed ? G_ON : G_OFF);
  },
  stampDc(ctx: StampContext) {
    ctx.mna.stamp(ctx.extraRows[0], ctx.extraRows[0], -1e-6);
  },
  stampTransient(ctx: StampContext, method: IntegrationMethod, dt: number) {
    const l = Math.max(1e-4, resolveVal(ctx.comp, 'lCoil', 50e-3, ctx.params));
    const row = ctx.extraRows[0];
    const { isBe, scale } = effectiveDtScale(method, dt);
    const rEq = l * scale;
    ctx.mna.stamp(row, row, -rEq);
    ctx.mna.stampRhs(row, isBe ? -rEq * ctx.state.iPrev : -rEq * ctx.state.iPrev - ctx.state.vPrev);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const iCoil = ctx.x[ctx.extraRows[0]];
    const vCoilInd = nodeV(ctx.x, ctx.internalNodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    ctx.state.iPrev = iCoil;
    ctx.state.vPrev = vCoilInd;
    const vCoil = Math.abs(nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]));
    const vPull = resolveVal(ctx.comp, 'vPullIn', 3.5, ctx.params);
    const vDrop = resolveVal(ctx.comp, 'vDropOut', 1.5, ctx.params);
    if (ctx.state.latch === 0 && vCoil >= vPull) ctx.state.latch = 1;
    else if (ctx.state.latch === 1 && vCoil <= vDrop) ctx.state.latch = 0;
    ctx.state.visual.relayClosed = ctx.state.latch === 1;

    const closed = ctx.state.latch === 1;
    const [, , com, nc, no] = ctx.nodes;
    const inc = (nodeV(ctx.x, com) - nodeV(ctx.x, nc)) * (closed ? G_OFF : G_ON);
    const ino = (nodeV(ctx.x, com) - nodeV(ctx.x, no)) * (closed ? G_ON : G_OFF);
    ctx.state.pinCurrents[0] = iCoil;
    ctx.state.pinCurrents[1] = -iCoil;
    ctx.state.pinCurrents[2] = inc + ino;
    ctx.state.pinCurrents[3] = -inc;
    ctx.state.pinCurrents[4] = -ino;
  }
};

function stampShockleyDiode(
  ctx: NonlinearStampContext,
  nAnode: number,
  nCathode: number,
  is: number,
  nIdeality: number,
  rs: number,
  prevV: number
): { vNew: number; iD: number; gEff: number; iEq: number; converged: boolean } {
  const nVt = nIdeality * VT_DEFAULT;
  const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * is));
  const vRaw = nodeV(ctx.xPrev, nAnode) - nodeV(ctx.xPrev, nCathode);
  // Solve inner junction voltage target from total terminal voltage vRaw = v_j + i_j * rs
  const { val: e0, deriv: d0 } = safeExp(prevV / nVt);
  const i0 = is * (e0 - 1);
  const g0 = (is / nVt) * d0 + ctx.gmin;
  const vTarget = rs > 0 ? prevV - (prevV + i0 * rs - vRaw) / (1 + g0 * rs) : vRaw;
  const { v: vLim, limited } = pnjlim(vTarget, prevV, nVt, vCrit);
  const { val: eVal, deriv: eDeriv } = safeExp(vLim / nVt);
  const iJunc = is * (eVal - 1);
  const gJunc = (is / nVt) * eDeriv + ctx.gmin;
  // Combine series resistance Rs analytically: gEff = 1 / (Rs + 1/gJunc)
  const gEff = rs > 0 ? gJunc / (1 + rs * gJunc) : gJunc;
  const vTotalAtLim = vLim + iJunc * rs;
  const iEq = iJunc - gEff * vTotalAtLim;

  ctx.mna.stampConductance(nAnode, nCathode, gEff);
  ctx.mna.stampCurrentSource(nAnode, nCathode, iEq);

  const tol = ctx.reltol * Math.max(Math.abs(vLim), Math.abs(prevV)) + ctx.vntol * 100;
  const converged = !limited && Math.abs(vLim - prevV) <= Math.max(tol, 1e-4);
  return { vNew: vLim, iD: iJunc, gEff, iEq, converged };
}

export const LedModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    if (ctx.state.blown) {
      ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], G_OFF);
      ctx.state.vPrev = G_OFF;
      ctx.state.iPrev = 0;
      ctx.state.visual.blown = true;
      ctx.state.visual.brightness = 0;
      return true;
    }
    const color = String(ctx.comp.params.color ?? 'red');
    const lp = LED_PARAMS[color] ?? LED_PARAMS.red;
    const { vNew, gEff, iEq, converged } = stampShockleyDiode(
      ctx,
      ctx.nodes[0],
      ctx.nodes[1],
      lp.is,
      lp.n,
      lp.rs,
      ctx.state.vJunc1
    );
    ctx.state.vJunc1 = vNew;
    ctx.state.vPrev = gEff;
    ctx.state.iPrev = iEq;
    return converged;
  },
  stampAC(ctx: AcStampContext) {
    if (ctx.state.blown) {
      ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], G_OFF, 0);
      return;
    }
    const color = String(ctx.comp.params.color ?? 'red');
    const lp = LED_PARAMS[color] ?? LED_PARAMS.red;
    const nVt = lp.n * VT_DEFAULT;
    const { deriv } = safeExp(ctx.state.vJunc1 / nVt);
    const gJ = (lp.is / nVt) * deriv + 1e-12;
    const gEff = gJ / (1 + lp.rs * gJ);
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], gEff, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    if (ctx.state.blown) {
      ctx.state.pinCurrents[0] = 0;
      ctx.state.pinCurrents[1] = 0;
      ctx.state.powerW = 0;
      ctx.state.visual = { blown: true, brightness: 0 };
      return;
    }
    const vTot = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const iFwd = Math.max(0, ctx.state.vPrev * vTot + ctx.state.iPrev);
    ctx.state.pinCurrents[0] = iFwd;
    ctx.state.pinCurrents[1] = -iFwd;
    ctx.state.powerW = Math.max(0, vTot * iFwd);

    const nomI = Math.max(1e-4, resolveVal(ctx.comp, 'nomCurrent', 0.015, ctx.params));
    const maxI = Math.max(nomI, resolveVal(ctx.comp, 'maxCurrent', 0.035, ctx.params));
    const brightness = iFwd <= 1e-5 ? 0 : Math.min(1.5, Math.log1p((iFwd / nomI) * 9) / Math.log(10));
    ctx.state.visual.brightness = brightness;
    ctx.state.visual.blown = false;

    if (ctx.dt > 0) {
      if (iFwd > maxI * 1.4) {
        ctx.state.energyOverload += (iFwd - maxI) * ctx.dt;
        if (ctx.state.energyOverload > maxI * 0.015) {
          ctx.state.blown = true;
          ctx.state.visual.blown = true;
          ctx.state.visual.brightness = 0;
        }
      } else {
        ctx.state.energyOverload = Math.max(0, ctx.state.energyOverload - maxI * ctx.dt * 0.5);
      }
    }
  }
};

export const RgbLedModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    if (!ctx.state.tlineBuf1) ctx.state.tlineBuf1 = new Float64Array(6); // gEff0..2, iEq0..2
    const chs: Array<[number, { is: number; n: number; rs: number }, number]> = [
      [0, LED_PARAMS.red, ctx.state.vJunc1],
      [1, LED_PARAMS.green, ctx.state.vJunc2],
      [2, LED_PARAMS.blue, ctx.state.vStage ?? 0]
    ];
    let ok = true;
    const nextVs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const [idx, lp, prevV] = chs[i];
      const res = stampShockleyDiode(ctx, ctx.nodes[idx], ctx.nodes[3], lp.is, lp.n, lp.rs, prevV);
      nextVs.push(res.vNew);
      ctx.state.tlineBuf1[i] = res.gEff;
      ctx.state.tlineBuf1[3 + i] = res.iEq;
      if (!res.converged) ok = false;
    }
    ctx.state.vJunc1 = nextVs[0];
    ctx.state.vJunc2 = nextVs[1];
    ctx.state.vStage = nextVs[2];
    return ok;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const coeffs = ctx.state.tlineBuf1 ?? new Float64Array(6);
    const rgb: [number, number, number] = [0, 0, 0];
    let iSum = 0;
    for (let i = 0; i < 3; i++) {
      const vTot = nodeV(ctx.x, ctx.nodes[i]) - nodeV(ctx.x, ctx.nodes[3]);
      const cur = Math.max(0, coeffs[i] * vTot + coeffs[3 + i]);
      ctx.state.pinCurrents[i] = cur;
      iSum += cur;
      rgb[i] = cur <= 1e-5 ? 0 : Math.min(1, Math.log1p((cur / 0.015) * 9) / Math.log(10));
    }
    ctx.state.pinCurrents[3] = -iSum;
    ctx.state.visual.rgb = rgb;
  }
};

export const LampModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const vNom = Math.max(0.5, resolveVal(ctx.comp, 'nomVoltage', 12, ctx.params));
    const pNom = Math.max(0.01, resolveVal(ctx.comp, 'nomPower', 1.2, ctx.params));
    const rHot = (vNom * vNom) / pNom;
    const warm = Math.min(1, Math.max(0.15, ctx.state.vPrev)); // thermal resistance scaling
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1 / (rHot * warm));
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const vNom = Math.max(0.5, resolveVal(ctx.comp, 'nomVoltage', 12, ctx.params));
    const pNom = Math.max(0.01, resolveVal(ctx.comp, 'nomPower', 1.2, ctx.params));
    const rHot = (vNom * vNom) / pNom;
    const warm = Math.min(1, Math.max(0.15, ctx.state.vPrev));
    const r = rHot * warm;
    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const i = v / r;
    const p = i * i * r;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = p;
    const targetWarm = Math.min(1, 0.15 + 0.85 * Math.min(1, p / pNom));
    ctx.state.vPrev = ctx.state.vPrev === 0 ? targetWarm : ctx.state.vPrev + (targetWarm - ctx.state.vPrev) * 0.08;
    ctx.state.visual.brightness = Math.min(1.3, p / pNom);
  }
};

/**
 * 7-Segment LED Display (Common Anode or Common Cathode).
 * Pins: [a, b, c, d, e, f, g, dp, com]
 * Each segment is a true diode (Vf ~ 1.9V, Rs = 6Ω) so current-limiting resistors matter!
 */
export const SevenSegModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const isCA = Number(ctx.comp.params.commonAnode ?? 1) === 1;
    const nCom = ctx.nodes[8];
    if (!ctx.state.tlineBuf1) ctx.state.tlineBuf1 = new Float64Array(8);
    if (!ctx.state.tlineBuf2) ctx.state.tlineBuf2 = new Float64Array(16);
    const vJuncs = ctx.state.tlineBuf1;
    const coeffs = ctx.state.tlineBuf2;
    let allOk = true;
    for (let s = 0; s < 8; s++) {
      const nPin = ctx.nodes[s];
      const nA = isCA ? nCom : nPin;
      const nK = isCA ? nPin : nCom;
      const res = stampShockleyDiode(ctx, nA, nK, 1.5e-18, 1.85, 6.0, vJuncs[s]);
      vJuncs[s] = res.vNew;
      coeffs[s] = res.gEff;
      coeffs[8 + s] = res.iEq;
      if (!res.converged) allOk = false;
    }
    return allOk;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const isCA = Number(ctx.comp.params.commonAnode ?? 1) === 1;
    const nCom = ctx.nodes[8];
    const coeffs = ctx.state.tlineBuf2 ?? new Float64Array(16);
    const segCurrents: number[] = new Array(8);
    let comI = 0;
    for (let s = 0; s < 8; s++) {
      const nPin = ctx.nodes[s];
      const nA = isCA ? nCom : nPin;
      const nK = isCA ? nPin : nCom;
      const vTot = nodeV(ctx.x, nA) - nodeV(ctx.x, nK);
      const iFwd = Math.max(0, coeffs[s] * vTot + coeffs[8 + s]);
      segCurrents[s] = iFwd;
      ctx.state.pinCurrents[s] = isCA ? -iFwd : iFwd;
      comI += isCA ? iFwd : -iFwd;
    }
    ctx.state.pinCurrents[8] = comI;
    ctx.state.visual.segCurrents = segCurrents;
  }
};

export const HexDisplayModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    for (let i = 0; i < 4; i++) ctx.mna.stampConductance(ctx.nodes[i], 0, 1e-9);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const vTh = resolveVal(ctx.comp, 'vThresh', 2.0, ctx.params);
    let val = 0;
    for (let i = 0; i < 4; i++) {
      if (nodeV(ctx.x, ctx.nodes[i]) >= vTh) val |= 1 << i;
    }
    ctx.state.visual.hexValue = val;
  }
};

export const LogicProbeModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    ctx.mna.stampConductance(ctx.nodes[0], 0, 1e-9);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const v = nodeV(ctx.x, ctx.nodes[0]);
    const vil = resolveVal(ctx.comp, 'vil', 0.8, ctx.params);
    const vih = resolveVal(ctx.comp, 'vih', 2.0, ctx.params);
    ctx.state.visual.logicState = v >= vih ? 'HI' : v <= vil ? 'LO' : 'MID';
  }
};

export const SpeakerModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const z = Math.max(1, resolveVal(ctx.comp, 'impedance', 8, ctx.params));
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1 / z);
  },
  stampAC(ctx: AcStampContext) {
    const z = Math.max(1, resolveVal(ctx.comp, 'impedance', 8, ctx.params));
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 1 / z, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const z = Math.max(1, resolveVal(ctx.comp, 'impedance', 8, ctx.params));
    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const i = v / z;
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = i * i * z;
    ctx.state.vPrev = v;
  }
};

/** 4-Terminal Cross / Polarity-Reversing Switch — Pins: [a1 (0), a2 (1), b1 (2), b2 (3)]. */
export const CrossSwitchModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const rOn = Math.max(1e-3, resolveVal(ctx.comp, 'rOn', 0.02, ctx.params));
    const gOn = 1 / rOn;
    const crossed = Number(ctx.comp.params.crossed ?? 0) === 1;
    const [a1, a2, b1, b2] = ctx.nodes;
    ctx.mna.stampConductance(a1, crossed ? b2 : b1, gOn);
    ctx.mna.stampConductance(a2, crossed ? b1 : b2, gOn);
    ctx.mna.stampConductance(a1, crossed ? b1 : b2, G_OFF);
    ctx.mna.stampConductance(a2, crossed ? b2 : b1, G_OFF);
  },
  stampAC(ctx: AcStampContext) {
    const rOn = Math.max(1e-3, resolveVal(ctx.comp, 'rOn', 0.02, ctx.params));
    const gOn = 1 / rOn;
    const crossed = Number(ctx.comp.params.crossed ?? 0) === 1;
    const [a1, a2, b1, b2] = ctx.nodes;
    ctx.mna.stampAdmittance(a1, crossed ? b2 : b1, gOn, 0);
    ctx.mna.stampAdmittance(a2, crossed ? b1 : b2, gOn, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rOn = Math.max(1e-3, resolveVal(ctx.comp, 'rOn', 0.02, ctx.params));
    const gOn = 1 / rOn;
    const crossed = Number(ctx.comp.params.crossed ?? 0) === 1;
    const [a1, a2, b1, b2] = ctx.nodes;
    const i1 = (nodeV(ctx.x, a1) - nodeV(ctx.x, crossed ? b2 : b1)) * gOn;
    const i2 = (nodeV(ctx.x, a2) - nodeV(ctx.x, crossed ? b1 : b2)) * gOn;
    ctx.state.pinCurrents[0] = i1;
    ctx.state.pinCurrents[1] = i2;
    ctx.state.pinCurrents[crossed ? 3 : 2] = -i1;
    ctx.state.pinCurrents[crossed ? 2 : 3] = -i2;
    ctx.state.visual.operatingRegion = crossed ? 'X' : '=';
  }
};

/** Make-Before-Break SPDT Selector Switch — Pins: [com (0), a (1), b (2)]. */
export const MbbSwitchModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const rOn = Math.max(1e-3, resolveVal(ctx.comp, 'rOn', 0.02, ctx.params));
    const gOn = 1 / rOn;
    const pos = Number(ctx.comp.params.position ?? 0) === 1;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], pos ? G_OFF : gOn);
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[2], pos ? gOn : G_OFF);
  },
  stampAC(ctx: AcStampContext) {
    const rOn = Math.max(1e-3, resolveVal(ctx.comp, 'rOn', 0.02, ctx.params));
    const gOn = 1 / rOn;
    const pos = Number(ctx.comp.params.position ?? 0) === 1;
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], pos ? G_OFF : gOn, 0);
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[2], pos ? gOn : G_OFF, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rOn = Math.max(1e-3, resolveVal(ctx.comp, 'rOn', 0.02, ctx.params));
    const gOn = 1 / rOn;
    const pos = Number(ctx.comp.params.position ?? 0) === 1;
    const ia = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) * (pos ? G_OFF : gOn);
    const ib = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[2])) * (pos ? gOn : G_OFF);
    ctx.state.pinCurrents[0] = ia + ib;
    ctx.state.pinCurrents[1] = -ia;
    ctx.state.pinCurrents[2] = -ib;
  }
};

/** Time-Delay Electromechanical Relay — Pins: [c1 (0), c2 (1), com (2), no (3), nc (4)]. */
export const TimeDelayRelayModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const rCoil = Math.max(1, resolveVal(ctx.comp, 'rCoil', 200, ctx.params));
    const rOn = Math.max(1e-3, resolveVal(ctx.comp, 'rOn', 0.2, ctx.params));
    const gOn = 1 / rOn;
    const active = ctx.state.latch === 1;
    const [c1, c2, com, no, nc] = ctx.nodes;
    ctx.mna.stampConductance(c1, c2, 1 / rCoil);
    ctx.mna.stampConductance(com, no, active ? gOn : G_OFF);
    ctx.mna.stampConductance(com, nc, active ? G_OFF : gOn);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const rCoil = Math.max(1, resolveVal(ctx.comp, 'rCoil', 200, ctx.params));
    const rOn = Math.max(1e-3, resolveVal(ctx.comp, 'rOn', 0.2, ctx.params));
    const vPull = resolveVal(ctx.comp, 'vPullIn', 3.5, ctx.params);
    const dOn = Math.max(0, resolveVal(ctx.comp, 'delayOn', 0.05, ctx.params));
    const dOff = Math.max(0, resolveVal(ctx.comp, 'delayOff', 0.02, ctx.params));
    const vCoil = Math.abs(nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]));
    const energized = vCoil >= vPull;
    if (ctx.dt > 0) {
      if (energized) {
        ctx.state.vPrev2 = 0;
        ctx.state.vPrev += ctx.dt;
        if (ctx.state.vPrev >= dOn) ctx.state.latch = 1;
      } else {
        ctx.state.vPrev = 0;
        ctx.state.vPrev2 = (ctx.state.vPrev2 ?? 0) + ctx.dt;
        if (ctx.state.vPrev2 >= dOff) ctx.state.latch = 0;
      }
    }
    const active = ctx.state.latch === 1;
    const gOn = 1 / rOn;
    const [, , com, no, nc] = ctx.nodes;
    const iCoil = (nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) / rCoil;
    const iNo = (nodeV(ctx.x, com) - nodeV(ctx.x, no)) * (active ? gOn : G_OFF);
    const iNc = (nodeV(ctx.x, com) - nodeV(ctx.x, nc)) * (active ? G_OFF : gOn);
    ctx.state.pinCurrents[0] = iCoil;
    ctx.state.pinCurrents[1] = -iCoil;
    ctx.state.pinCurrents[2] = iNo + iNc;
    ctx.state.pinCurrents[3] = -iNo;
    ctx.state.pinCurrents[4] = -iNc;
    ctx.state.visual.relayClosed = active;
    ctx.state.visual.operatingRegion = active ? 'ON' : energized ? 'DELAY' : 'IDLE';
  }
};

/** 4-Bit Decimal Readout Display — Pins: [D0, D1, D2, D3]. */
export const DecimalDisplayModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    for (let i = 0; i < 4; i++) ctx.mna.stampConductance(ctx.nodes[i], 0, 1e-9);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const vTh = resolveVal(ctx.comp, 'vThresh', 2.0, ctx.params);
    let val = 0;
    for (let i = 0; i < 4; i++) {
      if (nodeV(ctx.x, ctx.nodes[i]) >= vTh) val |= 1 << i;
    }
    ctx.state.visual.hexValue = val;
  }
};
