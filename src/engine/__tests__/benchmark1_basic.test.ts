import { describe, expect, it } from 'vitest';
import { compileTopology } from '../compiler/topology';
import { runOpAnalysis } from '../solver/opSolver';
import { LiveSimEngine } from '../solver/liveEngine';
import type { CircuitDocument } from '../model/types';

function emptyDoc(title = 'B1'): CircuitDocument {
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

describe('Benchmark 1: Basic Electrical Circuits, .op, Live Switches, LED SOA & CC/CV PSU', () => {
  it('verifies DC voltage divider V, I, P in .op analysis', () => {
    const doc = emptyDoc('Divider');
    doc.components.push(
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 64, rotation: 0, params: { voltage: 10 } },
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 112, rotation: 0, params: {} },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 96, y: 32, rotation: 0, params: { resistance: 1000 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 160, y: 64, rotation: 90, params: { resistance: 3000 } }
    );
    // R1: (64,32)->(128,32). R2 rotated 90deg: (160,32)->(160,96)
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 32 }, { x: 64, y: 32 }] },
      { id: 'w2', points: [{ x: 128, y: 32 }, { x: 160, y: 32 }] },
      { id: 'w3', points: [{ x: 0, y: 96 }, { x: 160, y: 96 }] }
    );
    doc.netLabels.push({ id: 'nl_mid', name: 'MID', x: 128, y: 32 });

    const compiled = compileTopology(doc);
    const op = runOpAnalysis(compiled, doc);
    expect(op.converged).toBe(true);
    expect(op.nodeVoltagesByName.get('MID')).toBeCloseTo(7.5, 5);
    expect(Math.abs(op.componentCurrents.get('r1') ?? 0)).toBeCloseTo(0.0025, 7);
    expect(op.componentPowers.get('r1')).toBeCloseTo(0.00625, 6);
    expect(op.componentPowers.get('r2')).toBeCloseTo(0.01875, 6);
  });

  it('verifies balanced & unbalanced Wheatstone bridge differential voltage', () => {
    const makeBridge = (r4Val: number) => {
      const doc = emptyDoc('Bridge');
      doc.components.push(
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 64, rotation: 0, params: { voltage: 12 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 112, rotation: 0, params: {} },
        // Left arm: R1 (1k) top, R2 (2k) bottom
        { id: 'r1', refDes: 'R1', type: 'resistor', x: 96, y: 0, rotation: 90, params: { resistance: 1000 } },
        { id: 'r2', refDes: 'R2', type: 'resistor', x: 96, y: 128, rotation: 90, params: { resistance: 2000 } },
        // Right arm: R3 (2k) top, R4 (r4Val) bottom
        { id: 'r3', refDes: 'R3', type: 'resistor', x: 192, y: 0, rotation: 90, params: { resistance: 2000 } },
        { id: 'r4', refDes: 'R4', type: 'resistor', x: 192, y: 128, rotation: 90, params: { resistance: r4Val } }
      );
      // R1: (96,-32)-(96,32), R2: (96,96)-(96,160)
      doc.wires.push(
        { id: 'wt', points: [{ x: 0, y: 32 }, { x: 0, y: -32 }, { x: 96, y: -32 }, { x: 192, y: -32 }] },
        { id: 'wb', points: [{ x: 0, y: 96 }, { x: 0, y: 160 }, { x: 96, y: 160 }, { x: 192, y: 160 }] },
        { id: 'wl', points: [{ x: 96, y: 32 }, { x: 96, y: 96 }] },
        { id: 'wr', points: [{ x: 192, y: 32 }, { x: 192, y: 96 }] }
      );
      doc.netLabels.push(
        { id: 'na', name: 'VA', x: 96, y: 64 },
        { id: 'nb', name: 'VB', x: 192, y: 64 }
      );
      return doc;
    };

    const bal = makeBridge(4000);
    const opBal = runOpAnalysis(compileTopology(bal), bal);
    expect(opBal.converged).toBe(true);
    const va = opBal.nodeVoltagesByName.get('VA')!;
    const vb = opBal.nodeVoltagesByName.get('VB')!;
    expect(va - vb).toBeCloseTo(0, 6);

    const unbal = makeBridge(6000);
    const opUnbal = runOpAnalysis(compileTopology(unbal), unbal);
    // VA = 12 * 2k/3k = 8V; VB = 12 * 6k/8k = 9V => VA - VB = -1V
    expect(opUnbal.nodeVoltagesByName.get('VA')! - opUnbal.nodeVoltagesByName.get('VB')!).toBeCloseTo(-1, 5);
  });

  it('matches RC step transient response within < 0.5% in LiveSimEngine', () => {
    const doc = emptyDoc('RC Step');
    doc.components.push(
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 64, rotation: 0, params: { voltage: 5 } },
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 112, rotation: 0, params: {} },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 32, rotation: 0, params: { resistance: 1000 } },
      { id: 'c1', refDes: 'C1', type: 'capacitor', x: 128, y: 64, rotation: 90, params: { capacitance: 1e-6, initialV: 0 } }
    );
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 32 }, { x: 32, y: 32 }] },
      { id: 'w2', points: [{ x: 96, y: 32 }, { x: 128, y: 32 }] },
      { id: 'w3', points: [{ x: 0, y: 96 }, { x: 128, y: 96 }] }
    );
    doc.netLabels.push({ id: 'nout', name: 'VOUT', x: 128, y: 32 });

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, false); // start from zero initial condition (0V cap)
    const tau = 1e-3;
    engine.advanceToTime(tau, 1e-5);
    const vc1 = engine.getNodeVoltageByName('VOUT');
    const exact1 = 5 * (1 - Math.exp(-1));
    expect(Math.abs(vc1 - exact1) / exact1).toBeLessThan(0.005);

    engine.advanceToTime(3 * tau, 1e-5);
    const vc3 = engine.getNodeVoltageByName('VOUT');
    const exact3 = 5 * (1 - Math.exp(-3));
    expect(Math.abs(vc3 - exact3) / exact3).toBeLessThan(0.005);
  });

  it('handles LED luminance, SOA burnout, reset, and live switch toggling safely', () => {
    const doc = emptyDoc('LED Switch');
    doc.components.push(
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 64, rotation: 0, params: { voltage: 5 } },
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 112, rotation: 0, params: {} },
      { id: 'sw1', refDes: 'SW1', type: 'spst', x: 64, y: 32, rotation: 0, params: { closed: 1 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 144, y: 32, rotation: 0, params: { resistance: 220 } },
      { id: 'd1', refDes: 'D1', type: 'led', x: 208, y: 64, rotation: 90, params: { color: 'red', maxCurrent: 0.035, nomCurrent: 0.015 } }
    );
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 32 }, { x: 32, y: 32 }] },
      { id: 'w2', points: [{ x: 96, y: 32 }, { x: 112, y: 32 }] },
      { id: 'w3', points: [{ x: 176, y: 32 }, { x: 208, y: 32 }] },
      { id: 'w4', points: [{ x: 0, y: 96 }, { x: 208, y: 96 }] }
    );

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.advanceSteps(50, 1e-5);

    const iLed = engine.store.componentCurrents.get('d1') ?? 0;
    expect(iLed).toBeGreaterThan(0.011);
    expect(iLed).toBeLessThan(0.017);
    const vis = engine.store.visualStates.get('d1');
    expect(vis?.blown).toBe(false);
    expect(vis?.brightness ?? 0).toBeGreaterThan(0.5);

    // Open switch -> current drops to ~0 without NaN
    engine.toggleInteractive('sw1');
    engine.advanceSteps(30, 1e-5);
    expect(Math.abs(engine.store.componentCurrents.get('d1') ?? 0)).toBeLessThan(1e-6);

    // Close switch and short out resistor (1 ohm) -> LED exceeds SOA & blows
    engine.toggleInteractive('sw1');
    engine.setParam('r1', 'resistance', 1);
    engine.advanceToTime(0.05, 5e-5);
    expect(engine.store.visualStates.get('d1')?.blown).toBe(true);
    expect(Math.abs(engine.store.componentCurrents.get('d1') ?? 0)).toBeLessThan(1e-4);

    // Reset blown parts restores it
    engine.setParam('r1', 'resistance', 220);
    engine.resetBlownParts();
    engine.advanceSteps(50, 1e-5);
    expect(engine.store.visualStates.get('d1')?.blown).toBe(false);
    expect(engine.store.componentCurrents.get('d1') ?? 0).toBeGreaterThan(0.011);
  });

  it('models Variable Bench PSU Constant-Voltage (CV) and Constant-Current (CC) foldback', () => {
    const makePsuCircuit = (rLoad: number) => {
      const doc = emptyDoc('PSU');
      doc.components.push(
        { id: 'psu1', refDes: 'PSU1', type: 'benchPsu', x: 0, y: 64, rotation: 0, params: { voltage: 12, currentLimit: 0.1, enabled: 1 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 32, y: 112, rotation: 0, params: {} },
        { id: 'r1', refDes: 'R1', type: 'resistor', x: 96, y: 64, rotation: 90, params: { resistance: rLoad } }
      );
      // PSU pins: '+' at (32, 48), '-' at (32, 80). GND1 at (32, 96). R1 at (96, 32)-(96, 96).
      doc.wires.push(
        { id: 'w1', points: [{ x: 32, y: 48 }, { x: 96, y: 48 }, { x: 96, y: 32 }] },
        { id: 'w2', points: [{ x: 32, y: 80 }, { x: 32, y: 96 }, { x: 96, y: 96 }] }
      );
      doc.netLabels.push({ id: 'nout', name: 'VOUT', x: 96, y: 32 });
      return doc;
    };

    const opCv = runOpAnalysis(compileTopology(makePsuCircuit(1000)), makePsuCircuit(1000));
    expect(opCv.nodeVoltagesByName.get('VOUT')).toBeCloseTo(12.0, 2);

    const opCc = runOpAnalysis(compileTopology(makePsuCircuit(50)), makePsuCircuit(50));
    // 100mA * 50 ohm = 5.0V!
    expect(opCc.nodeVoltagesByName.get('VOUT')).toBeCloseTo(5.0, 1);
  });
});
