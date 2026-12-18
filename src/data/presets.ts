import { getComponentPins, getPinWorldPos } from '../engine/model/subcircuit';
import type { CircuitDocument, ComponentInstance, NetLabel, WireSegment } from '../engine/model/types';

export interface PresetEntry {
  id: string;
  name: string;
  category: string;
  description: string;
  doc: CircuitDocument;
}

class SchematicBuilder {
  readonly doc: CircuitDocument;
  private compMap = new Map<string, ComponentInstance>();
  private wCounter = 1;
  private nCounter = 1;

  constructor(title: string, analysis?: CircuitDocument['analysis']) {
    this.doc = {
      version: 1,
      title,
      components: [],
      wires: [],
      netLabels: [],
      probes: [],
      sliders: [],
      params: {},
      directives: [],
      subcircuits: [],
      analysis
    };
  }

  add(comp: ComponentInstance): this {
    this.doc.components.push(comp);
    this.compMap.set(comp.id, comp);
    return this;
  }

  pinPos(compId: string, pinNameOrId: string) {
    const c = this.compMap.get(compId);
    if (!c) throw new Error(`Missing comp ${compId}`);
    const pins = getComponentPins(c);
    const p = pins.find((x) => x.id === pinNameOrId || x.name === pinNameOrId);
    if (!p) throw new Error(`Missing pin ${pinNameOrId} on ${c.type}`);
    return getPinWorldPos(c, p);
  }

  wire(c1: string, p1: string, c2: string, p2: string, midX?: number): this {
    const a = this.pinPos(c1, p1);
    const b = this.pinPos(c2, p2);
    const points = a.x === b.x || a.y === b.y
      ? [a, b]
      : midX !== undefined
        ? [a, { x: midX, y: a.y }, { x: midX, y: b.y }, b]
        : [a, { x: b.x, y: a.y }, b];
    this.doc.wires.push({ id: `w_${this.wCounter++}`, points } as WireSegment);
    return this;
  }

  wirePt(a: { x: number; y: number }, b: { x: number; y: number }): this {
    const points = a.x === b.x || a.y === b.y ? [a, b] : [a, { x: b.x, y: a.y }, b];
    this.doc.wires.push({ id: `w_${this.wCounter++}`, points });
    return this;
  }

  label(compId: string, pinNameOrId: string, netName: string): this {
    const pt = this.pinPos(compId, pinNameOrId);
    this.doc.netLabels.push({ id: `nl_${this.nCounter++}`, name: netName, x: pt.x, y: pt.y } as NetLabel);
    return this;
  }

  probe(channel: 1 | 2 | 3 | 4, targetA: string, label?: string, kind: 'voltage' | 'current' | 'diff' = 'voltage', targetB?: string): this {
    this.doc.probes.push({ id: `pr_${channel}`, channel, kind, targetA, targetB, label });
    return this;
  }

  slider(componentId: string, paramKey: string, label: string, min: number, max: number, logScale = false): this {
    this.doc.sliders.push({ id: `sl_${componentId}_${paramKey}`, componentId, paramKey, label, min, max, logScale });
    return this;
  }
}

// 1. Basic Voltage Divider & LED Current Limiter (Benchmark 1)
function buildBasicDividerLed(): CircuitDocument {
  const b = new SchematicBuilder('Voltage Divider, Switch & LED Lab', { tranStop: 0.01 });
  b.add({ id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 80, y: 160, rotation: 0, params: { voltage: 5 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 80, y: 208, rotation: 0, params: {} })
    .add({ id: 'sw1', refDes: 'SW1', type: 'spst', x: 176, y: 128, rotation: 0, params: { closed: 1 } })
    .add({ id: 'r1', refDes: 'R1', type: 'resistor', x: 272, y: 128, rotation: 0, params: { resistance: 220 } })
    .add({ id: 'd1', refDes: 'D1', type: 'led', x: 352, y: 160, rotation: 90, params: { color: 'red', maxCurrent: 0.035, nomCurrent: 0.015 } })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 352, y: 208, rotation: 0, params: {} })
    .wire('v1', '+', 'sw1', 'a')
    .wire('sw1', 'b', 'r1', 'a')
    .wire('r1', 'b', 'd1', 'anode')
    .label('v1', '+', 'VIN')
    .label('d1', 'anode', 'VLED')
    .probe(1, 'VIN', 'V(VIN)')
    .probe(2, 'VLED', 'V(VLED)')
    .slider('r1', 'resistance', 'Series R1 (Ω)', 47, 2200, true);
  return b.doc;
}

// 2. Wheatstone Bridge & Null Balance
function buildWheatstoneBridge(): CircuitDocument {
  const b = new SchematicBuilder('Wheatstone Bridge Balance Lab');
  b.add({ id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 64, y: 192, rotation: 0, params: { voltage: 10 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 240, rotation: 0, params: {} })
    .add({ id: 'r1', refDes: 'R1', type: 'resistor', x: 192, y: 144, rotation: 90, params: { resistance: 1000 } })
    .add({ id: 'r2', refDes: 'R2', type: 'resistor', x: 192, y: 240, rotation: 90, params: { resistance: 1000 } })
    .add({ id: 'r3', refDes: 'R3', type: 'resistor', x: 320, y: 144, rotation: 90, params: { resistance: 1000 } })
    .add({ id: 'rx', refDes: 'RX', type: 'resistor', x: 320, y: 240, rotation: 90, params: { resistance: 1200 } })
    .add({ id: 'rgal', refDes: 'RG', type: 'resistor', x: 256, y: 192, rotation: 0, params: { resistance: 10000 } })
    .wire('v1', '+', 'r1', 'a')
    .wire('v1', '+', 'r3', 'a')
    .wire('r1', 'b', 'r2', 'a')
    .wire('r3', 'b', 'rx', 'a')
    .wire('r1', 'b', 'rgal', 'a')
    .wire('rgal', 'b', 'r3', 'b')
    .wire('r2', 'b', 'v1', '-')
    .wire('rx', 'b', 'v1', '-')
    .label('r1', 'b', 'VLEFT')
    .label('r3', 'b', 'VRIGHT')
    .probe(1, 'VLEFT', 'V(Left)')
    .probe(2, 'VRIGHT', 'V(Right)')
    .probe(3, 'VLEFT', 'V(Bridge Diff)', 'diff', 'VRIGHT')
    .slider('rx', 'resistance', 'Unknown RX (Ω)', 200, 5000, false);
  return b.doc;
}

// 3. Series RLC Resonance & Step Response
function buildRlcResonance(): CircuitDocument {
  const b = new SchematicBuilder('Series RLC Resonance (AC + Transient)', {
    tranStop: 0.002,
    acStartHz: 100,
    acStopHz: 100000,
    acPointsPerDecade: 40
  });
  b.add({ id: 'v1', refDes: 'V1', type: 'acSource', x: 80, y: 160, rotation: 0, params: { waveform: 'square', amplitude: 5, freq: 15915, acMag: 1 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 80, y: 208, rotation: 0, params: {} })
    .add({ id: 'r1', refDes: 'R1', type: 'resistor', x: 160, y: 128, rotation: 0, params: { resistance: 22 } })
    .add({ id: 'l1', refDes: 'L1', type: 'inductor', x: 256, y: 128, rotation: 0, params: { inductance: 1e-3 } })
    .add({ id: 'c1', refDes: 'C1', type: 'capacitor', x: 352, y: 160, rotation: 90, params: { capacitance: 100e-9 } })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 352, y: 208, rotation: 0, params: {} })
    .wire('v1', '+', 'r1', 'a')
    .wire('r1', 'b', 'l1', 'a')
    .wire('l1', 'b', 'c1', 'a')
    .label('v1', '+', 'VIN')
    .label('c1', 'a', 'VCAP')
    .probe(1, 'VIN', 'V(IN)')
    .probe(2, 'VCAP', 'V(OUT)')
    .slider('r1', 'resistance', 'Damping R1 (Ω)', 2, 220, true);
  return b.doc;
}

// 4. 2N2222 Common-Emitter Amplifier
function buildBjtCeAmp(): CircuitDocument {
  const b = new SchematicBuilder('2N2222 Common-Emitter Amplifier', {
    acStartHz: 20,
    acStopHz: 2e6,
    acPointsPerDecade: 30,
    tranStop: 0.004,
    noiseOutNet: 'VOUT',
    noiseInSourceId: 'vin'
  });
  b.add({ id: 'vcc', refDes: 'VCC', type: 'dcVoltage', x: 64, y: 96, rotation: 0, params: { voltage: 12 } })
    .add({ id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 144, rotation: 0, params: {} })
    .add({ id: 'vin', refDes: 'VIN', type: 'acSource', x: 64, y: 240, rotation: 0, params: { waveform: 'sine', amplitude: 0.02, freq: 1000, acMag: 1 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 288, rotation: 0, params: {} })
    .add({ id: 'cin', refDes: 'CIN', type: 'capacitor', x: 144, y: 208, rotation: 0, params: { capacitance: 10e-6 } })
    .add({ id: 'r1', refDes: 'R1', type: 'resistor', x: 224, y: 128, rotation: 90, params: { resistance: 47000 } })
    .add({ id: 'r2', refDes: 'R2', type: 'resistor', x: 224, y: 288, rotation: 90, params: { resistance: 10000 } })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 224, y: 336, rotation: 0, params: {} })
    .add({ id: 'q1', refDes: 'Q1', type: 'npn', x: 320, y: 208, rotation: 0, params: { bf: 200, vaf: 74, is: 1.434e-14 } })
    .add({ id: 'rc', refDes: 'RC', type: 'resistor', x: 336, y: 112, rotation: 90, params: { resistance: 2200 } })
    .add({ id: 're', refDes: 'RE', type: 'resistor', x: 336, y: 288, rotation: 90, params: { resistance: 470 } })
    .add({ id: 'g3', refDes: 'GND3', type: 'ground', x: 336, y: 336, rotation: 0, params: {} })
    .add({ id: 'cout', refDes: 'COUT', type: 'capacitor', x: 416, y: 176, rotation: 0, params: { capacitance: 10e-6 } })
    .add({ id: 'rload', refDes: 'RL', type: 'resistor', x: 480, y: 240, rotation: 90, params: { resistance: 10000 } })
    .add({ id: 'g4', refDes: 'GND4', type: 'ground', x: 480, y: 288, rotation: 0, params: {} })
    .label('vcc', '+', 'VCC')
    .label('r1', 'a', 'VCC')
    .label('rc', 'a', 'VCC')
    .wire('vin', '+', 'cin', 'a')
    .wire('cin', 'b', 'q1', 'b')
    .wire('r1', 'b', 'q1', 'b')
    .wire('r2', 'a', 'q1', 'b')
    .wire('rc', 'b', 'q1', 'c')
    .wire('q1', 'e', 're', 'a')
    .wire('q1', 'c', 'cout', 'a')
    .wire('cout', 'b', 'rload', 'a')
    .label('q1', 'b', 'VBASE')
    .label('rload', 'a', 'VOUT')
    .probe(1, 'VBASE', 'V(Base)')
    .probe(2, 'VOUT', 'V(OUT)');
  return b.doc;
}

// 5. 2nd-Order TL072 Sallen-Key Lowpass Filter (1 kHz)
function buildSallenKeyLpf(): CircuitDocument {
  const b = new SchematicBuilder('TL072 Sallen-Key 1kHz LPF', {
    acStartHz: 20,
    acStopHz: 200000,
    acPointsPerDecade: 30,
    tranStop: 0.004
  });
  b.add({ id: 'vin', refDes: 'VIN', type: 'acSource', x: 64, y: 144, rotation: 0, params: { waveform: 'square', amplitude: 1, freq: 250, acMag: 1 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 64, y: 192, rotation: 0, params: {} })
    .add({ id: 'r1', refDes: 'R1', type: 'resistor', x: 144, y: 112, rotation: 0, params: { resistance: 11254 } })
    .add({ id: 'r2', refDes: 'R2', type: 'resistor', x: 240, y: 112, rotation: 0, params: { resistance: 11254 } })
    .add({ id: 'c1', refDes: 'C1', type: 'capacitor', x: 192, y: 160, rotation: 90, params: { capacitance: 20e-9 } })
    .add({ id: 'c2', refDes: 'C2', type: 'capacitor', x: 288, y: 192, rotation: 90, params: { capacitance: 10e-9 } })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 288, y: 240, rotation: 0, params: {} })
    .add({ id: 'u1', refDes: 'U1', type: 'opamp', x: 384, y: 128, rotation: 0, params: { gbw: 3e6, aol: 1e5, slewRate: 13e6, vPlus: 15, vMinus: -15 } })
    .wire('vin', '+', 'r1', 'a')
    .wire('r1', 'b', 'r2', 'a')
    .wire('r2', 'b', 'u1', 'vp')
    .wire('r2', 'b', 'c2', 'a')
    .wire('r1', 'b', 'c1', 'a')
    .wire('c1', 'b', 'u1', 'out')
    .wire('u1', 'vn', 'u1', 'out')
    .label('vin', '+', 'IN')
    .label('u1', 'out', 'OUT')
    .probe(1, 'IN', 'V(IN)')
    .probe(2, 'OUT', 'V(OUT)');
  return b.doc;
}

// 6. NE555 Astable Multivibrator + LED Flasher
function buildNe555Astable(): CircuitDocument {
  const b = new SchematicBuilder('NE555 Astable LED Flasher', { tranStop: 0.05 });
  b.add({ id: 'vcc', refDes: 'V1', type: 'dcVoltage', x: 64, y: 144, rotation: 0, params: { voltage: 5 } })
    .add({ id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 192, rotation: 0, params: {} })
    .add({ id: 'ra', refDes: 'RA', type: 'resistor', x: 160, y: 112, rotation: 90, params: { resistance: 10000 } })
    .add({ id: 'rb', refDes: 'RB', type: 'resistor', x: 160, y: 192, rotation: 90, params: { resistance: 47000 } })
    .add({ id: 'ct', refDes: 'CT', type: 'capacitor', x: 160, y: 272, rotation: 90, params: { capacitance: 1e-6 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 160, y: 320, rotation: 0, params: {} })
    .add({ id: 'u1', refDes: 'U1', type: 'ne555', x: 320, y: 208, rotation: 0, params: { rOut: 25 } })
    .add({ id: 'rled', refDes: 'RLED', type: 'resistor', x: 432, y: 208, rotation: 0, params: { resistance: 220 } })
    .add({ id: 'd1', refDes: 'D1', type: 'led', x: 512, y: 240, rotation: 90, params: { color: 'green', maxCurrent: 0.035 } })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 512, y: 288, rotation: 0, params: {} })
    .label('vcc', '+', 'VCC')
    .label('ra', 'a', 'VCC')
    .label('u1', 'vcc', 'VCC')
    .label('u1', 'rst', 'VCC')
    .label('u1', 'gnd', 'GND')
    .wire('ra', 'b', 'rb', 'a')
    .wire('ra', 'b', 'u1', 'disc')
    .wire('rb', 'b', 'ct', 'a')
    .wire('ct', 'a', 'u1', 'thrs')
    .wire('ct', 'a', 'u1', 'trig')
    .wire('u1', 'out', 'rled', 'a')
    .wire('rled', 'b', 'd1', 'anode')
    .label('ct', 'a', 'VCAP')
    .label('u1', 'out', 'VOUT')
    .probe(1, 'VOUT', '555 OUT')
    .probe(2, 'VCAP', 'Timing Cap');
  return b.doc;
}

// 7. 14.2 MHz Ham Radio L-Match Network (1-Port Smith Chart, 50Ω -> 200Ω)
function buildRfLMatch(): CircuitDocument {
  const b = new SchematicBuilder('14.2 MHz Ham L-Match (50Ω to 200Ω)', {
    acStartHz: 1e6,
    acStopHz: 50e6,
    acPointsPerDecade: 45,
    rfZ0: 50
  });
  b.add({ id: 'p1', refDes: 'P1', type: 'rfPort', x: 96, y: 160, rotation: 0, params: { portNum: 1, z0: 50, amplitude: 1, freq: 14.2e6 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 96, y: 208, rotation: 0, params: {} })
    .add({ id: 'l1', refDes: 'L1', type: 'inductor', x: 208, y: 160, rotation: 0, params: { inductance: 970e-9 } })
    .add({ id: 'c1', refDes: 'C1', type: 'capacitor', x: 288, y: 208, rotation: 90, params: { capacitance: 97e-12 } })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 288, y: 256, rotation: 0, params: {} })
    .add({ id: 'rl', refDes: 'RLOAD', type: 'resistor', x: 384, y: 208, rotation: 90, params: { resistance: 200 } })
    .add({ id: 'g3', refDes: 'GND3', type: 'ground', x: 384, y: 256, rotation: 0, params: {} })
    .wire('p1', '+', 'l1', 'a')
    .wire('l1', 'b', 'c1', 'a')
    .wire('c1', 'a', 'rl', 'a')
    .label('l1', 'b', 'MATCH')
    .probe(1, 'MATCH', 'V(Match)')
    .slider('c1', 'capacitance', 'Shunt Tune C1 (pF)', 20e-12, 220e-12);
  return b.doc;
}

// 8. 50Ω Chebyshev Pi Lowpass Filter (2-Port S-Parameters)
function buildRfPiLpf2Port(): CircuitDocument {
  const b = new SchematicBuilder('50Ω Chebyshev Pi LPF (2-Port S11/S21)', {
    acStartHz: 1e6,
    acStopHz: 100e6,
    acPointsPerDecade: 40,
    rfZ0: 50
  });
  b.add({ id: 'p1', refDes: 'P1', type: 'rfPort', x: 96, y: 160, rotation: 0, params: { portNum: 1, z0: 50, amplitude: 1, freq: 14.2e6 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 96, y: 208, rotation: 0, params: {} })
    .add({ id: 'c1', refDes: 'C1', type: 'capacitor', x: 176, y: 208, rotation: 90, params: { capacitance: 318e-12 } })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 176, y: 256, rotation: 0, params: {} })
    .add({ id: 'l1', refDes: 'L1', type: 'inductor', x: 256, y: 160, rotation: 0, params: { inductance: 796e-9 } })
    .add({ id: 'c2', refDes: 'C2', type: 'capacitor', x: 336, y: 208, rotation: 90, params: { capacitance: 318e-12 } })
    .add({ id: 'g3', refDes: 'GND3', type: 'ground', x: 336, y: 256, rotation: 0, params: {} })
    .add({ id: 'p2', refDes: 'P2', type: 'rfPort', x: 432, y: 160, rotation: 180, params: { portNum: 2, z0: 50, amplitude: 0, freq: 14.2e6 } })
    .add({ id: 'g4', refDes: 'GND4', type: 'ground', x: 432, y: 144, rotation: 0, params: {} })
    .wire('p1', '+', 'c1', 'a')
    .wire('c1', 'a', 'l1', 'a')
    .wire('l1', 'b', 'c2', 'a')
    .wire('c2', 'a', 'p2', '+')
    .label('c2', 'a', 'OUT')
    .probe(1, 'OUT', 'V(Port2)');
  return b.doc;
}

// 9. Benchmark 3: 7490 Decade Counter -> 7447 Decoder -> Common Anode 7-Segment LED
function buildBcdTo7Seg(): CircuitDocument {
  const b = new SchematicBuilder('74-Series BCD-to-7-Segment Counter (7490 + 7447)');
  b.add({ id: 'v5', refDes: 'V1', type: 'dcVoltage', x: 64, y: 96, rotation: 0, params: { voltage: 5 } })
    .add({ id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 144, rotation: 0, params: {} })
    .add({ id: 'clk', refDes: 'CLK1', type: 'clock', x: 80, y: 224, rotation: 0, params: { freq: 1, vHigh: 5, vLow: 0, duty: 0.5 } })
    .add({ id: 'u90', refDes: 'U1', type: 'ic7490', x: 240, y: 256, rotation: 0, params: { family: '74LS', tpd: 12e-9, dipMode: 0 } })
    .add({ id: 'u47', refDes: 'U2', type: 'ic7447', x: 480, y: 256, rotation: 0, params: { family: '74LS', tpd: 15e-9, dipMode: 0 } })
    .add({ id: 'disp', refDes: 'DISP1', type: 'sevenSeg', x: 816, y: 256, rotation: 0, params: { commonAnode: 1, color: 'red', vf: 1.9 } })
    .label('v5', '+', 'VCC')
    .label('disp', 'com', 'VCC')
    .wire('clk', 'out', 'u90', 'cka')
    .label('clk', 'out', 'CLK_IN')
    .label('u90', 'qa', 'QA')
    .label('u90', 'ckb', 'QA')
    .label('u90', 'qb', 'QB')
    .label('u90', 'qc', 'QC')
    .label('u90', 'qd', 'QD')
    .label('u47', 'a', 'QA')
    .label('u47', 'b', 'QB')
    .label('u47', 'c', 'QC')
    .label('u47', 'd', 'QD');

  const segPins = ['oa', 'ob', 'oc', 'od', 'oe', 'of', 'og'] as const;
  const dispPins = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const;
  segPins.forEach((sp, i) => {
    const rid = `rseg_${dispPins[i]}`;
    b.add({ id: rid, refDes: `R${i + 1}`, type: 'resistor', x: 640, y: 208 + i * 16, rotation: 0, params: { resistance: 330 } })
      .label('u47', sp, `DRV_${dispPins[i].toUpperCase()}`)
      .label(rid, 'a', `DRV_${dispPins[i].toUpperCase()}`)
      .label(rid, 'b', `LED_${dispPins[i].toUpperCase()}`)
      .label('disp', dispPins[i], `LED_${dispPins[i].toUpperCase()}`);
  });

  b.probe(1, 'CLK_IN', 'Clock')
    .probe(2, 'QA', 'BCD QA')
    .probe(3, 'QB', 'BCD QB');
  return b.doc;
}

// 10. Rectifier + Filter Cap + 7805 Linear Regulator
function buildBridgeRectifierPsu(): CircuitDocument {
  const b = new SchematicBuilder('Diode Rectifier + Filter + 7805 PSU', { tranStop: 0.05 });
  b.add({ id: 'vac', refDes: 'VAC', type: 'acSource', x: 64, y: 192, rotation: 0, params: { waveform: 'sine', amplitude: 12, freq: 60, acMag: 1 } })
    .add({ id: 'g0', refDes: 'GND0', type: 'ground', x: 64, y: 240, rotation: 0, params: {} })
    .add({ id: 'd1', refDes: 'D1', type: 'diode', x: 176, y: 128, rotation: 0, params: { is: 2.52e-9, n: 1.752, rs: 0.3 } })
    .add({ id: 'cflt', refDes: 'C1', type: 'polCapacitor', x: 288, y: 192, rotation: 90, params: { capacitance: 470e-6 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 288, y: 240, rotation: 0, params: {} })
    .add({ id: 'reg1', refDes: 'U1', type: 'regulator', x: 384, y: 128, rotation: 0, params: { vOut: 5, dropout: 1.8, rOut: 0.05 } })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 384, y: 176, rotation: 0, params: {} })
    .add({ id: 'rload', refDes: 'RL', type: 'resistor', x: 480, y: 176, rotation: 90, params: { resistance: 100 } })
    .add({ id: 'g3', refDes: 'GND3', type: 'ground', x: 480, y: 224, rotation: 0, params: {} })
    .wire('vac', '+', 'd1', 'anode')
    .wire('d1', 'cathode', 'cflt', '+')
    .wire('cflt', '+', 'reg1', 'in')
    .wire('reg1', 'out', 'rload', 'a')
    .label('vac', '+', 'VAC')
    .label('cflt', '+', 'VUNREG')
    .label('rload', 'a', 'V5OUT')
    .probe(1, 'VAC', 'AC Input')
    .probe(2, 'VUNREG', 'Rectified Bus')
    .probe(3, 'V5OUT', '5V Regulated');
  return b.doc;
}

// 11. Tesla Coil (Dual Transformer + Spark Gap)
function buildTeslaCoil(): CircuitDocument {
  const b = new SchematicBuilder('Tesla Coil (Spark-Gap Resonant Step-Up)', { tranStop: 2e-3, tranMaxStep: 1e-7 });
  b.add({ id: 'vac', refDes: 'V1', type: 'acSource', x: 80, y: 192, rotation: 0, params: { waveform: 'sine', amplitude: 170, freq: 60, acMag: 1 } })
    .add({ id: 'g0', refDes: 'GND0', type: 'ground', x: 80, y: 240, rotation: 0, params: {} })
    .add({ id: 'r1', refDes: 'R1', type: 'resistor', x: 144, y: 160, rotation: 0, params: { resistance: 10 } })
    .add({ id: 't1', refDes: 'T1', type: 'transformer', x: 240, y: 176, rotation: 0, params: { l1: 4, l2: 40000, coupling: 0.999 } })
    .add({ id: 'g1', refDes: 'GND1', type: 'ground', x: 208, y: 224, rotation: 0, params: {} })
    .add({ id: 'g2', refDes: 'GND2', type: 'ground', x: 272, y: 256, rotation: 0, params: {} })
    .add({ id: 'sg1', refDes: 'SG1', type: 'sparkGap', x: 352, y: 192, rotation: 90, params: { vBreak: 9600, rOn: 10, rOff: 1e9, iHold: 10e-3 } })
    .add({ id: 'c1', refDes: 'C1', type: 'capacitor', x: 416, y: 160, rotation: 0, params: { capacitance: 20e-9 } })
    .add({ id: 't2', refDes: 'T2', type: 'transformer', x: 512, y: 176, rotation: 0, params: { l1: 10e-6, l2: 10e-3, coupling: 0.25 } })
    .add({ id: 'c2', refDes: 'C2', type: 'capacitor', x: 560, y: 112, rotation: 90, params: { capacitance: 25e-12 } })
    .add({ id: 'r2', refDes: 'R2', type: 'resistor', x: 560, y: 240, rotation: 90, params: { resistance: 0.1 } })
    .add({ id: 'g3', refDes: 'GND3', type: 'ground', x: 560, y: 288, rotation: 0, params: {} })
    .add({ id: 'g4', refDes: 'GND4', type: 'ground', x: 624, y: 288, rotation: 0, params: {} })
    .wire('vac', '+', 'r1', 'a')
    .wire('r1', 'b', 't1', 'p1')
    .wire('t1', 'p2', 'g1', 'gnd')
    .wire('t1', 's1', 'sg1', 'a')
    .wire('sg1', 'a', 'c1', 'a')
    .wire('c1', 'b', 't2', 'p1')
    .wire('t1', 's2', 'g2', 'gnd')
    .wire('g2', 'gnd', 'sg1', 'b')
    .wire('sg1', 'b', 't2', 'p2')
    .wire('t2', 's1', 'c2', 'b')
    .wire('c2', 'a', 'g4', 'gnd')
    .wire('t2', 's2', 'r2', 'a')
    .label('sg1', 'a', 'HV_GAP')
    .label('t2', 's1', 'SEC_HV')
    .probe(1, 'HV_GAP', 'Spark Gap HV')
    .probe(2, 'SEC_HV', 'Tesla Secondary');
  return b.doc;
}

export const PRESET_LIBRARY: PresetEntry[] = [
  {
    id: 'basic-divider-led',
    name: '1. Voltage Divider & LED Limiter',
    category: 'Basics',
    description: 'DC circuit with live SPST switch, 220Ω current limiter & SOA LED',
    doc: buildBasicDividerLed()
  },
  {
    id: 'wheatstone-bridge',
    name: '2. Wheatstone Bridge Null Balance',
    category: 'Basics',
    description: 'Classic differential resistor bridge with live RX tuning slider',
    doc: buildWheatstoneBridge()
  },
  {
    id: 'rlc-resonance-ac',
    name: '3. Series RLC Resonance (AC + Step)',
    category: 'Basics',
    description: 'Underdamped RLC tank with simultaneous square-wave ringing & Bode plot',
    doc: buildRlcResonance()
  },
  {
    id: 'bjt-ce-amp',
    name: '4. 2N2222 Common-Emitter Amplifier',
    category: 'Semiconductors',
    description: 'Voltage-divider biased NPN amplifier with AC Bode & Adjoint Noise',
    doc: buildBjtCeAmp()
  },
  {
    id: 'opamp-sallen-key',
    name: '5. TL072 Sallen-Key 1kHz LPF',
    category: 'Analog ICs',
    description: '2nd-order Butterworth active lowpass filter with finite GBW',
    doc: buildSallenKeyLpf()
  },
  {
    id: 'ne555-astable',
    name: '6. NE555 Astable LED Flasher',
    category: 'Analog ICs',
    description: 'Classic 555 timer RC relaxation oscillator driving green LED',
    doc: buildNe555Astable()
  },
  {
    id: 'rf-lmatch-smith',
    name: '7. 14.2 MHz Ham L-Match (Smith Chart)',
    category: 'RF / Ham Radio',
    description: '1-Port impedance matching network (50Ω to 200Ω) on interactive Smith Chart',
    doc: buildRfLMatch()
  },
  {
    id: 'rf-pi-lpf-2port',
    name: '8. 50Ω Chebyshev Pi LPF (2-Port S-Param)',
    category: 'RF / Ham Radio',
    description: '2-Port RF filter measuring S11, S21, S12, S22 across 1–100 MHz',
    doc: buildRfPiLpf2Port()
  },
  {
    id: 'bcd-7seg-74xx',
    name: '9. 7490 + 7447 BCD-to-7-Segment Display',
    category: '74-Series Digital',
    description: 'Benchmark 3: Event-driven decade counter & decoder driving 7-Seg LED',
    doc: buildBcdTo7Seg()
  },
  {
    id: 'bridge-rectifier-psu',
    name: '10. Rectifier + 7805 Linear PSU',
    category: 'Power',
    description: 'Peak rectifier with filter capacitor & 7805 5V regulator under 100Ω load',
    doc: buildBridgeRectifierPsu()
  },
  {
    id: 'tesla-coil',
    name: '11. Tesla Coil (Dual Transformer + Spark Gap)',
    category: 'Power',
    description: '60Hz step-up transformer charging 9.6kV spark gap & resonant air-core Tesla coil',
    doc: buildTeslaCoil()
  }
];
