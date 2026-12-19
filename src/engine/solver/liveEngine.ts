import { compileTopology, computeWireCurrents, type CompiledCircuit } from '../compiler/topology';
import { GMIN_DEFAULT, type IntegrationMethod, nodeV } from '../devices/interface';
import type { CircuitDocument, ProbeDef } from '../model/types';
import { parseSiValue } from '../utils/si';
import { SimStore } from '../../store/simStore';
import { buildIslandRuntimes, type IslandRuntime } from './circuitBuilder';
import { runOpAnalysis } from './opSolver';

/**
 * Real-time 60fps interactive circuit engine.
 * Runs Trapezoidal integration with an automatic 2-step Backward Euler damper
 * after switch toggles or digital edges, obeying an 8 ms/frame CPU budget.
 */
export class LiveSimEngine {
  readonly store = new SimStore();
  private doc!: CircuitDocument;
  private compiled!: CompiledCircuit;
  private runtimes: IslandRuntime[] = [];
  private baseDt = 2e-5;
  private curDt = 2e-5;
  private minDt = 1e-9;
  private goodSteps = 0;
  private beDamperSteps = 0;
  private stepsPerFrame = 24;

  getCompiled(): CompiledCircuit | undefined {
    return this.compiled;
  }

  loadCircuit(doc: CircuitDocument, solveInitialDc = true): void {
    this.doc = structuredClone(doc);
    this.compiled = compileTopology(this.doc);
    this.store.resize(this.compiled.nodeCount, this.compiled.wireSegments.length);
    this.store.nodeNames = [...this.compiled.nodeNames];
    this.store.simTime = 0;
    this.store.stepCount = 0;
    this.store.converged = true;
    this.store.stopTriggered = false;
    this.store.circuitGeneration++;
    this.store.clearScope();
    this.syncProbeMeta();

    this.curDt = this.baseDt;
    this.beDamperSteps = 2;
    this.goodSteps = 0;

    if (solveInitialDc) {
      const op = runOpAnalysis(this.compiled, this.doc);
      this.runtimes = op.runtimes;
      this.store.nodeVoltages.set(op.nodeVoltages);
      this.store.converged = op.converged;
      this.syncStoreFromRuntimes(0);
    } else {
      this.runtimes = buildIslandRuntimes(this.compiled, this.doc);
      for (const rt of this.runtimes) {
        for (const slot of rt.slots) {
          if (slot.comp.type === 'capacitor' || slot.comp.type === 'polCapacitor') {
            slot.state.vPrev = parseSiValue(slot.comp.params.initialV, this.doc.params) ?? 0;
          }
        }
      }
      this.syncStoreFromRuntimes(0);
    }
  }

  /** Updates active probes without reloading circuit topology or clearing simulation state. */
  setProbes(probes: ProbeDef[]): void {
    if (!this.doc) return;
    this.doc.probes = structuredClone(probes);
    this.syncProbeMeta();
  }

  clearStopTriggers(): void {
    for (const rt of this.runtimes) {
      for (const slot of rt.slots) {
        if (slot.comp.type === 'stopTrigger') {
          slot.state.latch = 0;
          slot.state.visual.operatingRegion = 'ARMED';
          this.store.visualStates.set(slot.comp.id, { ...slot.state.visual });
        }
      }
    }
    this.store.stopTriggered = false;
  }

  private syncProbeMeta(): void {
    this.store.scopeChannelActive = [false, false, false, false];
    this.store.scopeChannelLabels = ['CH1', 'CH2', 'CH3', 'CH4'];
    this.store.scopeChannelUnits = ['V', 'V', 'V', 'V'];
    for (const p of this.doc.probes) {
      const idx = p.channel - 1;
      if (idx >= 0 && idx < 4) {
        this.store.scopeChannelActive[idx] = true;
        this.store.scopeChannelLabels[idx] = p.label ?? p.targetA;
        this.store.scopeChannelUnits[idx] = p.kind === 'current' ? 'A' : p.kind === 'power' ? 'W' : 'V';
      }
    }
  }

  setTimeStep(dt: number): void {
    this.baseDt = Math.max(1e-9, Math.min(1e-2, dt));
    this.curDt = this.baseDt;
    this.store.currentDt = this.curDt;
    for (const rt of this.runtimes) rt.linearFactored = false;
  }

  /**
   * Controls simulation time speed relative to real wall-clock time (simulated seconds per real second).
   */
  setSimRate(simSecPerRealSec: number): void {
    const rate = Math.max(1e-6, Math.min(10, simSecPerRealSec));
    const targetFrameSim = rate / 60;
    let steps = 24;
    if (targetFrameSim / steps < 1e-6) {
      steps = Math.max(1, Math.min(24, Math.ceil(targetFrameSim / 2e-6)));
    } else if (targetFrameSim / steps > 1.5e-4) {
      steps = Math.min(64, Math.ceil(targetFrameSim / 1.5e-4));
    }
    this.stepsPerFrame = steps;
    this.setTimeStep(targetFrameSim / steps);
  }

  /** Advances simulation paced to real wall-clock elapsed seconds (clamped to <=50ms per frame). */
  stepRealTime(elapsedRealSec: number, budgetMs = 8): void {
    if (!this.store.running || !this.compiled) return;
    const clampedReal = Math.max(0, Math.min(0.05, elapsedRealSec));
    const targetSteps = Math.max(1, Math.min(96, Math.round(this.stepsPerFrame * clampedReal * 60)));
    this.stepFrame(targetSteps, budgetMs);
  }

  toggleInteractive(compId: string): void {
    const comp = this.doc.components.find((c) => c.id === compId);
    if (!comp) return;
    if (comp.type === 'spst') {
      comp.params.closed = Number(comp.params.closed ?? 0) === 1 ? 0 : 1;
    } else if (comp.type === 'spdt' || comp.type === 'dpdt' || comp.type === 'mbbSwitch') {
      comp.params.position = Number(comp.params.position ?? 0) === 1 ? 0 : 1;
    } else if (comp.type === 'crossSwitch') {
      comp.params.crossed = Number(comp.params.crossed ?? 0) === 1 ? 0 : 1;
    } else if (comp.type === 'logicInput') {
      comp.params.state = Number(comp.params.state ?? 0) === 1 ? 0 : 1;
    }
    this.onComponentMutated(compId, comp.params);
  }

  setParam(compId: string, key: string, value: number | string): void {
    const comp = this.doc.components.find((c) => c.id === compId);
    if (!comp) return;
    comp.params[key] = value;
    this.onComponentMutated(compId, { [key]: value });
  }

  private onComponentMutated(compId: string, updated: Record<string, number | string>): void {
    for (const rt of this.runtimes) {
      let touched = false;
      for (const slot of rt.slots) {
        if (slot.comp.id === compId || slot.comp.id.endsWith(`:${compId}`)) {
          Object.assign(slot.comp.params, updated);
          touched = true;
        }
      }
      if (touched) rt.linearFactored = false;
    }
    this.beDamperSteps = 2;
  }

  resetBlownParts(): void {
    for (const rt of this.runtimes) {
      for (const slot of rt.slots) {
        slot.state.blown = false;
        slot.state.energyOverload = 0;
        slot.state.visual.blown = false;
      }
      rt.linearFactored = false;
    }
    this.beDamperSteps = 2;
  }

  reset(): void {
    this.loadCircuit(this.doc, true);
  }

  getNodeVoltageByName(name: string): number {
    const idx = this.compiled.nodeNames.indexOf(name);
    return idx >= 0 ? (this.store.nodeVoltages[idx] ?? 0) : 0;
  }

  /** Executes as many substeps as fit inside `budgetMs` (default 8ms) up to `targetSteps`. */
  stepFrame(targetSteps = this.stepsPerFrame, budgetMs = 8): void {
    if (!this.store.running || !this.compiled) return;
    const t0 = performance.now();
    let done = 0;
    while (done < targetSteps && this.store.running) {
      this.stepOne(this.curDt);
      done++;
      if ((done & 7) === 0 && performance.now() - t0 >= budgetMs) break;
    }
    this.store.lastFrameSimMs = performance.now() - t0;
    this.syncStoreFromRuntimes(done * this.curDt);
  }

  advanceSteps(steps: number, dt = this.baseDt): void {
    this.curDt = dt;
    for (let i = 0; i < steps; i++) {
      this.stepOne(this.curDt);
    }
    this.syncStoreFromRuntimes(steps * this.curDt);
  }

  advanceToTime(targetTime: number, dt = this.baseDt): void {
    this.curDt = dt;
    let guard = 0;
    while (this.store.simTime < targetTime - 1e-12 && guard++ < 200000) {
      const stepDt = Math.min(this.curDt, targetTime - this.store.simTime);
      this.stepOne(stepDt);
    }
    this.syncStoreFromRuntimes(dt);
  }

  private stepOne(dt: number): void {
    this.store.currentDt = dt;
    const method: IntegrationMethod = this.beDamperSteps > 0 ? 'be' : 'trap';
    const nextTime = this.store.simTime + dt;
    const params = this.doc.params ?? {};

    // First pass: solve every island before committing history/digital state so retries stay atomic
    let allConverged = true;
    for (const rt of this.runtimes) {
      if (rt.totalVars === 0) continue;
      let stepAccepted = false;

      // Linear time-invariant static cache check (no AC/AM/FM/clock/RF sources / nonlinear / dynamic / digital)
      const hasTimeVaryingSource = rt.slots.some(
        (s) =>
          s.comp.type === 'acSource' ||
          s.comp.type === 'amSource' ||
          s.comp.type === 'fmSource' ||
          s.comp.type === 'clock' ||
          s.comp.type === 'rfPort' ||
          s.comp.type === 'relay'
      );

      if (!rt.isNonlinear && !rt.isDynamic && !rt.hasDigital && !hasTimeVaryingSource && rt.linearFactored && rt.cachedMethod === method && rt.cachedDt === dt) {
        rt.mna.restoreRhsOnly();
        rt.mna.solve(rt.x);
        rt.xPrev.set(rt.x);
        stepAccepted = true;
      }

      if (!stepAccepted) {
        const ok = this.solveIslandStep(rt, method, dt, nextTime, params);
        if (!ok && this.curDt > this.minDt * 2) {
          this.curDt = Math.max(this.minDt, this.curDt * 0.5);
          this.goodSteps = 0;
          this.beDamperSteps = Math.max(this.beDamperSteps, 1);
          return;
        }
        if (ok && !rt.isNonlinear && !rt.isDynamic && !rt.hasDigital && !hasTimeVaryingSource) {
          rt.mna.snapshotLinear();
          rt.linearFactored = true;
          rt.cachedMethod = method;
          rt.cachedDt = dt;
        }
        if (!ok) allConverged = false;
      }
    }
    this.store.converged = allConverged;

    // Second pass: commit histories, digital transitions, and check stopTrigger latches
    let trippedNow = false;
    for (const rt of this.runtimes) {
      if (rt.totalVars === 0) continue;
      for (const slot of rt.slots) {
        const prevLatch = slot.state.latch;
        slot.model.updateHistory({
          nodes: slot.localNodes,
          extraRows: slot.extraRows,
          internalNodes: slot.internalNodes,
          comp: slot.comp,
          state: slot.state,
          params,
          x: rt.x,
          dt,
          method,
          time: nextTime
        });
        if (slot.comp.type === 'stopTrigger' && prevLatch === 0 && slot.state.latch === 1) {
          trippedNow = true;
        }
      }

      // Step event-driven digital logic after analog solve
      if (rt.hasDigital) {
        let anyDigChanged = false;
        for (const slot of rt.slots) {
          if (slot.model.stepDigital?.({
            nodes: slot.localNodes,
            comp: slot.comp,
            state: slot.state,
            x: rt.x,
            time: nextTime,
            dt
          })) {
            anyDigChanged = true;
          }
        }
        if (anyDigChanged) {
          this.beDamperSteps = Math.max(this.beDamperSteps, 2);
        }
      }
    }

    if (this.beDamperSteps > 0) this.beDamperSteps--;
    this.store.simTime = nextTime;
    this.store.stepCount++;

    // Sample probes into oscilloscope & audio ring buffers
    this.sampleStepOutputs(dt);

    if (trippedNow) {
      this.store.stopTriggered = true;
      this.store.running = false;
    }

    if (this.goodSteps >= 3 && this.curDt < this.baseDt) {
      this.curDt = Math.min(this.baseDt, this.curDt * 2);
      this.goodSteps = 0;
    }
  }

  private solveIslandStep(
    rt: IslandRuntime,
    method: IntegrationMethod,
    dt: number,
    time: number,
    params: Record<string, number>
  ): boolean {
    const { mna, x, xPrev, slots } = rt;
    const maxIter = rt.isNonlinear ? 45 : 1;

    for (let iter = 0; iter < maxIter; iter++) {
      mna.clear();
      for (const ln of rt.localBleedNodes) mna.stampConductance(ln, 0, 1e-8);

      // Dynamic gmin rescue if NR struggles past 20 iterations
      const gmin = iter > 20 ? Math.min(1e-2, Math.pow(10, -10 + (iter - 20) * 0.4)) : GMIN_DEFAULT;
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

      if (!rt.isNonlinear || (nlOk && maxDiff === 0 && iter >= 1)) {
        if (iter < 4) this.goodSteps++;
        else this.goodSteps = 0;
        return true;
      }
    }
    return false;
  }

  private sampleStepOutputs(dt: number): void {
    // Update node voltages fast from runtimes before reading probes
    for (const rt of this.runtimes) {
      for (const gn of rt.island.globalNodeIds) {
        const ln = rt.island.localNodeMap.get(gn) ?? 0;
        this.store.nodeVoltages[gn] = ln > 0 ? rt.x[ln - 1] : 0;
      }
    }

    const chVals: [number, number, number, number] = [0, 0, 0, 0];
    for (const probe of this.doc.probes) {
      const idx = probe.channel - 1;
      if (idx < 0 || idx >= 4) continue;
      chVals[idx] = this.evalProbeValue(probe);
    }
    this.store.pushScopeSample(chVals[0], chVals[1], chVals[2], chVals[3], dt, this.store.simTime);

    // Sample DMM rolling buffer for True RMS / DC Avg / Vpp
    const va = this.store.nodeVoltages[this.store.dmmNodeA] ?? 0;
    const vb = this.store.nodeVoltages[this.store.dmmNodeB] ?? 0;
    this.store.pushDmmSample(va - vb);

    // Sample up to 16 non-ground nodes for Logic Analyzer
    const lPtr = this.store.logicWritePtr;
    const maxLog = Math.min(16, this.store.nodeVoltages.length - 1);
    const lThresh = this.store.logicThresholdV;
    for (let ch = 0; ch < maxLog; ch++) {
      this.store.logicBuffers[ch][lPtr] = this.store.nodeVoltages[ch + 1] >= lThresh ? 1 : 0;
    }
    this.store.logicWritePtr = (lPtr + 1) % this.store.logicSize;
    this.store.logicSampleCount = Math.min(this.store.logicSize, this.store.logicSampleCount + 1);

    // Speaker audio sample
    for (const rt of this.runtimes) {
      for (const slot of rt.slots) {
        if (slot.comp.type === 'speaker' && Number(slot.comp.params.muted ?? 0) !== 1) {
          this.store.pushAudioSample(slot.state.vPrev);
        }
      }
    }
  }

  private findSlotByTarget(target: string) {
    for (const rt of this.runtimes) {
      for (const slot of rt.slots) {
        if (slot.comp.id === target || slot.comp.refDes === target) return slot;
      }
    }
    return null;
  }

  private evalProbeValue(probe: ProbeDef): number {
    if (probe.kind === 'voltage') {
      return this.getNodeVoltageByName(probe.targetA);
    }
    if (probe.kind === 'diff') {
      return this.getNodeVoltageByName(probe.targetA) - this.getNodeVoltageByName(probe.targetB ?? 'GND');
    }
    if (probe.kind === 'current') {
      const slot = this.findSlotByTarget(probe.targetA);
      return slot ? (slot.state.pinCurrents[0] ?? 0) : (this.store.componentCurrents.get(probe.targetA) ?? 0);
    }
    if (probe.kind === 'power') {
      const slot = this.findSlotByTarget(probe.targetA);
      return slot ? slot.state.powerW : (this.store.componentPowers.get(probe.targetA) ?? 0);
    }
    return 0;
  }

  private syncStoreFromRuntimes(elapsedFrameDt: number): void {
    for (const rt of this.runtimes) {
      for (const gn of rt.island.globalNodeIds) {
        const ln = rt.island.localNodeMap.get(gn) ?? 0;
        this.store.nodeVoltages[gn] = ln > 0 ? rt.x[ln - 1] : 0;
      }
      for (const slot of rt.slots) {
        slot.pins.forEach((p, idx) => {
          this.store.pinCurrents.set(`${slot.comp.id}:${p.id}`, slot.state.pinCurrents[idx] ?? 0);
        });
        this.store.componentCurrents.set(slot.comp.id, slot.state.pinCurrents[0] ?? 0);
        this.store.componentPowers.set(slot.comp.id, slot.state.powerW);
        this.store.visualStates.set(slot.comp.id, { ...slot.state.visual });
      }
    }

    computeWireCurrents(this.compiled, this.store.pinCurrents, this.store.wireCurrents);

    // Advance log-compressed current dot phases (with anti-aliasing speed clamp)
    const spacing = 16;
    const stepScale = Math.max(0.016, elapsedFrameDt * 60);
    for (let i = 0; i < this.store.wireCurrents.length; i++) {
      const cur = this.store.wireCurrents[i];
      if (Math.abs(cur) < 1e-7) continue;
      const speed = Math.sign(cur) * Math.min(5.5, 2.2 * Math.log1p(Math.abs(cur) / 1e-4));
      this.store.wireDotPhases[i] =
        (this.store.wireDotPhases[i] + speed * stepScale + spacing * 4) % spacing;
    }

    // Check nodeV import unused suppression
    void nodeV;
  }
}
