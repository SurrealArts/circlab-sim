import { parseSiValue } from '../utils/si';
import {
  type AcStampContext,
  type DeviceModel,
  type HistoryUpdateContext,
  type NonlinearStampContext,
  type StampContext,
  nodeV
} from './interface';
import type { ComponentInstance } from '../model/types';

function resolveVal(comp: ComponentInstance, key: string, fallback: number, params: Record<string, number>): number {
  const v = parseSiValue(comp.params[key], params);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

export function evalAcWaveform(comp: ComponentInstance, time: number, params: Record<string, number>): number {
  const wf = String(comp.params.waveform ?? 'sine');
  const amp = resolveVal(comp, 'amplitude', 5, params);
  const freq = Math.max(1e-6, resolveVal(comp, 'freq', 1000, params));
  const offset = resolveVal(comp, 'dcOffset', 0, params);
  const phaseRad = (resolveVal(comp, 'phaseDeg', 0, params) * Math.PI) / 180;
  const duty = Math.min(0.99, Math.max(0.01, resolveVal(comp, 'duty', 0.5, params)));

  const tCycle = (time * freq + phaseRad / (2 * Math.PI)) % 1;
  const phase = tCycle < 0 ? tCycle + 1 : tCycle;

  switch (wf) {
    case 'square':
      return offset + (phase < duty ? amp : -amp);
    case 'pulse':
      return offset + (phase < duty ? amp : 0);
    case 'triangle': {
      const tri = phase < 0.25 ? 4 * phase : phase < 0.75 ? 2 - 4 * phase : 4 * phase - 4;
      return offset + amp * tri;
    }
    case 'saw':
      return offset + amp * (2 * phase - 1);
    case 'chirp': {
      const fInst = freq * (1 + 4 * Math.min(time / 0.02, 5));
      return offset + amp * Math.sin(2 * Math.PI * fInst * time + phaseRad);
    }
    case 'noise': {
      // Deterministic pseudo-random based on quantized time for reproducible stepping
      const seed = Math.sin(time * 1e6 * 12.9898) * 43758.5453;
      const frac = (seed - Math.floor(seed)) * 2 - 1;
      return offset + amp * frac;
    }
    case 'sine':
    default: {
      if (comp.type === 'amSource') {
        const fc = Math.max(1, resolveVal(comp, 'carrierFreq', 10000, params));
        const fm = Math.max(0.1, resolveVal(comp, 'modFreq', 1000, params));
        const depth = Math.max(0, Math.min(2, resolveVal(comp, 'modDepth', 0.8, params)));
        return offset + amp * (1 + depth * Math.sin(2 * Math.PI * fm * time)) * Math.sin(2 * Math.PI * fc * time + phaseRad);
      }
      if (comp.type === 'fmSource') {
        const fc = Math.max(1, resolveVal(comp, 'carrierFreq', 10000, params));
        const fm = Math.max(0.1, resolveVal(comp, 'modFreq', 1000, params));
        const dev = Math.max(0, resolveVal(comp, 'deviationHz', 3000, params));
        return offset + amp * Math.sin(2 * Math.PI * fc * time + (dev / fm) * Math.sin(2 * Math.PI * fm * time) + phaseRad);
      }
      return offset + amp * Math.sin(2 * Math.PI * freq * time + phaseRad);
    }
  }
}

export const DcVoltageModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const v = resolveVal(ctx.comp, 'voltage', 5, ctx.params) * ctx.sourceScale;
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], v);
  },
  stampAC(ctx: AcStampContext) {
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], 0, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    const v = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = Math.abs(v * i);
  },
  toSpiceLine(comp, nodeNames) {
    const v = resolveVal(comp, 'voltage', 5, {});
    return `${comp.refDes} ${nodeNames[0]} ${nodeNames[1]} DC ${v}`;
  }
};

export const PowerRailModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const v = resolveVal(ctx.comp, 'voltage', 5, ctx.params) * ctx.sourceScale;
    ctx.mna.stampVoltageSource(ctx.nodes[0], 0, ctx.extraRows[0], v);
  },
  stampAC(ctx: AcStampContext) {
    ctx.mna.stampVoltageSource(ctx.nodes[0], 0, ctx.extraRows[0], 0, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = i;
    ctx.state.powerW = Math.abs(nodeV(ctx.x, ctx.nodes[0]) * i);
  }
};

export const BatteryModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 1,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const v = resolveVal(ctx.comp, 'voltage', 9, ctx.params) * ctx.sourceScale;
    const rInt = Math.max(1e-4, resolveVal(ctx.comp, 'rInt', 0.2, ctx.params));
    const nInt = ctx.internalNodes[0];
    ctx.mna.stampVoltageSource(nInt, ctx.nodes[1], ctx.extraRows[0], v);
    ctx.mna.stampConductance(ctx.nodes[0], nInt, 1 / rInt);
  },
  stampAC(ctx: AcStampContext) {
    const rInt = Math.max(1e-4, resolveVal(ctx.comp, 'rInt', 0.2, ctx.params));
    const nInt = ctx.internalNodes[0];
    ctx.mna.stampVoltageSource(nInt, ctx.nodes[1], ctx.extraRows[0], 0, 0);
    ctx.mna.stampAdmittance(ctx.nodes[0], nInt, 1 / rInt, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    const rInt = Math.max(1e-4, resolveVal(ctx.comp, 'rInt', 0.2, ctx.params));
    ctx.state.powerW = i * i * rInt;
  }
};

export const AcSourceModel: DeviceModel = {
  extraVarCount: (comp) => (Number(comp.params.rOut ?? 0) > 0 ? 1 : 1),
  internalNodeCount: (comp) => (Number(comp.params.rOut ?? 0) > 0 ? 1 : 0),
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const rOut = Math.max(0, resolveVal(ctx.comp, 'rOut', 0, ctx.params));
    const v = evalAcWaveform(ctx.comp, ctx.time, ctx.params) * ctx.sourceScale;
    if (rOut > 0 && ctx.internalNodes.length > 0) {
      const nInt = ctx.internalNodes[0];
      ctx.mna.stampVoltageSource(nInt, ctx.nodes[1], ctx.extraRows[0], v);
      ctx.mna.stampConductance(ctx.nodes[0], nInt, 1 / rOut);
    } else {
      ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], v);
    }
  },
  stampDc(ctx: StampContext) {
    const rOut = Math.max(0, resolveVal(ctx.comp, 'rOut', 0, ctx.params));
    const offset = resolveVal(ctx.comp, 'dcOffset', 0, ctx.params) * ctx.sourceScale;
    if (rOut > 0 && ctx.internalNodes.length > 0) {
      const nInt = ctx.internalNodes[0];
      ctx.mna.stampVoltageSource(nInt, ctx.nodes[1], ctx.extraRows[0], offset);
      ctx.mna.stampConductance(ctx.nodes[0], nInt, 1 / rOut);
    } else {
      ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], offset);
    }
  },
  stampAC(ctx: AcStampContext) {
    const rOut = Math.max(0, resolveVal(ctx.comp, 'rOut', 0, ctx.params));
    const acMag = resolveVal(ctx.comp, 'acMag', 1, ctx.params);
    const acPhase = (resolveVal(ctx.comp, 'acPhaseDeg', 0, ctx.params) * Math.PI) / 180;
    const vRe = acMag * Math.cos(acPhase);
    const vIm = acMag * Math.sin(acPhase);
    if (rOut > 0 && ctx.internalNodes.length > 0) {
      const nInt = ctx.internalNodes[0];
      ctx.mna.stampVoltageSource(nInt, ctx.nodes[1], ctx.extraRows[0], vRe, vIm);
      ctx.mna.stampAdmittance(ctx.nodes[0], nInt, 1 / rOut, 0);
    } else {
      ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], vRe, vIm);
    }
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
    ctx.state.powerW = Math.abs((nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1])) * i);
  },
  toSpiceLine(comp, nodeNames) {
    const amp = resolveVal(comp, 'amplitude', 5, {});
    const freq = resolveVal(comp, 'freq', 1000, {});
    const off = resolveVal(comp, 'dcOffset', 0, {});
    const acMag = resolveVal(comp, 'acMag', 1, {});
    return `${comp.refDes} ${nodeNames[0]} ${nodeNames[1]} DC ${off} AC ${acMag} SIN(${off} ${amp} ${freq})`;
  }
};

export const AmSourceModel = AcSourceModel;
export const FmSourceModel = AcSourceModel;

export const CurrentSourceModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const i = resolveVal(ctx.comp, 'current', 0.01, ctx.params) * ctx.sourceScale;
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], i);
  },
  stampAC(ctx: AcStampContext) {
    const acMag = resolveVal(ctx.comp, 'acMag', 0, ctx.params);
    ctx.mna.stampCurrentSource(ctx.nodes[0], ctx.nodes[1], acMag, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = resolveVal(ctx.comp, 'current', 0.01, ctx.params);
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
  }
};

/** Variable Bench PSU with smooth Constant-Voltage / Constant-Current (CC/CV) foldback. */
export const BenchPsuModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const enabled = Number(ctx.comp.params.enabled ?? 1) === 1;
    if (!enabled) {
      ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], 1e-6);
      ctx.state.visual.psuMode = 'OFF';
      return true;
    }

    const vSet = Math.max(0, resolveVal(ctx.comp, 'voltage', 5, ctx.params)) * ctx.sourceScale;
    const iLimit = Math.max(1e-4, resolveVal(ctx.comp, 'currentLimit', 0.25, ctx.params));
    const rOutCv = 0.02;

    const vCur = nodeV(ctx.xPrev, ctx.nodes[0]) - nodeV(ctx.xPrev, ctx.nodes[1]);
    // Current flowing OUT of '+' into load:
    const iOutEst = (vSet - vCur) / rOutCv;

    if (iOutEst > iLimit) {
      // Constant-Current foldback: Norton current source iLimit flowing out of '+' (from '-' to '+')
      const gCc = 1e-4; // stiff high output impedance in CC mode
      ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], gCc);
      ctx.mna.stampCurrentSource(ctx.nodes[1], ctx.nodes[0], iLimit);
      ctx.state.visual.psuMode = 'CC';
      const switched = ctx.state.latch !== 2;
      ctx.state.latch = 2;
      return !switched;
    }

    // Constant-Voltage mode: Thevenin Vset behind 20mΩ
    const gCv = 1 / rOutCv;
    ctx.mna.stampConductance(ctx.nodes[0], ctx.nodes[1], gCv);
    ctx.mna.stampCurrentSource(ctx.nodes[1], ctx.nodes[0], vSet * gCv);
    ctx.state.visual.psuMode = 'CV';
    const switched = ctx.state.latch !== 1;
    ctx.state.latch = 1;
    return !switched;
  },
  stampAC(ctx: AcStampContext) {
    ctx.mna.stampAdmittance(ctx.nodes[0], ctx.nodes[1], 1 / 0.02, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const enabled = Number(ctx.comp.params.enabled ?? 1) === 1;
    const vOut = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    if (!enabled) {
      ctx.state.pinCurrents[0] = 0;
      ctx.state.pinCurrents[1] = 0;
      ctx.state.powerW = 0;
      return;
    }
    const vSet = Math.max(0, resolveVal(ctx.comp, 'voltage', 5, ctx.params));
    const iLimit = Math.max(1e-4, resolveVal(ctx.comp, 'currentLimit', 0.25, ctx.params));
    const iOut = ctx.state.latch === 2 ? iLimit - vOut * 1e-4 : (vSet - vOut) / 0.02;
    ctx.state.pinCurrents[0] = -iOut;
    ctx.state.pinCurrents[1] = iOut;
    ctx.state.powerW = Math.abs(vOut * iOut);
  }
};

/** RF Port (1-port impedance & 2-port S-parameter excitation/termination). */
export const RfPortModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 1,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const z0 = Math.max(1, resolveVal(ctx.comp, 'z0', 50, ctx.params));
    const portNum = Math.round(resolveVal(ctx.comp, 'portNum', 1, ctx.params));
    const amp = portNum === 1 ? resolveVal(ctx.comp, 'amplitude', 1, ctx.params) * ctx.sourceScale : 0;
    const freq = Math.max(1, resolveVal(ctx.comp, 'freq', 14.2e6, ctx.params));
    const v = portNum === 1 ? amp * Math.sin(2 * Math.PI * freq * ctx.time) : 0;
    const nInt = ctx.internalNodes[0];
    ctx.mna.stampVoltageSource(nInt, ctx.nodes[1], ctx.extraRows[0], v);
    ctx.mna.stampConductance(ctx.nodes[0], nInt, 1 / z0);
  },
  stampDc(ctx: StampContext) {
    const z0 = Math.max(1, resolveVal(ctx.comp, 'z0', 50, ctx.params));
    const nInt = ctx.internalNodes[0];
    ctx.mna.stampVoltageSource(nInt, ctx.nodes[1], ctx.extraRows[0], 0);
    ctx.mna.stampConductance(ctx.nodes[0], nInt, 1 / z0);
  },
  stampAC(ctx: AcStampContext) {
    const z0 = Math.max(1, resolveVal(ctx.comp, 'z0', 50, ctx.params));
    const portNum = Math.round(resolveVal(ctx.comp, 'portNum', 1, ctx.params));
    const activePort = ctx.activeRfPort ?? 1;
    const vRe = portNum === activePort ? (ctx.rfExciteMag ?? 2) : 0; // 2V behind Z0 = 1V incident wave into matched Z0!
    const nInt = ctx.internalNodes[0];
    ctx.mna.stampVoltageSource(nInt, ctx.nodes[1], ctx.extraRows[0], vRe, 0);
    ctx.mna.stampAdmittance(ctx.nodes[0], nInt, 1 / z0, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
  }
};

export const VcvsModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const g = resolveVal(ctx.comp, 'gain', 2, ctx.params);
    const [cp, cn, op, on] = ctx.nodes;
    const row = ctx.extraRows[0];
    if (op > 0) { ctx.mna.stamp(op - 1, row, 1); ctx.mna.stamp(row, op - 1, 1); }
    if (on > 0) { ctx.mna.stamp(on - 1, row, -1); ctx.mna.stamp(row, on - 1, -1); }
    if (cp > 0) ctx.mna.stamp(row, cp - 1, -g);
    if (cn > 0) ctx.mna.stamp(row, cn - 1, g);
  },
  stampAC(ctx: AcStampContext) {
    const g = resolveVal(ctx.comp, 'gain', 2, ctx.params);
    const [cp, cn, op, on] = ctx.nodes;
    const row = ctx.extraRows[0];
    if (op > 0) { ctx.mna.stamp(op - 1, row, 1, 0); ctx.mna.stamp(row, op - 1, 1, 0); }
    if (on > 0) { ctx.mna.stamp(on - 1, row, -1, 0); ctx.mna.stamp(row, on - 1, -1, 0); }
    if (cp > 0) ctx.mna.stamp(row, cp - 1, -g, 0);
    if (cn > 0) ctx.mna.stamp(row, cn - 1, g, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = 0;
    ctx.state.pinCurrents[1] = 0;
    ctx.state.pinCurrents[2] = i;
    ctx.state.pinCurrents[3] = -i;
  }
};

export const VccsModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const gm = resolveVal(ctx.comp, 'gm', 1e-3, ctx.params);
    const [cp, cn, op, on] = ctx.nodes;
    if (op > 0 && cp > 0) ctx.mna.stamp(op - 1, cp - 1, gm);
    if (op > 0 && cn > 0) ctx.mna.stamp(op - 1, cn - 1, -gm);
    if (on > 0 && cp > 0) ctx.mna.stamp(on - 1, cp - 1, -gm);
    if (on > 0 && cn > 0) ctx.mna.stamp(on - 1, cn - 1, gm);
  },
  stampAC(ctx: AcStampContext) {
    const gm = resolveVal(ctx.comp, 'gm', 1e-3, ctx.params);
    const [cp, cn, op, on] = ctx.nodes;
    if (op > 0 && cp > 0) ctx.mna.stamp(op - 1, cp - 1, gm, 0);
    if (op > 0 && cn > 0) ctx.mna.stamp(op - 1, cn - 1, -gm, 0);
    if (on > 0 && cp > 0) ctx.mna.stamp(on - 1, cp - 1, -gm, 0);
    if (on > 0 && cn > 0) ctx.mna.stamp(on - 1, cn - 1, gm, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const gm = resolveVal(ctx.comp, 'gm', 1e-3, ctx.params);
    const vCtrl = nodeV(ctx.x, ctx.nodes[0]) - nodeV(ctx.x, ctx.nodes[1]);
    const iOut = gm * vCtrl;
    ctx.state.pinCurrents[2] = iOut;
    ctx.state.pinCurrents[3] = -iOut;
  }
};

export const CcvsModel: DeviceModel = {
  extraVarCount: () => 2, // Isense, Iout
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const rm = resolveVal(ctx.comp, 'rm', 1000, ctx.params);
    const [cp, cn, op, on] = ctx.nodes;
    const [rSense, rOut] = ctx.extraRows;
    ctx.mna.stampVoltageSource(cp, cn, rSense, 0);
    if (op > 0) { ctx.mna.stamp(op - 1, rOut, 1); ctx.mna.stamp(rOut, op - 1, 1); }
    if (on > 0) { ctx.mna.stamp(on - 1, rOut, -1); ctx.mna.stamp(rOut, on - 1, -1); }
    ctx.mna.stamp(rOut, rSense, -rm);
  },
  stampAC(ctx: AcStampContext) {
    const rm = resolveVal(ctx.comp, 'rm', 1000, ctx.params);
    const [cp, cn, op, on] = ctx.nodes;
    const [rSense, rOut] = ctx.extraRows;
    ctx.mna.stampVoltageSource(cp, cn, rSense, 0, 0);
    if (op > 0) { ctx.mna.stamp(op - 1, rOut, 1, 0); ctx.mna.stamp(rOut, op - 1, 1, 0); }
    if (on > 0) { ctx.mna.stamp(on - 1, rOut, -1, 0); ctx.mna.stamp(rOut, on - 1, -1, 0); }
    ctx.mna.stamp(rOut, rSense, -rm, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const iSense = ctx.x[ctx.extraRows[0]];
    const iOut = ctx.x[ctx.extraRows[1]];
    ctx.state.pinCurrents[0] = iSense;
    ctx.state.pinCurrents[1] = -iSense;
    ctx.state.pinCurrents[2] = iOut;
    ctx.state.pinCurrents[3] = -iOut;
  }
};

export const CccsModel: DeviceModel = {
  extraVarCount: () => 1, // Isense
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear(ctx: StampContext) {
    const gain = resolveVal(ctx.comp, 'gain', 10, ctx.params);
    const [cp, cn, op, on] = ctx.nodes;
    const rSense = ctx.extraRows[0];
    ctx.mna.stampVoltageSource(cp, cn, rSense, 0);
    if (op > 0) ctx.mna.stamp(op - 1, rSense, gain);
    if (on > 0) ctx.mna.stamp(on - 1, rSense, -gain);
  },
  stampAC(ctx: AcStampContext) {
    const gain = resolveVal(ctx.comp, 'gain', 10, ctx.params);
    const [cp, cn, op, on] = ctx.nodes;
    const rSense = ctx.extraRows[0];
    ctx.mna.stampVoltageSource(cp, cn, rSense, 0, 0);
    if (op > 0) ctx.mna.stamp(op - 1, rSense, gain, 0);
    if (on > 0) ctx.mna.stamp(on - 1, rSense, -gain, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const gain = resolveVal(ctx.comp, 'gain', 10, ctx.params);
    const iSense = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = iSense;
    ctx.state.pinCurrents[1] = -iSense;
    ctx.state.pinCurrents[2] = gain * iSense;
    ctx.state.pinCurrents[3] = -gain * iSense;
  }
};

/** Frequency Sweep Generator (linear or logarithmic chirp repeating each sweepTime). */
export const SweepSourceModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const amp = resolveVal(ctx.comp, 'amplitude', 5, ctx.params);
    const fStart = Math.max(0.1, resolveVal(ctx.comp, 'fStart', 100, ctx.params));
    const fStop = Math.max(fStart, resolveVal(ctx.comp, 'fStop', 10000, ctx.params));
    const sweepTime = Math.max(1e-4, resolveVal(ctx.comp, 'sweepTime', 0.02, ctx.params));
    const isLog = Number(ctx.comp.params.logSweep ?? 1) === 1;
    const tMod = ((ctx.time % sweepTime) + sweepTime) % sweepTime;
    let phase = 0;
    if (isLog && fStop > fStart) {
      const k = Math.log(fStop / fStart) / sweepTime;
      phase = 2 * Math.PI * fStart * ((Math.exp(k * tMod) - 1) / k);
    } else {
      const slope = (fStop - fStart) / sweepTime;
      phase = 2 * Math.PI * (fStart * tMod + 0.5 * slope * tMod * tMod);
    }
    const v = ctx.time === 0 ? 0 : amp * Math.sin(phase);
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], v * ctx.sourceScale);
  },
  stampAC(ctx: AcStampContext) {
    const acMag = resolveVal(ctx.comp, 'acMag', 1, ctx.params);
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], acMag, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
  }
};

/** Deterministic White Noise Voltage Source. */
export const NoiseSourceModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const amp = resolveVal(ctx.comp, 'amplitude', 1, ctx.params);
    const offset = resolveVal(ctx.comp, 'dcOffset', 0, ctx.params);
    const seed = Math.sin(ctx.time * 1e6 * 12.9898 + 0.37) * 43758.5453;
    const noise = ctx.time === 0 ? 0 : (seed - Math.floor(seed)) * 2 - 1;
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], (offset + amp * noise) * ctx.sourceScale);
  },
  stampAC(ctx: AcStampContext) {
    const amp = resolveVal(ctx.comp, 'amplitude', 1, ctx.params);
    ctx.mna.stampVoltageSource(ctx.nodes[0], ctx.nodes[1], ctx.extraRows[0], amp, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const i = ctx.x[ctx.extraRows[0]];
    ctx.state.pinCurrents[0] = i;
    ctx.state.pinCurrents[1] = -i;
  }
};

/** Ground-Referenced RF Receiving Antenna Source (1-pin). */
export const AntennaModel: DeviceModel = {
  extraVarCount: () => 1,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear(ctx: StampContext) {
    const amp = resolveVal(ctx.comp, 'amplitude', 2, ctx.params);
    const fc = Math.max(1, resolveVal(ctx.comp, 'carrierFreq', 10000, ctx.params));
    const fm = Math.max(0.1, resolveVal(ctx.comp, 'modFreq', 400, ctx.params));
    const depth = Math.max(0, Math.min(1.5, resolveVal(ctx.comp, 'modDepth', 0.7, ctx.params)));
    const v = ctx.time === 0 ? 0 : amp * (1 + depth * Math.sin(2 * Math.PI * fm * ctx.time)) * Math.sin(2 * Math.PI * fc * ctx.time);
    ctx.mna.stampVoltageSource(ctx.nodes[0], 0, ctx.extraRows[0], v * ctx.sourceScale);
  },
  stampAC(ctx: AcStampContext) {
    const amp = resolveVal(ctx.comp, 'amplitude', 2, ctx.params);
    ctx.mna.stampVoltageSource(ctx.nodes[0], 0, ctx.extraRows[0], amp, 0);
  },
  updateHistory(ctx: HistoryUpdateContext) {
    ctx.state.pinCurrents[0] = ctx.x[ctx.extraRows[0]];
  }
};
