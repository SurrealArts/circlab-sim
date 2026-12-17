import { getComponentPins, getPinWorldPos } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance, Point, WireSegment } from '../model/types';

function snap16(v: number): number {
  return Math.round(v / 16) * 16;
}

function addBridgedComponent(
  comps: ComponentInstance[],
  wires: WireSegment[],
  comp: ComponentInstance,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): void {
  const cx = snap16((x1 + x2) * 0.5);
  const cy = snap16((y1 + y2) * 0.5);
  const dx = x2 - x1;
  const dy = y2 - y1;
  let rot: 0 | 90 | 180 | 270 = 0;
  if (Math.abs(dx) >= Math.abs(dy)) {
    rot = dx >= 0 ? 0 : 180;
  } else {
    rot = dy >= 0 ? 90 : 270;
  }
  comp.x = cx;
  comp.y = cy;
  comp.rotation = rot;
  comps.push(comp);

  const pins = getComponentPins(comp);
  if (pins.length >= 2) {
    const p0 = getPinWorldPos(comp, pins[0]);
    const p1 = getPinWorldPos(comp, pins[1]);
    if (p0.x !== x1 || p0.y !== y1) {
      wires.push({ id: `w_${comp.id}_a`, points: [{ x: x1, y: y1 }, p0] });
    }
    if (p1.x !== x2 || p1.y !== y2) {
      wires.push({ id: `w_${comp.id}_b`, points: [{ x: x2, y: y2 }, p1] });
    }
  }
}

/**
 * Imports Falstad Circuit Simulator (`falstad.com/circuit/`) text dumps (`$ 1 ...`).
 */
export function importFalstadText(text: string): CircuitDocument {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const comps: ComponentInstance[] = [];
  const wires: WireSegment[] = [];
  const probes: CircuitDocument['probes'] = [];

  let refCounts = new Map<string, number>();
  const nextRef = (prefix: string) => {
    const c = (refCounts.get(prefix) ?? 0) + 1;
    refCounts.set(prefix, c);
    return `${prefix}${c}`;
  };

  let idIdx = 1;
  const nextId = (p: string) => `${p}_${idIdx++}`;

  for (const line of lines) {
    if (line.startsWith('$')) continue;
    const tok = line.split(/\s+/);
    const code = tok[0];
    if (tok.length < 5) continue;

    const x1 = snap16(Number(tok[1]) || 0);
    const y1 = snap16(Number(tok[2]) || 0);
    const x2 = snap16(Number(tok[3]) || 0);
    const y2 = snap16(Number(tok[4]) || 0);

    if (code === 'w') {
      const p1: Point = { x: x1, y: y1 };
      const p2: Point = { x: x2, y: y2 };
      wires.push({ id: nextId('w'), points: [p1, p2] });
    } else if (code === 'g') {
      // Falstad ground has pin at (x1, y1). Our ground pin is at (cx, cy - 16), so cy = y1 + 16
      comps.push({ id: nextId('gnd'), refDes: nextRef('GND'), type: 'ground', x: x1, y: y1 + 16, rotation: 0, params: {} });
    } else if (code === 'r') {
      const rVal = Number(tok[6]) || 1000;
      addBridgedComponent(comps, wires, {
        id: nextId('r'), refDes: nextRef('R'), type: 'resistor', x: 0, y: 0, rotation: 0, params: { resistance: rVal }
      }, x1, y1, x2, y2);
    } else if (code === 'c') {
      const cVal = Number(tok[6]) || 1e-6;
      addBridgedComponent(comps, wires, {
        id: nextId('c'), refDes: nextRef('C'), type: 'capacitor', x: 0, y: 0, rotation: 0, params: { capacitance: cVal }
      }, x1, y1, x2, y2);
    } else if (code === 'l') {
      const lVal = Number(tok[6]) || 1e-3;
      addBridgedComponent(comps, wires, {
        id: nextId('l'), refDes: nextRef('L'), type: 'inductor', x: 0, y: 0, rotation: 0, params: { inductance: lVal }
      }, x1, y1, x2, y2);
    } else if (code === 'd') {
      addBridgedComponent(comps, wires, {
        id: nextId('d'), refDes: nextRef('D'), type: 'diode', x: 0, y: 0, rotation: 0, params: { is: 2.52e-9, n: 1.752, rs: 0.568 }
      }, x1, y1, x2, y2);
    } else if (code === '162') {
      addBridgedComponent(comps, wires, {
        id: nextId('led'), refDes: nextRef('D'), type: 'led', x: 0, y: 0, rotation: 0, params: { color: 'red', maxCurrent: 0.035 }
      }, x1, y1, x2, y2);
    } else if (code === 's') {
      const closed = Number(tok[6]) === 0 ? 1 : 0; // Falstad switch: state 0 is closed
      addBridgedComponent(comps, wires, {
        id: nextId('sw'), refDes: nextRef('SW'), type: 'spst', x: 0, y: 0, rotation: 0, params: { closed }
      }, x1, y1, x2, y2);
    } else if (code === 'v' || code === 'R') {
      // Falstad v: tok[6]=waveform (0=DC, 1=AC), tok[7]=freq, tok[8]=maxVoltage, tok[9]=bias
      const wf = Number(tok[6]) || 0;
      const freq = Number(tok[7]) || 40;
      const vMax = Number(tok[8]) || 5;
      const bias = Number(tok[9]) || 0;
      // Falstad v puts (-) at (x1,y1) and (+) at (x2,y2)!
      const isAc = wf !== 0;
      const comp: ComponentInstance = isAc
        ? { id: nextId('v'), refDes: nextRef('V'), type: 'acSource', x: 0, y: 0, rotation: 0, params: { amplitude: vMax, freq, dcOffset: bias, acMag: 1, waveform: 'sine' } }
        : { id: nextId('v'), refDes: nextRef('V'), type: 'dcVoltage', x: 0, y: 0, rotation: 0, params: { voltage: vMax } };
      // Align '+' (pin 0, dy=-32) with (x2,y2) and '-' (pin 1, dy=+32) with (x1,y1)
      const cx = snap16((x1 + x2) * 0.5);
      const cy = snap16((y1 + y2) * 0.5);
      let rot: 0 | 90 | 180 | 270 = 0;
      if (Math.abs(y2 - y1) >= Math.abs(x2 - x1)) {
        rot = y2 < y1 ? 0 : 180; // pin0 dy=-32 points up toward smaller y
      } else {
        rot = x2 > x1 ? 90 : 270; // pin0 rotated 90 CW points +x
      }
      comp.x = cx;
      comp.y = cy;
      comp.rotation = rot;
      comps.push(comp);
      const pins = getComponentPins(comp);
      const pPlus = getPinWorldPos(comp, pins[0]);
      const pMinus = getPinWorldPos(comp, pins[1]);
      if (pPlus.x !== x2 || pPlus.y !== y2) wires.push({ id: nextId('w'), points: [{ x: x2, y: y2 }, pPlus] });
      if (pMinus.x !== x1 || pMinus.y !== y1) wires.push({ id: nextId('w'), points: [{ x: x1, y: y1 }, pMinus] });
    }
  }

  return {
    version: 1,
    title: 'Imported Falstad Circuit',
    components: comps,
    wires,
    netLabels: [],
    probes,
    sliders: [],
    params: {},
    directives: [],
    subcircuits: []
  };
}
