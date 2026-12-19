import { describe, expect, it } from 'vitest';
import { compileTopology } from '../compiler/topology';
import type { CircuitDocument } from '../model/types';
import { runDcSweep } from '../solver/dcSolver';
import { LiveSimEngine } from '../solver/liveEngine';
import { runNoiseAnalysis } from '../solver/noiseSolver';
import { runOpAnalysis } from '../solver/opSolver';
import { runTranAnalysis } from '../solver/tranSolver';

function emptyDoc(title = 'v104'): CircuitDocument {
  return {
    version: 1,
    title,
    components: [],
    wires: [],
    netLabels: [],
    probes: [],
    sliders: [],
    params: {},
    directives: [],
    subcircuits: []
  };
}

describe('v1.0.4 Solver, LiveEngine, and Analysis Fixes', () => {
  it('AcSourceModel stamps DC offset once in .op (no double-stamp conductance/voltage)', () => {
    const doc = emptyDoc('AC OP Single Stamp');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'acSource', x: 0, y: 112, rotation: 0, params: { dcOffset: 3.5, amplitude: 1, freq: 1000 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, params: { resistance: 1000 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 128, y: 112, rotation: 90, params: { resistance: 1000 } }
    );
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 32, y: 80 }] },
      { id: 'w2', points: [{ x: 96, y: 80 }, { x: 128, y: 80 }] },
      { id: 'w3', points: [{ x: 0, y: 144 }, { x: 128, y: 144 }] }
    );
    doc.netLabels.push(
      { id: 'nin', name: 'IN', x: 0, y: 80 },
      { id: 'nout', name: 'OUT', x: 128, y: 80 }
    );

    const compiled = compileTopology(doc);
    const op = runOpAnalysis(compiled, doc);
    expect(op.converged).toBe(true);
    const idxIn = compiled.nodeNames.indexOf('IN');
    const idxOut = compiled.nodeNames.indexOf('OUT');
    expect(op.nodeVoltages[idxIn]).toBeCloseTo(3.5, 4);
    expect(op.nodeVoltages[idxOut]).toBeCloseTo(1.75, 4);
  });

  it('RfPortModel stamps z0 conductance cleanly once in .op with external DC bias divider', () => {
    const doc = emptyDoc('RF Port OP Single Stamp');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'p1', refDes: 'P1', type: 'rfPort', x: 0, y: 112, rotation: 0, params: { portNum: 1, z0: 50 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 112, rotation: 0, params: { resistance: 50 } },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 128, y: 144, rotation: 0, params: { voltage: 4 } }
    );
    // P1 RF=(32,112), GND=(0,144). R1=(32,112)-(96,112). V1 +=(128,112), -=(128,176)
    doc.wires.push(
      { id: 'w1', points: [{ x: 96, y: 112 }, { x: 128, y: 112 }] },
      { id: 'w2', points: [{ x: 0, y: 144 }, { x: 0, y: 176 }, { x: 128, y: 176 }] }
    );
    doc.netLabels.push({ id: 'nrf', name: 'RF_IN', x: 32, y: 112 });

    const compiled = compileTopology(doc);
    const op = runOpAnalysis(compiled, doc);
    expect(op.converged).toBe(true);
    const idxRf = compiled.nodeNames.indexOf('RF_IN');
    // 4V behind 50Ω into P1's 50Ω termination -> 2.0V if stamped once (double stamp gives 1.333V)
    expect(op.nodeVoltages[idxRf]).toBeCloseTo(2.0, 3);
  });

  it('LiveSimEngine runs amSource oscillation, updates probes without reset via setProbes, and samples current/power units', () => {
    const doc = emptyDoc('AM Live');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'am1', refDes: 'AM1', type: 'amSource', x: 0, y: 112, rotation: 0, params: { carrierFreq: 1000, modFreq: 100, modDepth: 0.5, amplitude: 4 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 96, y: 112, rotation: 90, params: { resistance: 100 } }
    );
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 96, y: 80 }] },
      { id: 'w2', points: [{ x: 0, y: 144 }, { x: 96, y: 144 }] }
    );
    doc.netLabels.push({ id: 'nout', name: 'OUT', x: 96, y: 80 });
    doc.probes.push({ id: 'p1', channel: 1, kind: 'voltage', targetA: 'OUT', label: 'V(OUT)' });

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.setSimRate(0.05);
    engine.store.running = true;

    engine.advanceSteps(40);
    const tBefore = engine.store.simTime;
    expect(tBefore).toBeGreaterThan(0);

    // Ensure non-zero oscillating voltage was recorded
    let maxV = 0;
    for (let i = 0; i < engine.store.scopeSampleCount; i++) {
      maxV = Math.max(maxV, Math.abs(engine.store.scopeChannels[0][i]));
    }
    expect(maxV).toBeGreaterThan(0.5);

    // Swap probes without resetting simTime
    engine.setProbes([
      { id: 'p1', channel: 1, kind: 'voltage', targetA: 'OUT', label: 'V(OUT)' },
      { id: 'p2', channel: 2, kind: 'current', targetA: 'r1', label: 'I(R1)' },
      { id: 'p3', channel: 3, kind: 'power', targetA: 'r1', label: 'P(R1)' }
    ]);
    expect(engine.store.simTime).toBe(tBefore);
    expect(engine.store.scopeChannelUnits[0]).toBe('V');
    expect(engine.store.scopeChannelUnits[1]).toBe('A');
    expect(engine.store.scopeChannelUnits[2]).toBe('W');

    engine.advanceSteps(10);
    const idx = (engine.store.scopeWritePtr - 1 + engine.store.scopeSize) % engine.store.scopeSize;
    expect(Math.abs(engine.store.scopeChannels[1][idx])).toBeGreaterThan(1e-4);
    expect(engine.store.scopeChannels[2][idx]).toBeGreaterThanOrEqual(0);
  });

  it('LiveSimEngine stepRealTime advances simulation proportionally and StopTrigger pauses running', () => {
    const doc = emptyDoc('Stop Trigger Test');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 0 } },
      { id: 'st1', refDes: 'ST1', type: 'stopTrigger', x: 96, y: 80, rotation: 0, params: { threshold: 2.5 } }
    );
    // st1 pin 'in' is at dx=-16, dy=0 => (80, 80)
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 80, y: 80 }] },
      { id: 'w2', points: [{ x: 0, y: 144 }, { x: 0, y: 160 }] }
    );

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.setSimRate(0.01);
    engine.store.running = true;

    // Cross threshold from 0V -> 5V (0 -> 1 latch edge)
    engine.setParam('v1', 'voltage', 5);
    engine.stepRealTime(0.016, 8);
    expect(engine.store.simTime).toBeGreaterThan(0);
    expect(engine.store.stopTriggered).toBe(true);
    expect(engine.store.running).toBe(false);

    engine.clearStopTriggers();
    expect(engine.store.stopTriggered).toBe(false);
  });

  it('tranSolver pre-initializes from DC .op when no initialV is set, and honors explicit UIC', () => {
    const doc = emptyDoc('Tran OP Init');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 5 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, params: { resistance: 1000 } },
      { id: 'c1', refDes: 'C1', type: 'capacitor', x: 128, y: 112, rotation: 90, params: { capacitance: 1e-6 } }
    );
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 32, y: 80 }] },
      { id: 'w2', points: [{ x: 96, y: 80 }, { x: 128, y: 80 }] },
      { id: 'w3', points: [{ x: 0, y: 144 }, { x: 128, y: 144 }] }
    );
    doc.netLabels.push({ id: 'nout', name: 'OUT', x: 128, y: 80 });

    // Without UIC and without initialV on C1: starts already charged at 5V from .op
    const resOp = runTranAnalysis(doc, { tranStop: 2e-3, tranMaxStep: 1e-4 }, ['OUT']);
    const vOutOp = resOp.traces.get('OUT')!;
    expect(vOutOp[0]).toBeCloseTo(5.0, 2);

    // With tranUic: true: skips .op pre-init so capacitor starts at 0V and charges toward 5V
    const resUic = runTranAnalysis(doc, { tranStop: 2e-3, tranMaxStep: 1e-4, tranUic: true }, ['OUT']);
    const vOutUic = resUic.traces.get('OUT')!;
    expect(vOutUic[0]).toBeCloseTo(0.0, 2);
    expect(vOutUic[vOutUic.length - 1]).toBeGreaterThan(3.5);
  });

  it('dcSolver falls back to first available source when dcSourceId is missing', () => {
    const doc = emptyDoc('DC Fallback');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'vbat', refDes: 'VBAT', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 5 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, params: { resistance: 1000 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 128, y: 112, rotation: 90, params: { resistance: 1000 } }
    );
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 32, y: 80 }] },
      { id: 'w2', points: [{ x: 96, y: 80 }, { x: 128, y: 80 }] },
      { id: 'w3', points: [{ x: 0, y: 144 }, { x: 128, y: 144 }] }
    );
    doc.netLabels.push({ id: 'nout', name: 'OUT', x: 128, y: 80 });

    const dc = runDcSweep(doc, { dcSourceId: 'NON_EXISTENT', dcStart: 0, dcStop: 10, dcStep: 2 });
    expect(dc.xValues.length).toBeGreaterThanOrEqual(5);
    const outTrace = dc.traces.get('OUT');
    expect(outTrace).toBeDefined();
    expect(outTrace![outTrace!.length - 1]).toBeCloseTo(5.0, 2);
  });

  it('noiseSolver falls back to probed or last non-GND node when noiseOutNet is missing', () => {
    const doc = emptyDoc('Noise Fallback');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 5 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, params: { resistance: 10000 } }
    );
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 32, y: 80 }] },
      { id: 'w2', points: [{ x: 96, y: 80 }, { x: 96, y: 144 }, { x: 0, y: 144 }] }
    );
    doc.netLabels.push({ id: 'nm', name: 'NODE_A', x: 32, y: 80 });

    const nr = runNoiseAnalysis(doc, { noiseOutNet: 'MISSING_NET', acStartHz: 100, acStopHz: 10000, acPointsPerDecade: 10 });
    expect(nr.freqs.length).toBeGreaterThan(5);
    expect(Number.isFinite(nr.integratedRmsV)).toBe(true);
  });
});
