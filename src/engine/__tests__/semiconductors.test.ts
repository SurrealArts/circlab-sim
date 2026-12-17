import { describe, expect, it } from 'vitest';
import { compileTopology } from '../compiler/topology';
import { runOpAnalysis } from '../solver/opSolver';
import { LiveSimEngine } from '../solver/liveEngine';
import type { CircuitDocument } from '../model/types';

function emptyDoc(title = 'Semi'): CircuitDocument {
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

describe('Semiconductors & Analog ICs', () => {
  it('models 1N4148 forward drop (~0.62–0.75V @ 10mA) and 1N4733A Zener 5.1V clamp', () => {
    const doc = emptyDoc('Diode & Zener');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 10 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, params: { resistance: 930 } },
      { id: 'd1', refDes: 'D1', type: 'diode', x: 128, y: 112, rotation: 90, modelPreset: '1N4148', params: {} },
      // Second branch: 12V -> 470 ohm -> reverse Zener 5.1V
      { id: 'v2', refDes: 'V2', type: 'dcVoltage', x: 224, y: 112, rotation: 0, params: { voltage: 12 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 288, y: 80, rotation: 0, params: { resistance: 470 } },
      { id: 'dz1', refDes: 'DZ1', type: 'zener', x: 352, y: 112, rotation: 270, modelPreset: '1N4733A (5.1V)', params: { bv: 5.1 } }
    );
    // d1 rot90: anode (128, 80), cathode (128, 144)
    // dz1 rot270: cathode (352, 80), anode (352, 144)
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 32, y: 80 }] },
      { id: 'w2', points: [{ x: 96, y: 80 }, { x: 128, y: 80 }] },
      { id: 'w3', points: [{ x: 0, y: 144 }, { x: 128, y: 144 }] },
      { id: 'w4', points: [{ x: 224, y: 80 }, { x: 256, y: 80 }] },
      { id: 'w5', points: [{ x: 320, y: 80 }, { x: 352, y: 80 }] },
      { id: 'w6', points: [{ x: 224, y: 144 }, { x: 352, y: 144 }] }
    );
    doc.netLabels.push(
      { id: 'n_d', name: 'VD', x: 128, y: 80 },
      { id: 'n_z', name: 'VZ', x: 352, y: 80 },
      { id: 'n_g2', name: 'GND', x: 224, y: 144, isGlobalPower: true }
    );

    const op = runOpAnalysis(compileTopology(doc), doc);
    expect(op.converged).toBe(true);
    const vd = op.nodeVoltagesByName.get('VD')!;
    const vz = op.nodeVoltagesByName.get('VZ')!;
    expect(vd).toBeGreaterThan(0.62);
    expect(vd).toBeLessThan(0.76);
    expect(vz).toBeGreaterThan(4.95);
    expect(vz).toBeLessThan(5.25);
  });

  it('converges 2N2222 Common-Emitter amplifier in ACTIVE region', () => {
    const doc = emptyDoc('CE Amp');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 208, rotation: 0, params: {} },
      { id: 'vcc', refDes: 'VCC', type: 'dcVoltage', x: 0, y: 160, rotation: 0, params: { voltage: 12 } },
      // Voltage divider: R1=33k (VCC->B), R2=10k (B->GND) -> Vb_th ~ 2.79V
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 96, y: 64, rotation: 90, params: { resistance: 33000 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 96, y: 160, rotation: 90, params: { resistance: 10000 } },
      // Q1 at (160, 112): B=(128,112), C=(176,80), E=(176,144)
      { id: 'q1', refDes: 'Q1', type: 'npn', x: 160, y: 112, rotation: 0, modelPreset: '2N2222', params: { bf: 200 } },
      // RC=2.2k from VCC(176,16) to C(176,80)
      { id: 'rc', refDes: 'RC', type: 'resistor', x: 176, y: 48, rotation: 90, params: { resistance: 2200 } },
      // RE=1k from E(176,144) to GND(176,208)
      { id: 're', refDes: 'RE', type: 'resistor', x: 176, y: 176, rotation: 90, params: { resistance: 1000 } }
    );
    doc.wires.push(
      // VCC rail at y=16 (V1+ is at (0,128), wire up to (0,16), across to (176,16))
      { id: 'wv1', points: [{ x: 0, y: 128 }, { x: 0, y: 16 }, { x: 96, y: 16 }, { x: 176, y: 16 }] },
      { id: 'wr1t', points: [{ x: 96, y: 16 }, { x: 96, y: 32 }] },
      { id: 'wb', points: [{ x: 96, y: 96 }, { x: 96, y: 128 }] },
      { id: 'wb2', points: [{ x: 96, y: 112 }, { x: 128, y: 112 }] },
      { id: 'wg', points: [{ x: 0, y: 192 }, { x: 96, y: 192 }, { x: 176, y: 192 }, { x: 176, y: 208 }] },
      { id: 'wre', points: [{ x: 176, y: 208 }, { x: 176, y: 208 }] }
    );
    doc.netLabels.push(
      { id: 'nb', name: 'VB', x: 128, y: 112 },
      { id: 'nc', name: 'VC', x: 176, y: 80 },
      { id: 'ne', name: 'VE', x: 176, y: 144 }
    );

    const op = runOpAnalysis(compileTopology(doc), doc);
    expect(op.converged).toBe(true);
    expect(op.componentRegions.get('q1')).toBe('ACTIVE');
    const vb = op.nodeVoltagesByName.get('VB')!;
    const ve = op.nodeVoltagesByName.get('VE')!;
    const vc = op.nodeVoltagesByName.get('VC')!;
    expect(vb - ve).toBeGreaterThan(0.55);
    expect(vb - ve).toBeLessThan(0.8);
    expect(vc).toBeGreaterThan(vb);
    expect(vc).toBeLessThan(10.0);
  });

  it('models 2N7000 NMOS cutoff, saturation, and symmetric reverse Vds < 0', () => {
    const makeMos = (vg: number, vDrain: number) => {
      const doc = emptyDoc('MOS');
      doc.components.push(
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
        { id: 'vgg', refDes: 'VG', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: vg } },
        { id: 'vdd', refDes: 'VD', type: 'dcVoltage', x: 224, y: 112, rotation: 0, params: { voltage: vDrain } },
        { id: 'rd', refDes: 'RD', type: 'resistor', x: 176, y: 48, rotation: 90, params: { resistance: 1000 } },
        { id: 'm1', refDes: 'M1', type: 'nmos', x: 160, y: 112, rotation: 0, modelPreset: '2N7000', params: { vth: 2.1, kp: 0.35 } }
      );
      // M1: G=(128,112), D=(176,80), S=(176,144)
      doc.wires.push(
        { id: 'wvg', points: [{ x: 0, y: 80 }, { x: 0, y: 112 }, { x: 128, y: 112 }] },
        { id: 'wvd', points: [{ x: 224, y: 80 }, { x: 224, y: 16 }, { x: 176, y: 16 }] },
        { id: 'wgnd', points: [{ x: 0, y: 144 }, { x: 176, y: 144 }, { x: 224, y: 144 }] }
      );
      doc.netLabels.push({ id: 'nd', name: 'VDRAIN', x: 176, y: 80 });
      return doc;
    };

    const offOp = runOpAnalysis(compileTopology(makeMos(0, 5)), makeMos(0, 5));
    expect(offOp.componentRegions.get('m1')).toBe('CUTOFF');
    expect(offOp.nodeVoltagesByName.get('VDRAIN')).toBeCloseTo(5, 3);

    const onOp = runOpAnalysis(compileTopology(makeMos(5, 5)), makeMos(5, 5));
    expect(onOp.nodeVoltagesByName.get('VDRAIN')!).toBeLessThan(0.5);

    // Reverse Vds < 0 (drain biased negative): should still conduct symmetrically when Vgd > Vth!
    const revOp = runOpAnalysis(compileTopology(makeMos(5, -2)), makeMos(5, -2));
    expect(revOp.converged).toBe(true);
    expect(revOp.nodeVoltagesByName.get('VDRAIN')!).toBeGreaterThan(-0.5);
  });

  it('models TL072 non-inverting 10x amplifier DC gain in .op', () => {
    const doc = emptyDoc('OpAmp');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'vin', refDes: 'VIN', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 0.5 } },
      { id: 'u1', refDes: 'U1', type: 'opamp', x: 128, y: 96, rotation: 0, modelPreset: 'TL072', params: {} },
      // U1: + at (96,80), - at (96,112), OUT at (160,96)
      { id: 'rf', refDes: 'RF', type: 'resistor', x: 128, y: 160, rotation: 0, params: { resistance: 9000 } },
      { id: 'rg', refDes: 'RG', type: 'resistor', x: 48, y: 144, rotation: 90, params: { resistance: 1000 } }
    );
    // RF: (96,160)-(160,160); RG: (48,112)-(48,176)
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 96, y: 80 }] },
      { id: 'w2', points: [{ x: 48, y: 112 }, { x: 96, y: 112 }, { x: 96, y: 160 }] },
      { id: 'w3', points: [{ x: 160, y: 96 }, { x: 160, y: 160 }] },
      { id: 'w4', points: [{ x: 0, y: 144 }, { x: 0, y: 176 }, { x: 48, y: 176 }] }
    );
    doc.netLabels.push({ id: 'nout', name: 'VOUT', x: 160, y: 96 });

    const op = runOpAnalysis(compileTopology(doc), doc);
    expect(op.converged).toBe(true);
    expect(op.nodeVoltagesByName.get('VOUT')).toBeCloseTo(5.0, 2);
  });

  it('oscillates NE555 astable near f = 1.44 / ((R1 + 2*R2)*C)', () => {
    const doc = emptyDoc('555 Astable');
    // R1 = 1k, R2 = 10k, C = 100nF => f_expected ~ 685.7 Hz (T ~ 1.458 ms)
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 208, rotation: 0, params: {} },
      { id: 'vcc', refDes: 'VCC', type: 'dcVoltage', x: 0, y: 160, rotation: 0, params: { voltage: 5 } },
      { id: 'u1', refDes: 'U1', type: 'ne555', x: 160, y: 128, rotation: 0, params: {} },
      { id: 'ra', refDes: 'RA', type: 'resistor', x: 256, y: 64, rotation: 90, params: { resistance: 1000 } },
      { id: 'rb', refDes: 'RB', type: 'resistor', x: 256, y: 144, rotation: 90, params: { resistance: 10000 } },
      { id: 'c1', refDes: 'C1', type: 'capacitor', x: 256, y: 208, rotation: 90, params: { capacitance: 100e-9, initialV: 0.5 } }
    );
    // U1 pins @ (160,128): gnd=(112,160), trig=(112,128), out=(208,128), rst=(160,80), ctrl=(208,160), thrs=(112,112), disc=(208,112), vcc=(160,96)
    // RA rot90 @ (256,64): (256,32)-(256,96)
    // RB rot90 @ (256,144): (256,112)-(256,176)
    // C1 rot90 @ (256,208): (256,176)-(256,240)
    doc.wires.push(
      { id: 'wv', points: [{ x: 0, y: 128 }, { x: 0, y: 32 }, { x: 160, y: 32 }, { x: 256, y: 32 }] },
      { id: 'wvcc', points: [{ x: 160, y: 32 }, { x: 160, y: 96 }] },
      { id: 'wrst', points: [{ x: 160, y: 80 }, { x: 160, y: 96 }] },
      { id: 'wdisc', points: [{ x: 208, y: 112 }, { x: 256, y: 112 }, { x: 256, y: 96 }] },
      { id: 'wth', points: [{ x: 112, y: 112 }, { x: 112, y: 128 }, { x: 96, y: 128 }, { x: 96, y: 176 }, { x: 256, y: 176 }] },
      { id: 'wgnd', points: [{ x: 0, y: 192 }, { x: 0, y: 240 }, { x: 256, y: 240 }] },
      { id: 'wgnd2', points: [{ x: 112, y: 160 }, { x: 112, y: 240 }] }
    );
    doc.netLabels.push({ id: 'nout', name: 'OUT555', x: 208, y: 128 });

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, false);
    let edges = 0;
    let prevHi = false;
    const dt = 1e-5;
    for (let i = 0; i < 600; i++) {
      engine.advanceSteps(1, dt);
      const v = engine.getNodeVoltageByName('OUT555');
      const hi = v > 2.5;
      if (hi && !prevHi) edges++;
      prevHi = hi;
    }
    // In 6 ms at ~686 Hz, expect ~4 rising edges (3..5)
    expect(edges).toBeGreaterThanOrEqual(3);
    expect(edges).toBeLessThanOrEqual(5);
  });
});
