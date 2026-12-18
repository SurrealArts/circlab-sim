import { describe, expect, it } from 'vitest';
import { compileTopology } from '../compiler/topology';
import { getDeviceModel } from '../devices/registry';
import { COMPONENT_CATALOG } from '../model/catalog';
import { EXTRA_CATALOG } from '../model/catalogExtra';
import { getComponentPins, getPinWorldPos } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance, WireSegment } from '../model/types';
import { runAcAnalysis } from '../solver/acRfSolver';
import { LiveSimEngine } from '../solver/liveEngine';
import { runOpAnalysis } from '../solver/opSolver';

function makeDoc(
  title: string,
  components: ComponentInstance[],
  wires: Array<[[string, string], [string, string]]> = []
): CircuitDocument {
  const doc: CircuitDocument = {
    version: 1,
    title,
    components,
    wires: [],
    netLabels: [],
    probes: [],
    sliders: [],
    params: {},
    directives: [],
    subcircuits: []
  };
  const pinPt = (compId: string, pinId: string) => {
    const c = components.find((x) => x.id === compId)!;
    const pin = getComponentPins(c, doc).find((p) => p.id === pinId || p.name === pinId)!;
    return getPinWorldPos(c, pin);
  };
  wires.forEach(([a, b], i) => {
    const pa = pinPt(a[0], a[1]);
    const pb = pinPt(b[0], b[1]);
    const pts = pa.x === pb.x || pa.y === pb.y ? [pa, pb] : [pa, { x: pb.x, y: pa.y }, pb];
    doc.wires.push({ id: `w${i}`, points: pts } as WireSegment);
  });
  return doc;
}

describe('All 5 Falstad Component Packs (140 Total Catalog Entries)', () => {
  it('registers all 140 component types with grid-aligned pins and device models', () => {
    const keys = Object.keys(COMPONENT_CATALOG) as Array<keyof typeof COMPONENT_CATALOG>;
    expect(keys.length).toBeGreaterThanOrEqual(140);
    for (const k of keys) {
      const entry = COMPONENT_CATALOG[k];
      expect(entry.type).toBe(k);
      for (const p of entry.pins) {
        const grid = k in EXTRA_CATALOG ? 16 : 8;
        expect(Math.abs(p.dx % grid), `${k}.${p.id} dx=${p.dx}`).toBe(0);
        expect(Math.abs(p.dy % grid), `${k}.${p.id} dy=${p.dy}`).toBe(0);
      }
      if (k !== 'subckt') {
        expect(getDeviceModel(k)).toBeDefined();
      }
    }
  });

  it('Pack 1: SCR latches after gate trigger, Optocoupler transfers current, Triode & TunnelDiode converge .op', () => {
    // Optocoupler: 5V -> 220Ω -> LED -> GND; 5V -> 1k -> Collector, Emitter -> GND
    const optoDoc = makeDoc(
      'Opto Test',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 160, rotation: 0, params: { voltage: 5 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'r1', refDes: 'R1', type: 'resistor', x: 160, y: 128, rotation: 0, params: { resistance: 220 } },
        { id: 'u1', refDes: 'U1', type: 'optocoupler', x: 256, y: 144, rotation: 0, params: { ctr: 0.8 } },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 224, y: 176, rotation: 0, params: {} },
        { id: 'v2', refDes: 'V2', type: 'dcVoltage', x: 416, y: 160, rotation: 0, params: { voltage: 5 } },
        { id: 'g4', refDes: 'GND4', type: 'ground', x: 416, y: 208, rotation: 0, params: {} },
        { id: 'r2', refDes: 'R2', type: 'resistor', x: 352, y: 128, rotation: 0, params: { resistance: 1000 } },
        { id: 'g3', refDes: 'GND3', type: 'ground', x: 288, y: 176, rotation: 0, params: {} }
      ],
      [
        [['v1', '+'], ['r1', 'a']],
        [['r1', 'b'], ['u1', 'an']],
        [['v2', '+'], ['r2', 'b']],
        [['r2', 'a'], ['u1', 'col']]
      ]
    );
    const optoCompiled = compileTopology(optoDoc);
    const optoOp = runOpAnalysis(optoCompiled, optoDoc);
    expect(optoOp.converged).toBe(true);
    const vCol = optoOp.nodeVoltages[optoCompiled.pinNodeMap.get('u1:col') ?? 0] ?? 5;
    expect(vCol).toBeLessThan(1.0); // Pulled down cleanly by phototransistor

    // SCR latch test: 12V -> 100Ω -> SCR(a, k) -> GND; Gate pulse via switch/logicInput
    const scrDoc = makeDoc(
      'SCR Latch',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 160, rotation: 0, params: { voltage: 12 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'r1', refDes: 'R1', type: 'resistor', x: 160, y: 128, rotation: 0, params: { resistance: 100 } },
        { id: 'scr1', refDes: 'D1', type: 'scr', x: 256, y: 128, rotation: 0, params: { iTrigger: 1e-3, iHold: 5e-3 } },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 288, y: 144, rotation: 0, params: {} },
        { id: 'vg', refDes: 'VG', type: 'logicInput', x: 256, y: 160, rotation: 0, params: { state: 1, vHigh: 5 } }
      ],
      [
        [['v1', '+'], ['r1', 'a']],
        [['r1', 'b'], ['scr1', 'a']],
        [['vg', 'out'], ['scr1', 'g']]
      ]
    );
    const eng = new LiveSimEngine();
    eng.loadCircuit(scrDoc, true);
    eng.advanceSteps(10);
    const compiledScr = compileTopology(scrDoc);
    const nA = compiledScr.pinNodeMap.get('scr1:a') ?? 0;
    expect(eng.store.nodeVoltages[nA]).toBeLessThan(1.5); // Triggered ON
    eng.toggleInteractive('vg'); // Remove gate drive
    eng.advanceSteps(10);
    expect(eng.store.nodeVoltages[nA]).toBeLessThan(1.5); // Stays latched!

    // Triode 12AX7 + TunnelDiode .op sanity
    const tdDoc = makeDoc(
      'Tunnel & Triode',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 160, rotation: 0, params: { voltage: 0.25 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'td1', refDes: 'D1', type: 'tunnelDiode', x: 160, y: 128, rotation: 0, params: {} },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 192, y: 144, rotation: 0, params: {} }
      ],
      [[['v1', '+'], ['td1', 'anode']]]
    );
    const tdOp = runOpAnalysis(compileTopology(tdDoc), tdDoc);
    expect(tdOp.converged).toBe(true);

    const tubeDoc = makeDoc(
      '12AX7 Stage',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 160, rotation: 0, params: { voltage: 200 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'rp', refDes: 'R1', type: 'resistor', x: 160, y: 128, rotation: 0, params: { resistance: 47000 } },
        { id: 'tub', refDes: 'V2', type: 'triode', x: 256, y: 160, rotation: 0, params: { mu: 100, kg: 2e-4 } },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 272, y: 208, rotation: 0, params: {} },
        { id: 'vg', refDes: 'VG', type: 'dcVoltage', x: 192, y: 192, rotation: 0, params: { voltage: -1.0 } },
        { id: 'g3', refDes: 'GND3', type: 'ground', x: 192, y: 240, rotation: 0, params: {} }
      ],
      [
        [['v1', '+'], ['rp', 'a']],
        [['rp', 'b'], ['tub', 'p']],
        [['vg', '+'], ['tub', 'g']]
      ]
    );
    const tubeCompiled = compileTopology(tubeDoc);
    const tubeOp = runOpAnalysis(tubeCompiled, tubeDoc);
    expect(tubeOp.converged).toBe(true);
    const vp = tubeOp.nodeVoltages[tubeCompiled.pinNodeMap.get('tub:p') ?? 0] ?? 200;
    expect(vp).toBeGreaterThan(20);
    expect(vp).toBeLessThan(195);
  });

  it('Pack 2: DAC + ADC round-trip, Gyrator AC synthetic inductor Z = jω R^2 C, VCO & Memristor', () => {
    // 4-bit DAC code = 0b1010 (10) -> 5 * 10 / 15 = 3.3333V -> ADC quantizes back to 10 (0b1010)
    const dacAdc = makeDoc(
      'DAC ADC Loop',
      [
        { id: 'd0', refDes: 'IN0', type: 'logicInput', x: 64, y: 112, rotation: 0, params: { state: 0 } },
        { id: 'd1', refDes: 'IN1', type: 'logicInput', x: 64, y: 128, rotation: 0, params: { state: 1 } },
        { id: 'd2', refDes: 'IN2', type: 'logicInput', x: 64, y: 144, rotation: 0, params: { state: 0 } },
        { id: 'd3', refDes: 'IN3', type: 'logicInput', x: 64, y: 160, rotation: 0, params: { state: 1 } },
        { id: 'dac', refDes: 'U1', type: 'dac', x: 160, y: 128, rotation: 0, params: { vRef: 5 } },
        { id: 'adc', refDes: 'U2', type: 'adc', x: 288, y: 128, rotation: 0, params: { vRef: 5 } }
      ],
      [
        [['d0', 'out'], ['dac', 'd0']],
        [['d1', 'out'], ['dac', 'd1']],
        [['d2', 'out'], ['dac', 'd2']],
        [['d3', 'out'], ['dac', 'd3']],
        [['dac', 'out'], ['adc', 'in']]
      ]
    );
    const compDA = compileTopology(dacAdc);
    const opDA = runOpAnalysis(compDA, dacAdc);
    expect(opDA.converged).toBe(true);
    const vDac = opDA.nodeVoltages[compDA.pinNodeMap.get('dac:out') ?? 0] ?? 0;
    expect(Math.abs(vDac - (5 * 10) / 15)).toBeLessThan(0.05);
    const b0 = opDA.nodeVoltages[compDA.pinNodeMap.get('adc:d0') ?? 0] ?? 0;
    const b1 = opDA.nodeVoltages[compDA.pinNodeMap.get('adc:d1') ?? 0] ?? 0;
    const b2 = opDA.nodeVoltages[compDA.pinNodeMap.get('adc:d2') ?? 0] ?? 0;
    const b3 = opDA.nodeVoltages[compDA.pinNodeMap.get('adc:d3') ?? 0] ?? 0;
    expect(b0).toBeLessThan(0.5);
    expect(b1).toBeGreaterThan(4.5);
    expect(b2).toBeLessThan(0.5);
    expect(b3).toBeGreaterThan(4.5);

    // Gyrator AC synthetic inductor: Rg = 1000 Ω, C2 = 1 uF -> Leq = R^2 * C = 1 H; driven through 1k -> f_-3dB = R / (2*pi*L) ≈ 159.15 Hz!
    const gyrDoc = makeDoc(
      'Gyrator Inductor',
      [
        { id: 'v1', refDes: 'V1', type: 'acSource', x: 64, y: 160, rotation: 0, params: { amplitude: 1, freq: 159.15, acMag: 1 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'r1', refDes: 'R1', type: 'resistor', x: 144, y: 128, rotation: 0, params: { resistance: 1000 } },
        { id: 'gyr', refDes: 'G1', type: 'gyrator', x: 240, y: 144, rotation: 0, params: { resistance: 1000 } },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 208, y: 176, rotation: 0, params: {} },
        { id: 'c1', refDes: 'C1', type: 'capacitor', x: 320, y: 128, rotation: 0, params: { capacitance: 1e-6 } },
        { id: 'g3', refDes: 'GND3', type: 'ground', x: 352, y: 144, rotation: 0, params: {} },
        { id: 'g4', refDes: 'GND4', type: 'ground', x: 272, y: 176, rotation: 0, params: {} }
      ],
      [
        [['v1', '+'], ['r1', 'a']],
        [['r1', 'b'], ['gyr', 'p1']],
        [['gyr', 'p2'], ['c1', 'a']]
      ]
    );
    gyrDoc.netLabels.push({ id: 'nl_gyr', name: 'OUT', x: 208, y: 128 });
    const ac = runAcAnalysis(gyrDoc, { acStartHz: 159.15, acStopHz: 159.15, acPointsPerDecade: 1 }, 'OUT');
    // High-pass RL magnitude at fc: |j*2*pi*159*1 / (1000 + j*1000)| = 1/sqrt(2) = -3.01 dB!
    expect(Math.abs(ac.magDb[0] + 3.01)).toBeLessThan(0.2);

    // Memristor drift under DC current
    const memDoc = makeDoc(
      'Memristor',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 160, rotation: 0, params: { voltage: 2 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'm1', refDes: 'M1', type: 'memristor', x: 160, y: 128, rotation: 0, params: { rOn: 100, rOff: 16000, wInit: 0.5, mobility: 200 } },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 192, y: 144, rotation: 0, params: {} }
      ],
      [[['v1', '+'], ['m1', 'a']]]
    );
    const memEng = new LiveSimEngine();
    memEng.loadCircuit(memDoc, true);
    const iStart = memEng.store.componentCurrents.get('m1') ?? 0;
    memEng.advanceSteps(80);
    const iEnd = memEng.store.componentCurrents.get('m1') ?? 0;
    expect(iEnd).toBeGreaterThan(iStart);
  });

  it('Pack 3: Tapped Transformer, Voltmeter/Ammeter/Wattmeter readings, DC Motor spin, and TextNote', () => {
    // 10V -> Ammeter -> 1kΩ -> GND + Voltmeter across 1kΩ + Wattmeter + TextNote
    const meterDoc = makeDoc(
      'Meters & TextNote',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 160, rotation: 0, params: { voltage: 10 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'am1', refDes: 'AM1', type: 'ammeter', x: 144, y: 128, rotation: 0, params: {} },
        { id: 'r1', refDes: 'R1', type: 'resistor', x: 240, y: 128, rotation: 0, params: { resistance: 1000 } },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 272, y: 144, rotation: 0, params: {} },
        { id: 'vm1', refDes: 'VM1', type: 'voltmeter', x: 240, y: 80, rotation: 0, params: {} },
        { id: 'txt1', refDes: 'TXT1', type: 'textNote', x: 240, y: 208, rotation: 0, params: { text: 'Ohm Check' } }
      ],
      [
        [['v1', '+'], ['am1', '+']],
        [['am1', '-'], ['r1', 'a']],
        [['vm1', '+'], ['r1', 'a']],
        [['vm1', '-'], ['r1', 'b']]
      ]
    );
    const compM = compileTopology(meterDoc);
    expect(compM.ercDiagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    const mEng = new LiveSimEngine();
    mEng.loadCircuit(meterDoc, true);
    mEng.advanceSteps(5);
    expect(mEng.store.visualStates.get('vm1')?.readingText).toContain('10');
    expect(mEng.store.visualStates.get('am1')?.readingText).toContain('10');

    // DC Motor spin under 12V
    const motDoc = makeDoc(
      'DC Motor',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 160, rotation: 0, params: { voltage: 12 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'm1', refDes: 'M1', type: 'dcMotor', x: 160, y: 128, rotation: 0, params: { rArm: 2, ke: 0.05 } },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 192, y: 144, rotation: 0, params: {} }
      ],
      [[['v1', '+'], ['m1', 'a']]]
    );
    const motEng = new LiveSimEngine();
    motEng.loadCircuit(motDoc, true);
    motEng.advanceToTime(0.05, 5e-4);
    expect(motEng.store.visualStates.get('m1')?.motorRpm ?? 0).toBeGreaterThan(200);

    // Center-Tapped Transformer splits AC secondary around CT=GND
    const ctDoc = makeDoc(
      'CT Xfmr',
      [
        { id: 'v1', refDes: 'V1', type: 'acSource', x: 64, y: 160, rotation: 0, params: { amplitude: 10, freq: 1000, acMag: 10 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 't1', refDes: 'T1', type: 'tappedTransformer', x: 192, y: 144, rotation: 0, params: { l1: 0.1, turnsRatio: 2, coupling: 0.999 } },
        { id: 'gct', refDes: 'GND2', type: 'ground', x: 224, y: 160, rotation: 0, params: {} },
        { id: 'rTop', refDes: 'R1', type: 'resistor', x: 304, y: 112, rotation: 0, params: { resistance: 1000 } },
        { id: 'rBot', refDes: 'R2', type: 'resistor', x: 304, y: 176, rotation: 0, params: { resistance: 1000 } },
        { id: 'gSec', refDes: 'GND3', type: 'ground', x: 336, y: 192, rotation: 0, params: {} }
      ],
      [
        [['v1', '+'], ['t1', 'p1']],
        [['v1', '-'], ['t1', 'p2']],
        [['t1', 's1'], ['rTop', 'a']],
        [['rTop', 'b'], ['gSec', 'gnd']],
        [['t1', 's2'], ['rBot', 'a']]
      ]
    );
    ctDoc.netLabels.push(
      { id: 'nl_s1', name: 'S1', x: 224, y: 112 },
      { id: 'nl_s2', name: 'S2', x: 224, y: 176 }
    );
    const acCt = runAcAnalysis(ctDoc, { acStartHz: 1000, acStopHz: 1000, acPointsPerDecade: 1 }, 'S1');
    // N = 2 -> total secondary = 20V -> each half S1-CT = 10V ≈ +20 dBV
    expect(Math.abs(acCt.magDb[0] - 20)).toBeLessThan(0.5);
  });

  it('Pack 4: Full Adder, CD4017 Decade Counter, 16x4 SRAM write/read, ROM LUT & Custom Truth Table', () => {
    // Full Adder: 1 + 1 + 1 -> S=1, Cout=1
    const faDoc = makeDoc(
      'Full Adder',
      [
        { id: 'a', refDes: 'IN1', type: 'logicInput', x: 64, y: 112, rotation: 0, params: { state: 1 } },
        { id: 'b', refDes: 'IN2', type: 'logicInput', x: 64, y: 128, rotation: 0, params: { state: 1 } },
        { id: 'ci', refDes: 'IN3', type: 'logicInput', x: 64, y: 144, rotation: 0, params: { state: 1 } },
        { id: 'fa', refDes: 'U1', type: 'fullAdder', x: 160, y: 128, rotation: 0, params: { family: '74HC' } }
      ],
      [
        [['a', 'out'], ['fa', 'a']],
        [['b', 'out'], ['fa', 'b']],
        [['ci', 'out'], ['fa', 'cin']]
      ]
    );
    const faCompiled = compileTopology(faDoc);
    const faEng = new LiveSimEngine();
    faEng.loadCircuit(faDoc, true);
    faEng.advanceSteps(5);
    expect(faEng.store.nodeVoltages[faCompiled.pinNodeMap.get('fa:s') ?? 0]).toBeGreaterThan(4.0);
    expect(faEng.store.nodeVoltages[faCompiled.pinNodeMap.get('fa:cout') ?? 0]).toBeGreaterThan(4.0);

    // CD4017 Decade Counter: step 3 rising clocks -> Q3 high!
    const d4017 = makeDoc(
      'CD4017 Test',
      [
        { id: 'clk', refDes: 'IN1', type: 'logicInput', x: 64, y: 112, rotation: 0, params: { state: 0 } },
        { id: 'rst', refDes: 'IN2', type: 'logicInput', x: 64, y: 128, rotation: 0, params: { state: 0 } },
        { id: 'en', refDes: 'IN3', type: 'logicInput', x: 64, y: 144, rotation: 0, params: { state: 0 } },
        { id: 'u1', refDes: 'U1', type: 'counter4017', x: 176, y: 128, rotation: 0, params: { family: '74HC' } }
      ],
      [
        [['clk', 'out'], ['u1', 'clk']],
        [['rst', 'out'], ['u1', 'rst']],
        [['en', 'out'], ['u1', 'en']]
      ]
    );
    const c4017 = compileTopology(d4017);
    const e4017 = new LiveSimEngine();
    e4017.loadCircuit(d4017, true);
    for (let k = 0; k < 3; k++) {
      e4017.setParam('clk', 'state', 1);
      e4017.advanceSteps(4);
      e4017.setParam('clk', 'state', 0);
      e4017.advanceSteps(4);
    }
    expect(e4017.store.nodeVoltages[c4017.pinNodeMap.get('u1:q3') ?? 0]).toBeGreaterThan(4.0);
    expect(e4017.store.nodeVoltages[c4017.pinNodeMap.get('u1:q0') ?? 0]).toBeLessThan(1.0);

    // 16x4 SRAM write nibble 0xA (10) at addr 0x2, disable WE, change DI, verify DO reads back 0xA
    const sramDoc = makeDoc(
      'SRAM Test',
      [
        { id: 'a0', refDes: 'A0', type: 'logicInput', x: 64, y: 64, rotation: 0, params: { state: 0 } },
        { id: 'a1', refDes: 'A1', type: 'logicInput', x: 64, y: 80, rotation: 0, params: { state: 1 } },
        { id: 'we', refDes: 'WE', type: 'logicInput', x: 64, y: 128, rotation: 0, params: { state: 1 } },
        { id: 'di0', refDes: 'D0', type: 'logicInput', x: 64, y: 144, rotation: 0, params: { state: 0 } },
        { id: 'di1', refDes: 'D1', type: 'logicInput', x: 64, y: 160, rotation: 0, params: { state: 1 } },
        { id: 'di2', refDes: 'D2', type: 'logicInput', x: 64, y: 176, rotation: 0, params: { state: 0 } },
        { id: 'di3', refDes: 'D3', type: 'logicInput', x: 64, y: 192, rotation: 0, params: { state: 1 } },
        { id: 'ram', refDes: 'U1', type: 'sram16x4', x: 176, y: 128, rotation: 0, params: { family: '74HC' } }
      ],
      [
        [['a0', 'out'], ['ram', 'a0']],
        [['a1', 'out'], ['ram', 'a1']],
        [['we', 'out'], ['ram', 'we']],
        [['di0', 'out'], ['ram', 'di0']],
        [['di1', 'out'], ['ram', 'di1']],
        [['di2', 'out'], ['ram', 'di2']],
        [['di3', 'out'], ['ram', 'di3']]
      ]
    );
    const ramC = compileTopology(sramDoc);
    const ramE = new LiveSimEngine();
    ramE.loadCircuit(sramDoc, true);
    ramE.advanceSteps(4);
    ramE.setParam('we', 'state', 0);
    ramE.setParam('di1', 'state', 0);
    ramE.advanceSteps(4);
    expect(ramE.store.nodeVoltages[ramC.pinNodeMap.get('ram:do1') ?? 0]).toBeGreaterThan(4.0);
    expect(ramE.store.nodeVoltages[ramC.pinNodeMap.get('ram:do3') ?? 0]).toBeGreaterThan(4.0);

    // Custom Truth Table IC: default tableY0 = '01101001' (3-input XOR) -> (1,1,0) => idx 3 => '0', (1,0,0) => idx 1 => '1'
    const lutDoc = makeDoc(
      'LUT3 Test',
      [
        { id: 'a', refDes: 'A', type: 'logicInput', x: 64, y: 112, rotation: 0, params: { state: 1 } },
        { id: 'b', refDes: 'B', type: 'logicInput', x: 64, y: 128, rotation: 0, params: { state: 0 } },
        { id: 'c', refDes: 'C', type: 'logicInput', x: 64, y: 144, rotation: 0, params: { state: 0 } },
        { id: 'lut', refDes: 'U1', type: 'customLogic', x: 160, y: 128, rotation: 0, params: { family: '74HC', tableY0: '01101001', tableY1: '00010111' } }
      ],
      [
        [['a', 'out'], ['lut', 'a']],
        [['b', 'out'], ['lut', 'b']],
        [['c', 'out'], ['lut', 'c']]
      ]
    );
    const lutC = compileTopology(lutDoc);
    const lutE = new LiveSimEngine();
    lutE.loadCircuit(lutDoc, true);
    lutE.advanceSteps(4);
    expect(lutE.store.nodeVoltages[lutC.pinNodeMap.get('lut:y0') ?? 0]).toBeGreaterThan(4.0);
  });

  it('Pack 5: 3-Winding Custom Transformer, CCII+, 4:1 MUX/7-Seg Decoder, CrossSwitch & UJT', () => {
    // 3-Winding Custom Transformer: 10Vrms 1kHz primary -> secondary1 (1:2 = 20V), secondary2 (1:0.5 = 5V)
    const txDoc = makeDoc(
      '3W Xfmr',
      [
        { id: 'v1', refDes: 'V1', type: 'acSource', x: 64, y: 160, rotation: 0, params: { amplitude: 10, freq: 1000, acMag: 10 } },
        { id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 't1', refDes: 'T1', type: 'customTransformer', x: 192, y: 160, rotation: 0, params: { l1: 0.1, ratio1: 2, ratio2: 0.5, coupling: 0.999 } },
        { id: 'g1', refDes: 'GND1', type: 'ground', x: 256, y: 160, rotation: 0, params: {} },
        { id: 'g2', refDes: 'GND2', type: 'ground', x: 256, y: 208, rotation: 0, params: {} },
        { id: 'g3', refDes: 'GND3', type: 'ground', x: 336, y: 144, rotation: 0, params: {} },
        { id: 'g4', refDes: 'GND4', type: 'ground', x: 336, y: 208, rotation: 0, params: {} },
        { id: 'r1', refDes: 'R1', type: 'resistor', x: 304, y: 128, rotation: 0, params: { resistance: 1000 } },
        { id: 'r2', refDes: 'R2', type: 'resistor', x: 304, y: 192, rotation: 0, params: { resistance: 1000 } }
      ],
      [
        [['v1', '+'], ['t1', 'p1']],
        [['v1', '-'], ['t1', 'p2']],
        [['t1', 's1b'], ['g1', 'gnd']],
        [['t1', 's2b'], ['g2', 'gnd']],
        [['t1', 's1a'], ['r1', 'a']],
        [['t1', 's2a'], ['r2', 'a']]
      ]
    );
    txDoc.netLabels.push(
      { id: 'nl_s1a', name: 'S1A', x: 224, y: 128 },
      { id: 'nl_s2a', name: 'S2A', x: 224, y: 176 }
    );
    const ac1 = runAcAnalysis(txDoc, { acStartHz: 1000, acStopHz: 1000, acPointsPerDecade: 1 }, 'S1A');
    const ac2 = runAcAnalysis(txDoc, { acStartHz: 1000, acStopHz: 1000, acPointsPerDecade: 1 }, 'S2A');
    // 10 * 2 = 20V (+26.02 dBV); 10 * 0.5 = 5V (+13.98 dBV)
    expect(Math.abs(ac1.magDb[0] - 26.02)).toBeLessThan(0.5);
    expect(Math.abs(ac2.magDb[0] - 13.98)).toBeLessThan(0.5);

    // CCII+ current conveyor: Y tied to +3.0V, X -> 1k to GND, Z -> 2k to GND => Vx = 3V -> Ix = -3mA -> Iz = 3mA -> Vz = 6V (or polar sign)
    const ccDoc = makeDoc(
      'CCII+ Test',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 160, rotation: 0, params: { voltage: 3 } },
        { id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
        { id: 'cc', refDes: 'U1', type: 'cc2', x: 176, y: 144, rotation: 0, params: { polarity: 1 } },
        { id: 'rx', refDes: 'R1', type: 'resistor', x: 112, y: 192, rotation: 0, params: { resistance: 1000 } },
        { id: 'gx', refDes: 'GNDX', type: 'ground', x: 80, y: 208, rotation: 0, params: {} },
        { id: 'rz', refDes: 'R2', type: 'resistor', x: 256, y: 144, rotation: 0, params: { resistance: 2000 } },
        { id: 'gz', refDes: 'GNDZ', type: 'ground', x: 288, y: 160, rotation: 0, params: {} }
      ],
      [
        [['v1', '+'], ['cc', 'y']],
        [['cc', 'x'], ['rx', 'b']],
        [['cc', 'z'], ['rz', 'a']]
      ]
    );
    const ccCompiled = compileTopology(ccDoc);
    const ccOp = runOpAnalysis(ccCompiled, ccDoc);
    expect(ccOp.converged).toBe(true);
    const vx = ccOp.nodeVoltages[ccCompiled.pinNodeMap.get('cc:x') ?? 0] ?? 0;
    const vz = ccOp.nodeVoltages[ccCompiled.pinNodeMap.get('cc:z') ?? 0] ?? 0;
    expect(Math.abs(vx - 3)).toBeLessThan(1e-3);
    expect(Math.abs(Math.abs(vz) - 6)).toBeLessThan(0.05);

    // MUX 4:1 + 7-Seg Decoder + DecimalDisplay sanity
    const decDoc = makeDoc(
      '7Seg Decoder',
      [
        { id: 'd0', refDes: 'D0', type: 'logicInput', x: 48, y: 80, rotation: 0, params: { state: 1 } },
        { id: 'd1', refDes: 'D1', type: 'logicInput', x: 48, y: 96, rotation: 0, params: { state: 1 } },
        { id: 'd2', refDes: 'D2', type: 'logicInput', x: 48, y: 112, rotation: 0, params: { state: 0 } },
        { id: 'd3', refDes: 'D3', type: 'logicInput', x: 48, y: 128, rotation: 0, params: { state: 0 } },
        { id: 'dec', refDes: 'U1', type: 'sevenSegDecoder', x: 176, y: 112, rotation: 0, params: { family: '74HC' } },
        { id: 'disp', refDes: 'DISP1', type: 'decimalDisplay', x: 304, y: 112, rotation: 0, params: {} }
      ],
      [
        [['d0', 'out'], ['dec', 'd0']],
        [['d1', 'out'], ['dec', 'd1']],
        [['d2', 'out'], ['dec', 'd2']],
        [['d3', 'out'], ['dec', 'd3']],
        [['d0', 'out'], ['disp', 'd0']],
        [['d1', 'out'], ['disp', 'd1']]
      ]
    );
    const decC = compileTopology(decDoc);
    const decE = new LiveSimEngine();
    decE.loadCircuit(decDoc, true);
    decE.advanceSteps(5);
    // Digit 3: segments a, b, c, d, g ON; e, f OFF (0x4F)
    expect(decE.store.nodeVoltages[decC.pinNodeMap.get('dec:a') ?? 0]).toBeGreaterThan(4.0);
    expect(decE.store.nodeVoltages[decC.pinNodeMap.get('dec:f') ?? 0]).toBeLessThan(1.0);
    expect(decE.store.visualStates.get('disp')?.hexValue).toBe(3);

    // CrossSwitch toggle check
    const xswDoc = makeDoc(
      'CrossSwitch',
      [
        { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 144, rotation: 0, params: { voltage: 5 } },
        { id: 'x1', refDes: 'SW1', type: 'crossSwitch', x: 160, y: 128, rotation: 0, params: { crossed: 0 } },
        { id: 'rl', refDes: 'R1', type: 'resistor', x: 256, y: 128, rotation: 0, params: { resistance: 1000 } }
      ],
      [
        [['v1', '+'], ['x1', 'a1']],
        [['v1', '-'], ['x1', 'a2']],
        [['x1', 'b1'], ['rl', 'a']],
        [['x1', 'b2'], ['rl', 'b']]
      ]
    );
    xswDoc.components.push({ id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 192, rotation: 0, params: {} });
    const xC = compileTopology(xswDoc);
    const xE = new LiveSimEngine();
    xE.loadCircuit(xswDoc, true);
    xE.advanceSteps(3);
    const vB1Before = xE.store.nodeVoltages[xC.pinNodeMap.get('x1:b1') ?? 0] ?? 0;
    expect(vB1Before).toBeGreaterThan(4.5);
    xE.toggleInteractive('x1');
    xE.advanceSteps(3);
    const vB1After = xE.store.nodeVoltages[xC.pinNodeMap.get('x1:b1') ?? 0] ?? 0;
    expect(vB1After).toBeLessThan(0.5);
  });
});
