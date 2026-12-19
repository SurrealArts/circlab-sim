import { compileTopology } from '../compiler/topology';
import { GMIN_DEFAULT, type IntegrationMethod } from '../devices/interface';
import type { AnalysisConfig, CircuitDocument } from '../model/types';
import { DEFAULT_ANALYSIS_CONFIG } from '../model/types';
import { parseSiValue } from '../utils/si';
import { buildIslandRuntimes, type IslandRuntime } from './circuitBuilder';
import { runOpAnalysis } from './opSolver';

export interface TranResult {
  times: Float64Array;
  traces: Map<string, Float64Array>;
  componentCurrentTraces: Map<string, Float64Array>;
}

interface SlotSnapshot {
  vPrev: number;
  iPrev: number;
  vPrev2?: number;
  iPrev2?: number;
  vStage?: number;
  iStage?: number;
  vJunc1: number;
  vJunc2: number;
  latch: number;
  latch2: number;
  prevClk: number;
  prevClk2: number;
  counter: number;
  pin0: number;
}

interface RuntimeSnapshot {
  xPrev: Float64Array;
  slots: SlotSnapshot[];
}

function snapshotRuntimes(runtimes: IslandRuntime[]): RuntimeSnapshot[] {
  return runtimes.map((rt) => ({
    xPrev: new Float64Array(rt.xPrev),
    slots: rt.slots.map((s) => ({
      vPrev: s.state.vPrev,
      iPrev: s.state.iPrev,
      vPrev2: s.state.vPrev2,
      iPrev2: s.state.iPrev2,
      vStage: s.state.vStage,
      iStage: s.state.iStage,
      vJunc1: s.state.vJunc1,
      vJunc2: s.state.vJunc2,
      latch: s.state.latch,
      latch2: s.state.latch2,
      prevClk: s.state.prevClk,
      prevClk2: s.state.prevClk2,
      counter: s.state.counter,
      pin0: s.state.pinCurrents[0] ?? 0
    }))
  }));
}

function restoreRuntimes(runtimes: IslandRuntime[], snaps: RuntimeSnapshot[]): void {
  runtimes.forEach((rt, ri) => {
    const rs = snaps[ri];
    rt.xPrev.set(rs.xPrev);
    rt.slots.forEach((s, si) => {
      const ss = rs.slots[si];
      s.state.vPrev = ss.vPrev;
      s.state.iPrev = ss.iPrev;
      s.state.vPrev2 = ss.vPrev2;
      s.state.iPrev2 = ss.iPrev2;
      s.state.vStage = ss.vStage;
      s.state.iStage = ss.iStage;
      s.state.vJunc1 = ss.vJunc1;
      s.state.vJunc2 = ss.vJunc2;
      s.state.latch = ss.latch;
      s.state.latch2 = ss.latch2;
      s.state.prevClk = ss.prevClk;
      s.state.prevClk2 = ss.prevClk2;
      s.state.counter = ss.counter;
      if (s.state.pinCurrents.length > 0) s.state.pinCurrents[0] = ss.pin0;
    });
  });
}

function solveRtStep(
  rt: IslandRuntime,
  method: IntegrationMethod,
  dt: number,
  time: number,
  params: Record<string, number>
): boolean {
  const { mna, x, xPrev, slots } = rt;
  const maxIter = rt.isNonlinear ? 50 : 1;

  for (let iter = 0; iter < maxIter; iter++) {
    mna.clear();
    for (const ln of rt.localBleedNodes) mna.stampConductance(ln, 0, 1e-8);
    const gmin = iter > 25 ? Math.min(1e-2, Math.pow(10, -10 + (iter - 25) * 0.4)) : GMIN_DEFAULT;
    for (let ln = 1; ln <= rt.localNodeCount; ln++) mna.stampConductance(ln, 0, gmin);

    for (const slot of slots) {
      slot.model.stampLinear?.({
        mna,
        nodes: slot.localNodes,
        extraRows: slot.extraRows,
        internalNodes: slot.internalNodes,
        comp: slot.comp,
        state: slot.state,
        params,
        time,
        sourceScale: 1,
        gmin
      });
      slot.model.stampTransient?.(
        {
          mna,
          nodes: slot.localNodes,
          extraRows: slot.extraRows,
          internalNodes: slot.internalNodes,
          comp: slot.comp,
          state: slot.state,
          params,
          time,
          sourceScale: 1,
          gmin
        },
        method,
        dt
      );
    }

    let nlOk = true;
    for (const slot of slots) {
      if (slot.model.stampNonlinear) {
        const ok = slot.model.stampNonlinear({
          mna,
          nodes: slot.localNodes,
          extraRows: slot.extraRows,
          internalNodes: slot.internalNodes,
          comp: slot.comp,
          state: slot.state,
          params,
          time,
          sourceScale: 1,
          gmin,
          xPrev,
          dt,
          isDc: false,
          converged: true,
          reltol: 1e-3,
          vntol: 1e-5,
          abstol: 1e-10
        });
        if (!ok) nlOk = false;
      }
    }

    if (!mna.factor()) return false;
    mna.solve(x);

    let maxDiff = 0;
    for (let i = 0; i < rt.localNodeCount; i++) {
      const diff = Math.abs(x[i] - xPrev[i]);
      const tol = 1e-3 * Math.max(Math.abs(x[i]), Math.abs(xPrev[i])) + 1e-5;
      if (diff > tol) maxDiff = Math.max(maxDiff, diff);
      xPrev[i] = x[i];
    }
    for (let i = rt.localNodeCount; i < rt.totalVars; i++) xPrev[i] = x[i];

    if (!rt.isNonlinear || (nlOk && maxDiff === 0 && iter >= 1)) return true;
  }
  return false;
}

/**
 * Precision `.tran` solver using composite L-stable 2nd-order TR-BDF2
 * ($\gamma = 2 - \sqrt{2}$) with adaptive timestep and digital edge breakpoints.
 */
export function runTranAnalysis(
  doc: CircuitDocument,
  cfgOverride: Partial<AnalysisConfig> = {},
  traceNets?: string[],
  isCancelled?: () => boolean
): TranResult {
  const cfg: AnalysisConfig = { ...DEFAULT_ANALYSIS_CONFIG, ...doc.analysis, ...cfgOverride };
  const compiled = compileTopology(doc);
  const params = doc.params ?? {};

  const hasExplicitIc = compiled.flatDoc.components.some(
    (c) =>
      ((c.type === 'capacitor' || c.type === 'polCapacitor') && c.params.initialV !== undefined) ||
      (c.type === 'inductor' && c.params.initialI !== undefined)
  );

  let runtimes: IslandRuntime[];
  let initialNodeVoltages: Map<string, number> | null = null;
  let initialCompCurrents: Map<string, number> | null = null;

  if (!cfg.tranUic && !hasExplicitIc) {
    const op = runOpAnalysis(compiled, doc);
    runtimes = op.runtimes;
    initialNodeVoltages = op.nodeVoltagesByName;
    initialCompCurrents = new Map<string, number>();
    for (const c of compiled.flatDoc.components) {
      initialCompCurrents.set(c.refDes, op.componentCurrents.get(c.id) ?? 0);
    }
  } else {
    runtimes = buildIslandRuntimes(compiled, doc);
    for (const rt of runtimes) {
      for (const slot of rt.slots) {
        if (slot.comp.type === 'capacitor' || slot.comp.type === 'polCapacitor') {
          slot.state.vPrev = parseSiValue(slot.comp.params.initialV, params) ?? 0;
        } else if (slot.comp.type === 'inductor') {
          slot.state.iPrev = parseSiValue(slot.comp.params.initialI, params) ?? 0;
        }
      }
    }
  }

  const tStop = Math.max(1e-7, cfg.tranStop);
  let dt = Math.max(1e-9, Math.min(cfg.tranMaxStep, tStop / 50));
  const minDt = Math.max(1e-11, dt * 1e-4);
  const maxDt = Math.max(dt, cfg.tranMaxStep);
  const gamma = 2 - Math.SQRT2;

  const targetNets = traceNets && traceNets.length > 0
    ? traceNets
    : compiled.nodeNames.filter((n) => n !== 'GND').slice(0, 6);

  const timesList: number[] = [0];
  const traceLists = new Map<string, number[]>(
    targetNets.map((n) => [n, [initialNodeVoltages?.get(n) ?? 0]])
  );
  const compILists = new Map<string, number[]>(
    compiled.flatDoc.components.slice(0, 12).map((c) => [c.refDes, [initialCompCurrents?.get(c.refDes) ?? 0]])
  );

  let t = 0;
  let guard = 0;
  const maxSteps = 12000;

  while (t < tStop - 1e-12 && guard++ < maxSteps) {
    if (isCancelled?.()) break;
    const stepDt = Math.min(dt, tStop - t);
    const tMid = t + gamma * stepDt;
    const tNext = t + stepDt;
    const stepSnap = snapshotRuntimes(runtimes);

    let allOk = true;
    for (const rt of runtimes) {
      if (rt.totalVars === 0) continue;
      // Stage 1: Trapezoidal to t + gamma * dt
      if (!solveRtStep(rt, 'trbdf2_s1', stepDt, tMid, params)) {
        allOk = false;
        break;
      }
      for (const slot of rt.slots) {
        slot.model.updateHistory({
          nodes: slot.localNodes,
          extraRows: slot.extraRows,
          internalNodes: slot.internalNodes,
          comp: slot.comp,
          state: slot.state,
          params,
          x: rt.x,
          dt: stepDt,
          method: 'trbdf2_s1',
          time: tMid
        });
      }
      // Stage 2: BDF2 to t + dt
      if (!solveRtStep(rt, 'trbdf2_s2', stepDt, tNext, params)) {
        allOk = false;
        break;
      }
      for (const slot of rt.slots) {
        slot.model.updateHistory({
          nodes: slot.localNodes,
          extraRows: slot.extraRows,
          internalNodes: slot.internalNodes,
          comp: slot.comp,
          state: slot.state,
          params,
          x: rt.x,
          dt: stepDt,
          method: 'trbdf2_s2',
          time: tNext
        });
      }
      if (rt.hasDigital) {
        for (const slot of rt.slots) {
          slot.model.stepDigital?.({
            nodes: slot.localNodes,
            comp: slot.comp,
            state: slot.state,
            x: rt.x,
            time: tNext,
            dt: stepDt
          });
        }
      }
    }

    if (!allOk && dt > minDt * 2) {
      restoreRuntimes(runtimes, stepSnap);
      dt = Math.max(minDt, dt * 0.5);
      continue;
    }

    t = tNext;
    dt = Math.min(maxDt, dt * 1.25);

    timesList.push(t);
    for (const net of targetNets) {
      const gn = compiled.nodeNames.indexOf(net);
      let v = 0;
      if (gn > 0) {
        for (const rt of runtimes) {
          const ln = rt.island.localNodeMap.get(gn);
          if (ln && ln > 0) {
            v = rt.x[ln - 1];
            break;
          }
        }
      }
      traceLists.get(net)!.push(v);
    }
    for (const rt of runtimes) {
      for (const slot of rt.slots) {
        const arr = compILists.get(slot.comp.refDes);
        if (arr) arr.push(slot.state.pinCurrents[0] ?? 0);
      }
    }
  }

  const traces = new Map<string, Float64Array>();
  for (const [k, arr] of traceLists) traces.set(k, Float64Array.from(arr));
  const componentCurrentTraces = new Map<string, Float64Array>();
  for (const [k, arr] of compILists) componentCurrentTraces.set(k, Float64Array.from(arr));

  return {
    times: Float64Array.from(timesList),
    traces,
    componentCurrentTraces
  };
}
