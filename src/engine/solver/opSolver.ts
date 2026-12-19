import type { CompiledCircuit } from '../compiler/topology';
import { GMIN_DEFAULT, nodeV } from '../devices/interface';
import { parseSiValue } from '../utils/si';
import type { CircuitDocument } from '../model/types';
import { buildIslandRuntimes, type IslandRuntime } from './circuitBuilder';

export interface OpResult {
  converged: boolean;
  stageUsed: 'linear' | 'direct-nr' | 'gmin-stepping' | 'source-stepping' | 'ptc' | 'failed';
  /** 1-based global node voltages (index 0 = 0V GND) */
  nodeVoltages: Float64Array;
  nodeVoltagesByName: Map<string, number>;
  componentCurrents: Map<string, number>;
  componentPowers: Map<string, number>;
  pinCurrents: Map<string, number>;
  componentRegions: Map<string, string>;
  /** Saved per-island solution vectors (keyed by island.id) for .ac/.noise linearization */
  islandSolutions: Float64Array[];
  runtimes: IslandRuntime[];
}

function solveDcNrLoop(
  rt: IslandRuntime,
  params: Record<string, number>,
  sourceScale: number,
  gmin: number,
  maxIters = 60,
  ptcCapG = 0
): boolean {
  const { mna, x, xPrev, slots } = rt;
  if (rt.totalVars === 0) return true;

  for (let iter = 0; iter < maxIters; iter++) {
    mna.clear();

    for (const ln of rt.localBleedNodes) {
      mna.stampConductance(ln, 0, 1e-8);
    }
    if (gmin > 0) {
      for (let ln = 1; ln <= rt.localNodeCount; ln++) {
        mna.stampConductance(ln, 0, gmin);
      }
    }
    if (ptcCapG > 0) {
      for (let ln = 1; ln <= rt.localNodeCount; ln++) {
        mna.stampConductance(ln, 0, ptcCapG);
        mna.stampCurrentSource(ln, 0, -ptcCapG * nodeV(xPrev, ln));
      }
    }

    for (const slot of slots) {
      slot.model.stampLinear?.({
        mna,
        nodes: slot.localNodes,
        extraRows: slot.extraRows,
        internalNodes: slot.internalNodes,
        comp: slot.comp,
        state: slot.state,
        params,
        time: 0,
        sourceScale,
        gmin,
        isDc: true
      });
      slot.model.stampDc?.({
        mna,
        nodes: slot.localNodes,
        extraRows: slot.extraRows,
        internalNodes: slot.internalNodes,
        comp: slot.comp,
        state: slot.state,
        params,
        time: 0,
        sourceScale,
        gmin,
        isDc: true
      });
    }

    let nlConverged = true;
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
          time: 0,
          sourceScale,
          gmin,
          xPrev,
          dt: 0,
          isDc: true,
          converged: true,
          reltol: 1e-3,
          vntol: 1e-6,
          abstol: 1e-12
        });
        if (!ok) nlConverged = false;
      }
    }

    if (!mna.factor()) return false;
    mna.solve(x);

    // Check global voltage convergence
    let maxDiff = 0;
    for (let i = 0; i < rt.localNodeCount; i++) {
      const diff = Math.abs(x[i] - xPrev[i]);
      const tol = 1e-3 * Math.max(Math.abs(x[i]), Math.abs(xPrev[i])) + 1e-6;
      if (diff > tol) maxDiff = Math.max(maxDiff, diff);
      xPrev[i] = x[i];
    }
    for (let i = rt.localNodeCount; i < rt.totalVars; i++) {
      xPrev[i] = x[i];
    }

    if (!rt.isNonlinear) return true;
    if (nlConverged && maxDiff === 0 && iter >= 1) return true;
  }
  return false;
}

function saveSlotStates(rt: IslandRuntime): Array<{ v1: number; v2: number; latch: number }> {
  return rt.slots.map((s) => ({ v1: s.state.vJunc1, v2: s.state.vJunc2, latch: s.state.latch }));
}

function restoreSlotStates(rt: IslandRuntime, snap: Array<{ v1: number; v2: number; latch: number }>): void {
  rt.slots.forEach((s, i) => {
    s.state.vJunc1 = snap[i].v1;
    s.state.vJunc2 = snap[i].v2;
    s.state.latch = snap[i].latch;
  });
}

/**
 * Solves DC Operating Point (`.op`) using a 4-stage homotopy ladder:
 * 1. Direct Newton-Raphson
 * 2. Gmin stepping (1e-2 -> 1e-12 S)
 * 3. Source stepping (0 -> 1)
 * 4. Pseudo-Transient Continuation (PTC)
 * Also settles mixed-signal digital blocks cleanly (bounded loop).
 */
export function runOpAnalysis(
  compiled: CompiledCircuit,
  doc: CircuitDocument,
  sourceScaleOverride = 1
): OpResult {
  const runtimes = buildIslandRuntimes(compiled, doc);
  const params = doc.params ?? {};
  let overallConverged = true;
  let stageUsed: OpResult['stageUsed'] = 'linear';

  for (const rt of runtimes) {
    if (rt.totalVars === 0) continue;

    // Initialize capacitor initialV if present
    for (const slot of rt.slots) {
      if (slot.comp.type === 'capacitor' || slot.comp.type === 'polCapacitor') {
        const v0 = parseSiValue(slot.comp.params.initialV, params) ?? 0;
        slot.state.vPrev = v0;
      }
    }

    const settleIsland = (): boolean => {
      // Stage 1: Direct NR
      if (solveDcNrLoop(rt, params, sourceScaleOverride, GMIN_DEFAULT, 60)) {
        if (rt.isNonlinear && stageUsed === 'linear') stageUsed = 'direct-nr';
        return true;
      }

      // Stage 2: Gmin stepping
      const snapX = new Float64Array(rt.xPrev);
      const snapS = saveSlotStates(rt);
      rt.xPrev.fill(0);
      let gminOk = true;
      for (let exp = -2; exp >= -12; exp -= 2) {
        const g = Math.pow(10, exp);
        if (!solveDcNrLoop(rt, params, sourceScaleOverride, g, 40)) {
          gminOk = false;
          break;
        }
      }
      if (gminOk && solveDcNrLoop(rt, params, sourceScaleOverride, GMIN_DEFAULT, 40)) {
        stageUsed = 'gmin-stepping';
        return true;
      }

      // Stage 3: Source stepping
      rt.xPrev.fill(0);
      restoreSlotStates(rt, snapS);
      let lam = 0;
      let dLam = 0.2;
      let srcOk = true;
      let guard = 0;
      while (lam < 1 - 1e-9 && guard++ < 60) {
        const nextLam = Math.min(1, lam + dLam);
        const saveX = new Float64Array(rt.xPrev);
        const saveS = saveSlotStates(rt);
        if (solveDcNrLoop(rt, params, sourceScaleOverride * nextLam, 1e-9, 35)) {
          lam = nextLam;
          dLam = Math.min(0.4, dLam * 1.5);
        } else {
          rt.xPrev.set(saveX);
          restoreSlotStates(rt, saveS);
          dLam *= 0.5;
          if (dLam < 1e-4) {
            srcOk = false;
            break;
          }
        }
      }
      if (srcOk && solveDcNrLoop(rt, params, sourceScaleOverride, GMIN_DEFAULT, 40)) {
        stageUsed = 'source-stepping';
        return true;
      }

      // Stage 4: Pseudo-Transient Continuation (PTC)
      rt.xPrev.set(snapX);
      restoreSlotStates(rt, snapS);
      let ptcOk = false;
      for (let step = 0; step < 50; step++) {
        if (!solveDcNrLoop(rt, params, sourceScaleOverride, 1e-9, 30, 1e-3)) break;
        ptcOk = true;
      }
      if (ptcOk && solveDcNrLoop(rt, params, sourceScaleOverride, GMIN_DEFAULT, 50)) {
        stageUsed = 'ptc';
        return true;
      }
      return false;
    };

    let converged = settleIsland();
    // Mixed-signal digital settling (max 16 delta iterations for combinational/DC init)
    if (converged && rt.hasDigital) {
      for (let d = 0; d < 16; d++) {
        let changed = false;
        for (const slot of rt.slots) {
          if (slot.model.stepDigital?.({
            nodes: slot.localNodes,
            comp: slot.comp,
            state: slot.state,
            x: rt.x,
            time: 0,
            dt: 1e-6
          })) {
            changed = true;
          }
        }
        if (!changed) break;
        converged = settleIsland();
        if (!converged) break;
      }
    }

    if (!converged) {
      overallConverged = false;
      stageUsed = 'failed';
    }

    // Populate DC history & currents
    for (const slot of rt.slots) {
      slot.model.updateHistory({
        nodes: slot.localNodes,
        extraRows: slot.extraRows,
        internalNodes: slot.internalNodes,
        comp: slot.comp,
        state: slot.state,
        params,
        x: rt.x,
        dt: 0,
        method: 'be',
        time: 0
      });
    }
  }

  const nodeVoltages = new Float64Array(compiled.nodeCount + 1);
  const componentCurrents = new Map<string, number>();
  const componentPowers = new Map<string, number>();
  const pinCurrents = new Map<string, number>();
  const componentRegions = new Map<string, string>();
  const islandSolutions: Float64Array[] = [];

  for (const rt of runtimes) {
    islandSolutions.push(new Float64Array(rt.x));
    for (const gn of rt.island.globalNodeIds) {
      const ln = rt.island.localNodeMap.get(gn) ?? 0;
      nodeVoltages[gn] = ln > 0 ? rt.x[ln - 1] : 0;
    }
    for (const slot of rt.slots) {
      let maxAbsI = 0;
      slot.pins.forEach((p, idx) => {
        const cur = slot.state.pinCurrents[idx] ?? 0;
        pinCurrents.set(`${slot.comp.id}:${p.id}`, cur);
        if (Math.abs(cur) > Math.abs(maxAbsI)) maxAbsI = cur;
      });
      componentCurrents.set(slot.comp.id, slot.state.pinCurrents[0] ?? maxAbsI);
      componentPowers.set(slot.comp.id, slot.state.powerW);
      if (slot.state.region) componentRegions.set(slot.comp.id, slot.state.region);
    }
  }

  const nodeVoltagesByName = new Map<string, number>();
  compiled.nodeNames.forEach((name, idx) => {
    nodeVoltagesByName.set(name, nodeVoltages[idx] ?? 0);
  });

  return {
    converged: overallConverged,
    stageUsed,
    nodeVoltages,
    nodeVoltagesByName,
    componentCurrents,
    componentPowers,
    pinCurrents,
    componentRegions,
    islandSolutions,
    runtimes
  };
}
