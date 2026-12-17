import { describe, expect, it } from 'vitest';
import { compileTopology } from '../compiler/topology';
import { COMPONENT_CATALOG } from '../model/catalog';
import { getComponentPins, getPinWorldPos } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance, NetLabel, WireSegment } from '../model/types';
import { LiveSimEngine } from '../solver/liveEngine';
import { runOpAnalysis } from '../solver/opSolver';

function labelPins(
  comp: ComponentInstance,
  mapping: Record<string, string>,
  netLabels: NetLabel[]
): void {
  const pins = getComponentPins(comp);
  for (const [pinName, netName] of Object.entries(mapping)) {
    const pin = pins.find((p) => p.name === pinName || p.id === pinName);
    if (!pin) throw new Error(`Pin ${pinName} not found on ${comp.type}`);
    const pos = getPinWorldPos(comp, pin);
    netLabels.push({ id: `nl_${comp.id}_${pin.id}`, name: netName, x: pos.x, y: pos.y });
  }
}

function emptyDoc(title: string): CircuitDocument {
  return { version: 1, title, components: [], wires: [], netLabels: [], probes: [], sliders: [], params: {}, directives: [], subcircuits: [] };
}

// TI SN74LS47 datasheet truth table for digits 0..9: [a, b, c, d, e, f, g] (true = LED ON)
const EXPECTED_7447_DIGITS: boolean[][] = [
  [true, true, true, true, true, true, false],   // 0: a,b,c,d,e,f
  [false, true, true, false, false, false, false], // 1: b,c
  [true, true, false, true, true, false, true],   // 2: a,b,d,e,g
  [true, true, true, true, false, false, true],   // 3: a,b,c,d,g
  [false, true, true, false, false, true, true],  // 4: b,c,f,g
  [true, false, true, true, false, true, true],   // 5: a,c,d,f,g
  [false, false, true, true, true, true, true],   // 6: c,d,e,f,g (TI SN74LS47 datasheet)
  [true, true, true, false, false, false, false], // 7: a,b,c
  [true, true, true, true, true, true, true],     // 8: a,b,c,d,e,f,g
  [true, true, true, false, false, true, true]    // 9: a,b,c,f,g (TI SN74LS47 datasheet)
];

function buildDecoder7447Bench(dipMode = 0, wireDipPower = true): CircuitDocument {
  const doc = emptyDoc('7447 Testbench');
  const vcc: ComponentInstance = { id: 'v5', refDes: 'V1', type: 'dcVoltage', x: 64, y: 96, rotation: 0, params: { voltage: 5 } };
  const gnd: ComponentInstance = { id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 144, rotation: 0, params: {} };
  const inA: ComponentInstance = { id: 'inA', refDes: 'IN_A', type: 'logicInput', x: 64, y: 240, rotation: 0, params: { state: 0, vHigh: 5 } };
  const inB: ComponentInstance = { id: 'inB', refDes: 'IN_B', type: 'logicInput', x: 64, y: 288, rotation: 0, params: { state: 0, vHigh: 5 } };
  const inC: ComponentInstance = { id: 'inC', refDes: 'IN_C', type: 'logicInput', x: 64, y: 336, rotation: 0, params: { state: 0, vHigh: 5 } };
  const inD: ComponentInstance = { id: 'inD', refDes: 'IN_D', type: 'logicInput', x: 64, y: 384, rotation: 0, params: { state: 0, vHigh: 5 } };
  const inLt: ComponentInstance = { id: 'inLt', refDes: 'IN_LT', type: 'logicInput', x: 64, y: 432, rotation: 0, params: { state: 1, vHigh: 5 } };
  const inRbi: ComponentInstance = { id: 'inRbi', refDes: 'IN_RBI', type: 'logicInput', x: 64, y: 480, rotation: 0, params: { state: 1, vHigh: 5 } };
  const inBi: ComponentInstance = { id: 'inBi', refDes: 'IN_BI', type: 'logicInput', x: 64, y: 528, rotation: 0, params: { state: 1, vHigh: 5 } };

  const u7447: ComponentInstance = {
    id: 'u47',
    refDes: 'U1',
    type: 'ic7447',
    x: 320,
    y: 320,
    rotation: 0,
    params: { family: '74LS', tpd: 15e-9, dipMode }
  };

  doc.components.push(vcc, gnd, inA, inB, inC, inD, inLt, inRbi, inBi, u7447);
  labelPins(vcc, { '+': 'VCC', '-': 'GND' }, doc.netLabels);
  labelPins(inA, { Q: 'A' }, doc.netLabels);
  labelPins(inB, { Q: 'B' }, doc.netLabels);
  labelPins(inC, { Q: 'C' }, doc.netLabels);
  labelPins(inD, { Q: 'D' }, doc.netLabels);
  labelPins(inLt, { Q: 'LT_N' }, doc.netLabels);
  labelPins(inRbi, { Q: 'RBI_N' }, doc.netLabels);
  labelPins(inBi, { Q: 'BI_N' }, doc.netLabels);

  const map47: Record<string, string> = {
    A: 'A',
    B: 'B',
    C: 'C',
    D: 'D',
    '~LT': 'LT_N',
    '~RBI': 'RBI_N',
    '~BI': 'BI_N',
    '~a': 'SEG_A',
    '~b': 'SEG_B',
    '~c': 'SEG_C',
    '~d': 'SEG_D',
    '~e': 'SEG_E',
    '~f': 'SEG_F',
    '~g': 'SEG_G'
  };
  if (dipMode === 1 && wireDipPower) {
    map47.VCC = 'VCC';
    map47.GND = 'GND';
  }
  labelPins(u7447, map47, doc.netLabels);

  // Pull-up 330R resistors to VCC on every open-collector segment output so Hi-Z reads 5V and ON pulls ~0V
  const segNames = ['SEG_A', 'SEG_B', 'SEG_C', 'SEG_D', 'SEG_E', 'SEG_F', 'SEG_G'];
  segNames.forEach((net, i) => {
    const r: ComponentInstance = {
      id: `rseg_${i}`,
      refDes: `R${i + 1}`,
      type: 'resistor',
      x: 560,
      y: 128 + i * 48,
      rotation: 0,
      params: { resistance: 330 }
    };
    doc.components.push(r);
    labelPins(r, { a: net, b: 'VCC' }, doc.netLabels);
  });

  return doc;
}

describe('Benchmark 3: Event-driven 74-series Mixed-Signal ICs & BCD-to-7-Segment', () => {
  it('verifies 7447 BCD truth table 0..9 + ~LT, ~BI, ~RBI', () => {
    const doc = buildDecoder7447Bench(0);
    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.setTimeStep(2e-6);

    const segNets = ['SEG_A', 'SEG_B', 'SEG_C', 'SEG_D', 'SEG_E', 'SEG_F', 'SEG_G'];
    for (let d = 0; d <= 9; d++) {
      engine.setParam('inA', 'state', d & 1);
      engine.setParam('inB', 'state', (d >> 1) & 1);
      engine.setParam('inC', 'state', (d >> 2) & 1);
      engine.setParam('inD', 'state', (d >> 3) & 1);
      engine.advanceSteps(3);

      const expected = EXPECTED_7447_DIGITS[d];
      segNets.forEach((net, s) => {
        const v = engine.getNodeVoltageByName(net);
        if (expected[s]) expect(v).toBeLessThan(0.6); // Active-low ON pulls near 0V (330 vs 25 -> ~0.35V)
        else expect(v).toBeGreaterThan(4.8); // Open-collector OFF Hi-Z pulled to 5V
      });
    }

    // ~BI blanking forces all segments OFF regardless of BCD inputs
    engine.setParam('inBi', 'state', 0);
    engine.advanceSteps(2);
    for (const net of segNets) {
      expect(engine.getNodeVoltageByName(net)).toBeGreaterThan(4.8);
    }

    // Restore ~BI=1 and assert ~LT=0 Lamp Test -> all 7 segments ON even for BCD != 8
    engine.setParam('inBi', 'state', 1);
    engine.setParam('inA', 'state', 1);
    engine.setParam('inB', 'state', 0);
    engine.setParam('inC', 'state', 0);
    engine.setParam('inD', 'state', 0);
    engine.setParam('inLt', 'state', 0);
    engine.advanceSteps(2);
    for (const net of segNets) {
      expect(engine.getNodeVoltageByName(net)).toBeLessThan(0.6);
    }

    // Restore ~LT=1, set BCD=0 and ~RBI=0 -> ripple-blanks digit 0
    engine.setParam('inLt', 'state', 1);
    engine.setParam('inA', 'state', 0);
    engine.setParam('inRbi', 'state', 0);
    engine.advanceSteps(2);
    for (const net of segNets) {
      expect(engine.getNodeVoltageByName(net)).toBeGreaterThan(4.8);
    }
  });

  it('verifies 7490 decade counter counts 0..9 and wraps cleanly + async R0/R9 resets', () => {
    const doc = emptyDoc('7490 Counter Test');
    const cka: ComponentInstance = { id: 'cka', refDes: 'IN_CLK', type: 'logicInput', x: 64, y: 128, rotation: 0, params: { state: 1, vHigh: 5 } };
    const r0: ComponentInstance = { id: 'r0', refDes: 'IN_R0', type: 'logicInput', x: 64, y: 192, rotation: 0, params: { state: 0, vHigh: 5 } };
    const r9: ComponentInstance = { id: 'r9', refDes: 'IN_R9', type: 'logicInput', x: 64, y: 256, rotation: 0, params: { state: 0, vHigh: 5 } };
    const u90: ComponentInstance = { id: 'u90', refDes: 'U1', type: 'ic7490', x: 256, y: 192, rotation: 0, params: { family: '74LS', tpd: 12e-9, dipMode: 0 } };
    doc.components.push(cka, r0, r9, u90);
    labelPins(cka, { Q: 'CLK_IN' }, doc.netLabels);
    labelPins(r0, { Q: 'RST0' }, doc.netLabels);
    labelPins(r9, { Q: 'RST9' }, doc.netLabels);
    labelPins(u90, {
      CKA: 'CLK_IN',
      CKB: 'QA',
      'R0(1)': 'RST0',
      'R0(2)': 'RST0',
      'R9(1)': 'RST9',
      'R9(2)': 'RST9',
      QA: 'QA',
      QB: 'QB',
      QC: 'QC',
      QD: 'QD'
    }, doc.netLabels);

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.setTimeStep(2e-6);

    const readBcd = () => {
      const bit = (n: string) => (engine.getNodeVoltageByName(n) > 2.0 ? 1 : 0);
      return bit('QA') | (bit('QB') << 1) | (bit('QC') << 2) | (bit('QD') << 3);
    };

    expect(readBcd()).toBe(0);
    const seq: number[] = [];
    for (let pulse = 0; pulse < 11; pulse++) {
      // Falling edge: 1 -> 0
      engine.setParam('cka', 'state', 0);
      engine.advanceSteps(3); // enough for QA -> CKB ripple settling
      seq.push(readBcd());
      // Rising edge: 0 -> 1
      engine.setParam('cka', 'state', 1);
      engine.advanceSteps(2);
    }
    expect(seq).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1]);

    // R9 sets 9 (1001)
    engine.setParam('r9', 'state', 1);
    engine.advanceSteps(2);
    expect(readBcd()).toBe(9);
    engine.setParam('r9', 'state', 0);

    // R0 resets 0 (0000)
    engine.setParam('r0', 'state', 1);
    engine.advanceSteps(2);
    expect(readBcd()).toBe(0);
  });

  it('runs Full Benchmark 3 (7490 -> 7447 -> 7x330R -> CA 7-Seg @ 5V) digits 0..9 under 2 ms/step', () => {
    const doc = emptyDoc('Benchmark 3 BCD to 7-Seg');
    const vcc: ComponentInstance = { id: 'v5', refDes: 'V1', type: 'dcVoltage', x: 64, y: 96, rotation: 0, params: { voltage: 5 } };
    const gnd: ComponentInstance = { id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 144, rotation: 0, params: {} };
    const clkIn: ComponentInstance = { id: 'clkIn', refDes: 'IN_CLK', type: 'logicInput', x: 64, y: 240, rotation: 0, params: { state: 1, vHigh: 5 } };
    const u90: ComponentInstance = { id: 'u90', refDes: 'U1', type: 'ic7490', x: 240, y: 240, rotation: 0, params: { family: '74LS', tpd: 12e-9, dipMode: 0 } };
    const u47: ComponentInstance = { id: 'u47', refDes: 'U2', type: 'ic7447', x: 480, y: 240, rotation: 0, params: { family: '74LS', tpd: 15e-9, dipMode: 0 } };
    const disp: ComponentInstance = { id: 'disp', refDes: 'DISP1', type: 'sevenSeg', x: 800, y: 240, rotation: 0, params: { commonAnode: 1, color: 'red', vf: 1.9 } };

    doc.components.push(vcc, gnd, clkIn, u90, u47, disp);
    labelPins(vcc, { '+': 'VCC', '-': 'GND' }, doc.netLabels);
    labelPins(clkIn, { Q: 'CLK_IN' }, doc.netLabels);
    labelPins(u90, {
      CKA: 'CLK_IN',
      CKB: 'QA',
      QA: 'QA',
      QB: 'QB',
      QC: 'QC',
      QD: 'QD'
    }, doc.netLabels);
    labelPins(u47, {
      A: 'QA',
      B: 'QB',
      C: 'QC',
      D: 'QD',
      '~a': 'DRV_A',
      '~b': 'DRV_B',
      '~c': 'DRV_C',
      '~d': 'DRV_D',
      '~e': 'DRV_E',
      '~f': 'DRV_F',
      '~g': 'DRV_G'
    }, doc.netLabels);

    const segLetters = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const dispMap: Record<string, string> = { COM: 'VCC' };
    segLetters.forEach((letter, i) => {
      const drvNet = `DRV_${letter.toUpperCase()}`;
      const segNet = `LED_${letter.toUpperCase()}`;
      const r: ComponentInstance = {
        id: `r_${letter}`,
        refDes: `R${i + 1}`,
        type: 'resistor',
        x: 640,
        y: 128 + i * 48,
        rotation: 0,
        params: { resistance: 330 }
      };
      doc.components.push(r);
      labelPins(r, { a: drvNet, b: segNet }, doc.netLabels);
      dispMap[letter] = segNet;
    });
    labelPins(disp, dispMap, doc.netLabels);

    const compiled = compileTopology(doc);
    expect(compiled.ercDiagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.setTimeStep(5e-6);

    const tStart = performance.now();
    for (let digit = 0; digit <= 9; digit++) {
      if (digit > 0) {
        engine.setParam('clkIn', 'state', 0);
        engine.advanceSteps(4);
      }
      const vis = engine.store.visualStates.get('disp');
      expect(vis?.segCurrents).toBeDefined();
      const expected = EXPECTED_7447_DIGITS[digit];
      for (let s = 0; s < 7; s++) {
        const iSeg = vis!.segCurrents![s];
        if (expected[s]) {
          expect(iSeg).toBeGreaterThan(0.0065);
          expect(iSeg).toBeLessThan(0.0115);
        } else {
          expect(Math.abs(iSeg)).toBeLessThan(1e-6);
        }
      }
      // Return clock high ready for next falling edge
      engine.setParam('clkIn', 'state', 1);
      engine.advanceSteps(2);
    }
    const elapsedMs = performance.now() - tStart;
    // 50 steps executed across 10 digits -> average must stay well below 2 ms/step
    expect(elapsedMs / 50).toBeLessThan(2.0);
  });

  it('Review Focus #1: Physical DIP (dipMode=1) stays Hi-Z when VCC is unconnected, operates when powered', () => {
    const unpoweredDoc = buildDecoder7447Bench(1, false);
    const engineUnpowered = new LiveSimEngine();
    engineUnpowered.loadCircuit(unpoweredDoc, true);
    engineUnpowered.setParam('inLt', 'state', 0); // would light all segments if powered!
    engineUnpowered.advanceSteps(4);
    for (const net of ['SEG_A', 'SEG_B', 'SEG_C', 'SEG_D', 'SEG_E', 'SEG_F', 'SEG_G']) {
      // Output must remain Hi-Z so 330R pullup holds it at 5V!
      expect(engineUnpowered.getNodeVoltageByName(net)).toBeGreaterThan(4.9);
    }

    const poweredDoc = buildDecoder7447Bench(1, true);
    const enginePowered = new LiveSimEngine();
    enginePowered.loadCircuit(poweredDoc, true);
    enginePowered.setParam('inLt', 'state', 0);
    enginePowered.advanceSteps(4);
    for (const net of ['SEG_A', 'SEG_B', 'SEG_C', 'SEG_D', 'SEG_E', 'SEG_F', 'SEG_G']) {
      expect(enginePowered.getNodeVoltageByName(net)).toBeLessThan(0.6);
    }
  });

  it('Review Focus #4: Bounded 7404 3-inverter ring oscillator settles .op cleanly and oscillates with finite values', () => {
    const doc = emptyDoc('7404 Ring Oscillator');
    const gnd: ComponentInstance = { id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 64, rotation: 0, params: {} };
    const u04: ComponentInstance = {
      id: 'u04',
      refDes: 'U1',
      type: 'ic7404',
      x: 240,
      y: 240,
      rotation: 0,
      params: { family: '74HC', tpd: 10e-9, dipMode: 0 }
    };
    const cap: ComponentInstance = {
      id: 'c1',
      refDes: 'C1',
      type: 'capacitor',
      x: 400,
      y: 240,
      rotation: 90,
      params: { capacitance: 10e-12 }
    };
    doc.components.push(gnd, u04, cap);
    labelPins(u04, {
      '1A': 'N1',
      '1Y': 'N2',
      '2A': 'N2',
      '2Y': 'N3',
      '3A': 'N3',
      '3Y': 'N1'
    }, doc.netLabels);
    labelPins(cap, { a: 'N2', b: 'GND' }, doc.netLabels);
    // Avoid unused warning for wires type
    const _w: WireSegment[] = doc.wires;
    void _w;

    const compiled = compileTopology(doc);
    const op = runOpAnalysis(compiled, doc);
    expect(op.converged).toBe(true);

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.setTimeStep(5e-9);

    const samples: number[] = [];
    for (let i = 0; i < 60; i++) {
      engine.advanceSteps(1);
      const v = engine.getNodeVoltageByName('N1');
      expect(Number.isFinite(v)).toBe(true);
      samples.push(v);
    }
    const minV = Math.min(...samples);
    const maxV = Math.max(...samples);
    expect(maxV - minV).toBeGreaterThan(2.5);
  });
});

// Keep COMPONENT_CATALOG import meaningful for sanity check
expect(COMPONENT_CATALOG.ic7447.dipPins?.length).toBe(16);
