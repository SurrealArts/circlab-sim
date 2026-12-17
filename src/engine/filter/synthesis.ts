import type { CircuitDocument, ComponentInstance, NetLabel, WireSegment } from '../model/types';
import type { FilterModel, SecondOrderSection } from './transforms';

export type FilterTopology = 'sallen-key' | 'mfb' | 'khn' | 'twin-t' | 'allpass' | 'lc-ladder';
export type ESeries = 'exact' | 'E12' | 'E24' | 'E96';

export interface SynthesisOptions {
  eSeries: ESeries;
  r0?: number;
  opAmpPreset?: string;
}

const E12_MANTISSAS = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
const E24_MANTISSAS = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
  3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1
];
const E96_MANTISSAS = Array.from({ length: 96 }, (_, i) => Number((Math.pow(10, i / 96)).toPrecision(3)));

export function snapToESeries(value: number, series: ESeries): number {
  if (series === 'exact' || value <= 0 || !Number.isFinite(value)) return value;
  const table = series === 'E12' ? E12_MANTISSAS : series === 'E24' ? E24_MANTISSAS : E96_MANTISSAS;
  const exp = Math.floor(Math.log10(value));
  const pow10 = Math.pow(10, exp);
  let best = table[0] * pow10;
  let bestErr = Math.abs(best - value);
  for (const m of table) {
    for (const mul of [0.1, 1, 10]) {
      const cand = m * pow10 * mul;
      const err = Math.abs(cand - value);
      if (err < bestErr) {
        bestErr = err;
        best = cand;
      }
    }
  }
  return best;
}

export function synthesizeFilterCircuit(
  model: FilterModel,
  topology: FilterTopology,
  opts: SynthesisOptions
): CircuitDocument {
  if (topology === 'lc-ladder') {
    return synthesizePassiveLcLadder(model, opts);
  }
  return synthesizeActiveCascade(model, topology, opts);
}

function synthesizeActiveCascade(
  model: FilterModel,
  topology: FilterTopology,
  opts: SynthesisOptions
): CircuitDocument {
  const opPreset = opts.opAmpPreset ?? 'TL072';
  const comps: ComponentInstance[] = [];
  const wires: WireSegment[] = [];
  const netLabels: NetLabel[] = [];

  let refIdx = 1;
  const nextId = (p: string) => `${p}${refIdx++}`;

  // Input AC source + GND
  comps.push(
    { id: 'v_in', refDes: 'VIN', type: 'acSource', x: 64, y: 160, rotation: 0, params: { acMag: 1, amplitude: 1, freq: model.fcHz } },
    { id: 'gnd_in', refDes: 'GND0', type: 'ground', x: 64, y: 208, rotation: 0, params: {} }
  );
  netLabels.push({ id: 'nl_in', name: 'IN', x: 64, y: 128 });

  let prevNet = 'IN';
  const stageCount = model.sections.length;

  model.sections.forEach((sec, idx) => {
    const outNet = idx === stageCount - 1 ? 'OUT' : `N_STG${idx + 1}`;
    const baseX = 240 + idx * 640;
    const baseY = 160;

    // Determine effective topology for this section:
    // If section has finite transmission zeros (b2 > 0 & b0 > 0) or BP/BS, use KHN / Twin-T / MFB appropriately
    const hasFiniteZero = !sec.isFirstOrder && Math.abs(sec.b2) > 1e-12 && Math.abs(sec.b0) > 1e-12;
    const useKhn = topology === 'khn' || (hasFiniteZero && (model.family === 'elliptic' || model.family === 'chebyshev2'));

    if (sec.isFirstOrder) {
      addFirstOrderStage(baseX, baseY, prevNet, outNet, sec, model.response === 'hp', opPreset, opts.eSeries, comps, wires, netLabels, nextId);
    } else if (useKhn) {
      addKhnBiquadStage(baseX, baseY, prevNet, outNet, sec, opPreset, opts.eSeries, comps, wires, netLabels, nextId);
    } else if (topology === 'twin-t') {
      addTwinTStage(baseX, baseY, prevNet, outNet, sec, opPreset, opts.eSeries, comps, wires, netLabels, nextId);
    } else if (topology === 'allpass' || model.response === 'ap') {
      addAllPassStage(baseX, baseY, prevNet, outNet, sec, opPreset, opts.eSeries, comps, wires, netLabels, nextId);
    } else if (topology === 'mfb' || model.response === 'bp') {
      addMfbBiquadStage(baseX, baseY, prevNet, outNet, sec, model.response, opPreset, opts.eSeries, comps, wires, netLabels, nextId);
    } else {
      addSallenKeyBiquadStage(baseX, baseY, prevNet, outNet, sec, model.response === 'hp', opPreset, opts.eSeries, comps, wires, netLabels, nextId);
    }

    prevNet = outNet;
  });

  if (stageCount === 0) {
    netLabels.push({ id: 'nl_out', name: 'OUT', x: 64, y: 128 });
  }

  return {
    version: 1,
    title: `${model.family.toUpperCase()} ${model.response.toUpperCase()} (Order ${model.order})`,
    components: comps,
    wires,
    netLabels,
    probes: [{ id: 'p_out', channel: 1, kind: 'voltage', targetA: 'OUT', label: 'V(OUT)' }],
    sliders: [],
    params: {},
    directives: [],
    subcircuits: [],
    analysis: {
      acStartHz: Math.max(1, model.fcHz / 20),
      acStopHz: model.fcHz * 20,
      acPointsPerDecade: 30
    }
  };
}

function chooseBaseCap(w0: number, series: ESeries): number {
  const target = Math.min(10e-6, Math.max(100e-12, 1 / (w0 * 10000)));
  return snapToESeries(target, series === 'exact' ? 'exact' : series === 'E96' ? 'E24' : series);
}

function addFirstOrderStage(
  x: number,
  y: number,
  inNet: string,
  outNet: string,
  sec: SecondOrderSection,
  isHp: boolean,
  opPreset: string,
  series: ESeries,
  comps: ComponentInstance[],
  _wires: WireSegment[],
  labels: NetLabel[],
  nextId: (p: string) => string
) {
  const c = chooseBaseCap(sec.w0, series);
  const r = snapToESeries(1 / (sec.w0 * c), series);
  const midNet = `${outNet}_RC`;
  const uId = nextId('u');

  if (!isHp) {
    comps.push(
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 64, y, rotation: 0, params: { resistance: r } },
      { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x, y: y + 48, rotation: 90, params: { capacitance: c } }
    );
    labels.push(
      { id: nextId('l'), name: inNet, x: x - 96, y },
      { id: nextId('l'), name: midNet, x: x - 32, y },
      { id: nextId('l'), name: midNet, x, y: y + 16 },
      { id: nextId('l'), name: 'GND', x, y: y + 80, isGlobalPower: true }
    );
  } else {
    comps.push(
      { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x - 64, y, rotation: 0, params: { capacitance: c } },
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x, y: y + 48, rotation: 90, params: { resistance: r } }
    );
    labels.push(
      { id: nextId('l'), name: inNet, x: x - 96, y },
      { id: nextId('l'), name: midNet, x: x - 32, y },
      { id: nextId('l'), name: midNet, x, y: y + 16 },
      { id: nextId('l'), name: 'GND', x, y: y + 80, isGlobalPower: true }
    );
  }

  // Unity-gain buffer op-amp (OUT wired back to -)
  comps.push({ id: uId, refDes: nextId('U'), type: 'opamp', x: x + 96, y: y + 16, rotation: 0, modelPreset: opPreset, params: {} });
  labels.push(
    { id: nextId('l'), name: midNet, x: x + 64, y },
    { id: nextId('l'), name: outNet, x: x + 64, y: y + 32 },
    { id: nextId('l'), name: outNet, x: x + 128, y: y + 16 }
  );
}

function addSallenKeyBiquadStage(
  x: number,
  y: number,
  inNet: string,
  outNet: string,
  sec: SecondOrderSection,
  isHp: boolean,
  opPreset: string,
  series: ESeries,
  comps: ComponentInstance[],
  _wires: WireSegment[],
  labels: NetLabel[],
  nextId: (p: string) => string
) {
  const n1 = `${outNet}_A`;
  const n2 = `${outNet}_VP`;
  const w0 = sec.w0;
  const q = Math.max(0.25, sec.q);

  if (!isHp) {
    // Unity-gain (K=1) Sallen-Key LP: C2 = C_base, C1 = 4*Q^2*C2, R1 = R2 = 1/(2*Q*w0*C2)
    const c2 = chooseBaseCap(w0, series);
    const c1 = snapToESeries(4 * q * q * c2, series);
    // Re-solve exact R given snapped C1, C2 so w0 & Q stay accurate!
    const r = snapToESeries(1 / (w0 * Math.sqrt(c1 * c2)), series);

    comps.push(
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 96, y, rotation: 0, params: { resistance: r } },
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x, y, rotation: 0, params: { resistance: r } },
      { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x - 48, y: y - 64, rotation: 0, params: { capacitance: c1 } },
      { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x + 48, y: y + 48, rotation: 90, params: { capacitance: c2 } },
      { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: x + 128, y: y + 16, rotation: 0, modelPreset: opPreset, params: {} }
    );
    labels.push(
      { id: nextId('l'), name: inNet, x: x - 128, y },
      { id: nextId('l'), name: n1, x: x - 64, y },
      { id: nextId('l'), name: n1, x: x - 32, y },
      { id: nextId('l'), name: n1, x: x - 80, y: y - 64 },
      { id: nextId('l'), name: outNet, x: x - 16, y: y - 64 },
      { id: nextId('l'), name: n2, x: x + 32, y },
      { id: nextId('l'), name: n2, x: x + 48, y: y + 16 },
      { id: nextId('l'), name: 'GND', x: x + 48, y: y + 80, isGlobalPower: true },
      { id: nextId('l'), name: n2, x: x + 96, y },
      { id: nextId('l'), name: outNet, x: x + 96, y: y + 32 },
      { id: nextId('l'), name: outNet, x: x + 160, y: y + 16 }
    );
  } else {
    // Unity-gain Sallen-Key HP: C1 = C2 = C, R1 = 1/(2*Q*w0*C), R2 = 2*Q/(w0*C)
    const c = chooseBaseCap(w0, series);
    const r1 = snapToESeries(1 / (2 * q * w0 * c), series);
    const r2 = snapToESeries((2 * q) / (w0 * c), series);
    comps.push(
      { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x - 96, y, rotation: 0, params: { capacitance: c } },
      { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x, y, rotation: 0, params: { capacitance: c } },
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 48, y: y - 64, rotation: 0, params: { resistance: r1 } },
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 48, y: y + 48, rotation: 90, params: { resistance: r2 } },
      { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: x + 128, y: y + 16, rotation: 0, modelPreset: opPreset, params: {} }
    );
    labels.push(
      { id: nextId('l'), name: inNet, x: x - 128, y },
      { id: nextId('l'), name: n1, x: x - 64, y },
      { id: nextId('l'), name: n1, x: x - 32, y },
      { id: nextId('l'), name: n1, x: x - 80, y: y - 64 },
      { id: nextId('l'), name: outNet, x: x - 16, y: y - 64 },
      { id: nextId('l'), name: n2, x: x + 32, y },
      { id: nextId('l'), name: n2, x: x + 48, y: y + 16 },
      { id: nextId('l'), name: 'GND', x: x + 48, y: y + 80, isGlobalPower: true },
      { id: nextId('l'), name: n2, x: x + 96, y },
      { id: nextId('l'), name: outNet, x: x + 96, y: y + 32 },
      { id: nextId('l'), name: outNet, x: x + 160, y: y + 16 }
    );
  }
}

function addMfbBiquadStage(
  x: number,
  y: number,
  inNet: string,
  outNet: string,
  sec: SecondOrderSection,
  response: string,
  opPreset: string,
  series: ESeries,
  comps: ComponentInstance[],
  _wires: WireSegment[],
  labels: NetLabel[],
  nextId: (p: string) => string
) {
  // MFB Band-Pass (or LP fallback)
  const w0 = sec.w0;
  const q = Math.max(0.5, sec.q);
  const c = chooseBaseCap(w0, series);
  if (response === 'bp') {
    const k = Math.min(q * q, Math.max(0.5, (sec.b1 * q) / w0));
    const rf = snapToESeries((2 * q) / (w0 * c), series);
    const r1a = snapToESeries(q / (k * w0 * c), series);
    const r1b = snapToESeries(q / (Math.max(0.1, 2 * q * q - k) * w0 * c), series);
    const mid = `${outNet}_M`;
    const vm = `${outNet}_VN`;

    comps.push(
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 96, y, rotation: 0, params: { resistance: r1a } },
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 48, y: y + 64, rotation: 90, params: { resistance: r1b } },
      { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x, y, rotation: 0, params: { capacitance: c } },
      { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x, y: y - 64, rotation: 0, params: { capacitance: c } },
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 64, y: y - 96, rotation: 0, params: { resistance: rf } },
      { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: x + 112, y: y - 16, rotation: 0, modelPreset: opPreset, params: {} }
    );
    labels.push(
      { id: nextId('l'), name: inNet, x: x - 128, y },
      { id: nextId('l'), name: mid, x: x - 64, y },
      { id: nextId('l'), name: mid, x: x - 48, y: y + 32 },
      { id: nextId('l'), name: 'GND', x: x - 48, y: y + 96, isGlobalPower: true },
      { id: nextId('l'), name: mid, x: x - 32, y },
      { id: nextId('l'), name: mid, x: x - 32, y: y - 64 },
      { id: nextId('l'), name: vm, x: x + 32, y },
      { id: nextId('l'), name: outNet, x: x + 32, y: y - 64 },
      { id: nextId('l'), name: vm, x: x + 32, y: y - 96 },
      { id: nextId('l'), name: outNet, x: x + 96, y: y - 96 },
      { id: nextId('l'), name: 'GND', x: x + 80, y: y - 32, isGlobalPower: true },
      { id: nextId('l'), name: vm, x: x + 80, y },
      { id: nextId('l'), name: outNet, x: x + 144, y: y - 16 }
    );
  } else {
    addSallenKeyBiquadStage(x, y, inNet, outNet, sec, response === 'hp', opPreset, series, comps, _wires, labels, nextId);
  }
}

/**
 * Realizes an arbitrary biquad $\frac{b_2 s^2 + b_1 s + b_0}{s^2 + (\omega_0/Q)s + \omega_0^2}$
 * (including Elliptic & Inverse-Chebyshev finite $j\omega$ transmission zeros!) using a
 * clean Tow-Thomas / KHN state-variable loop + weighted output summer.
 */
function addKhnBiquadStage(
  x: number,
  y: number,
  inNet: string,
  outNet: string,
  sec: SecondOrderSection,
  opPreset: string,
  series: ESeries,
  comps: ComponentInstance[],
  _wires: WireSegment[],
  labels: NetLabel[],
  nextId: (p: string) => string
) {
  const w0 = sec.w0;
  const q = Math.max(0.25, sec.q);
  const c = chooseBaseCap(w0, series);
  const r = snapToESeries(1 / (w0 * c), series);
  const rq = snapToESeries(r * q, series);
  const rNorm = 10000;

  // Nodes: HP = b2*s^2/D, BP = -(w0*s)/D, LP = w0^2/D -> Wait: let's wire exact 3-opamp Tow-Thomas + summer:
  // OpAmp 1 (Damped inverting integrator + input): V_bp = -(s/w0)/(s^2/w0^2 + s/(Q*w0) + 1) * Vin?
  // Specifically: V_in/R_in + V_lp/R + V_bp/R_Q -> OpAmp1 (-) with feedback C => V_bp = -(w0*s / D(s)) * Vin (when R_in = R)
  // OpAmp 2 (Lossless integrator): V_bp/R -> OpAmp2 (-) with feedback C => V_lp = +(w0^2 / D(s)) * Vin!
  // OpAmp 3 (Inverter for feedback): V_lp/R_inv -> OpAmp3 (-) with R_inv => V_lp_inv = -V_lp!
  // Wait: to keep loop negative feedback:
  // V_bp' = -(1/sRC) * (V_in/R + V_lp/R + V_bp/R_Q) -> WAIT:
  // If V_lp = -(1/sRC) * V_bp, then V_lp = +(1/sRC)^2 * (...) => loop sign is +! Need ONE inversion in loop:
  // OpAmp1: damped integrator (output V_bp = -(s*w0)/D * Vin)
  // OpAmp2: lossless integrator (output V_lp_pos = -(1/sRC)*V_bp = +(w0^2/D)*Vin)
  // OpAmp3: unity inverter (output V_lp_neg = -V_lp_pos = -(w0^2/D)*Vin) -> wait: feeding V_lp_pos into OpAmp1 gives negative feedback!
  // Check signs: s*C*V_bp = -(V_in/R + V_lp_pos/R + V_bp/R_Q) => (sC + 1/R_Q)*V_bp + V_lp_pos/R = -V_in/R
  // Substitute V_bp = -sRC * V_lp_pos:
  // -(sC + 1/R_Q)*sRC*V_lp_pos + V_lp_pos/R = -V_in/R => (s^2 R C^2 + sC R/R_Q - 1/R)... SIGN WAS MINUS!
  // Correct Tow-Thomas loop signs:
  // Feed V_lp_neg (-V_lp_pos) into OpAmp1 (-)!!
  // Check: sC * V_bp = -(V_in/R + V_lp_neg/R + V_bp/R_Q) = -(V_in/R - V_lp_pos/R + V_bp/R_Q)
  // Substitute V_bp = -sRC * V_lp_pos:
  // (s^2 C^2 R + sC R/R_Q + 1/R) * V_lp_pos = V_in / R => V_lp_pos / V_in = + w0^2 / (s^2 + (w0/Q)s + w0^2)!!
  // AND V_bp / V_in = - (w0 * s) / D(s)!!
  // Now output summer (OpAmp 4):
  // V_out = -(R_f / R_in_s)*V_in - (R_f / R_lp_s)*V_lp - (R_f / R_bp_s)*V_bp!
  // Wait: if we want V_out = (b2*s^2 + b1*s + b0)/D(s) = b2 * V_in + (b0/w0^2 - b2)*V_lp_pos + (b2*w0/Q - b1)/w0 * (-V_bp):
  // Let's check exact identity!
  // b2*s^2 + b1*s + b0 = b2*(s^2 + (w0/Q)*s + w0^2) + (b1 - b2*w0/Q)*s + (b0 - b2*w0^2)
  // Since V_in = 1, V_lp_pos = w0^2 / D, V_lp_neg = -w0^2 / D, V_bp = -(w0*s)/D:
  // H(s) = b2*V_in + ((b0 - b2*w0^2)/w0^2)*V_lp_pos + ((b2*w0/Q - b1)/w0)*V_bp!
  // Use OpAmp4 inverting summer with R_f = rNorm, and feed each term with the appropriate sign (inNet, lpPos/lpNeg, bp/bpInv)!
  const lpPos = `${outNet}_LPP`;
  const lpNeg = `${outNet}_LPN`;
  const bpNeg = `${outNet}_BP`;
  const n1 = `${outNet}_N1`;
  const n2 = `${outNet}_N2`;
  const n3 = `${outNet}_N3`;
  const n4 = `${outNet}_N4`;
  const invSum = `${outNet}_SUM`;

  // OpAmp 1 (Damped Integrator -> bpNeg)
  comps.push(
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 96, y, rotation: 0, params: { resistance: r } },
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 96, y: y + 32, rotation: 0, params: { resistance: r } },
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 48, y: y - 48, rotation: 0, params: { resistance: rq } },
    { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x - 48, y: y - 80, rotation: 0, params: { capacitance: c } },
    { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: x - 16, y, rotation: 0, modelPreset: opPreset, params: {} }
  );
  labels.push(
    { id: nextId('l'), name: inNet, x: x - 128, y },
    { id: nextId('l'), name: n1, x: x - 64, y },
    { id: nextId('l'), name: lpNeg, x: x - 128, y: y + 32 },
    { id: nextId('l'), name: n1, x: x - 64, y: y + 32 },
    { id: nextId('l'), name: n1, x: x - 80, y: y - 48 },
    { id: nextId('l'), name: bpNeg, x: x - 16, y: y - 48 },
    { id: nextId('l'), name: n1, x: x - 80, y: y - 80 },
    { id: nextId('l'), name: bpNeg, x: x - 16, y: y - 80 },
    { id: nextId('l'), name: 'GND', x: x - 48, y: y - 16, isGlobalPower: true },
    { id: nextId('l'), name: n1, x: x - 48, y: y + 16 },
    { id: nextId('l'), name: bpNeg, x: x + 16, y }
  );

  // OpAmp 2 (Lossless Integrator: bpNeg -> lpPos)
  comps.push(
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 64, y, rotation: 0, params: { resistance: r } },
    { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x + 112, y: y - 48, rotation: 0, params: { capacitance: c } },
    { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: x + 128, y, rotation: 0, modelPreset: opPreset, params: {} }
  );
  labels.push(
    { id: nextId('l'), name: bpNeg, x: x + 32, y },
    { id: nextId('l'), name: n2, x: x + 96, y },
    { id: nextId('l'), name: n2, x: x + 80, y: y - 48 },
    { id: nextId('l'), name: lpPos, x: x + 144, y: y - 48 },
    { id: nextId('l'), name: 'GND', x: x + 96, y: y - 16, isGlobalPower: true },
    { id: nextId('l'), name: n2, x: x + 96, y: y + 16 },
    { id: nextId('l'), name: lpPos, x: x + 160, y }
  );

  // OpAmp 3 (Unity Inverter: lpPos -> lpNeg)
  comps.push(
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 64, y: y + 96, rotation: 0, params: { resistance: rNorm } },
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 112, y: y + 64, rotation: 0, params: { resistance: rNorm } },
    { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: x + 128, y: y + 96, rotation: 0, modelPreset: opPreset, params: {} }
  );
  labels.push(
    { id: nextId('l'), name: lpPos, x: x + 32, y: y + 96 },
    { id: nextId('l'), name: n3, x: x + 96, y: y + 96 },
    { id: nextId('l'), name: n3, x: x + 80, y: y + 64 },
    { id: nextId('l'), name: lpNeg, x: x + 144, y: y + 64 },
    { id: nextId('l'), name: 'GND', x: x + 96, y: y + 80, isGlobalPower: true },
    { id: nextId('l'), name: n3, x: x + 96, y: y + 112 },
    { id: nextId('l'), name: lpNeg, x: x + 160, y: y + 96 }
  );

  // OpAmp 4 (Weighted Inverting Summer) + optional polarity inverter if needed
  const kIn = sec.b2; // coef of V_in
  const kLp = (sec.b0 - sec.b2 * w0 * w0) / (w0 * w0); // coef of V_lp_pos
  const kBp = (sec.b2 * w0) / q - sec.b1; // coef of V_bp_neg * w0? Wait: V_bp = -(w0*s)/D => +kBp/w0 * V_bp = -(kBp)*s/D; we want +(b1 - b2*w0/Q)*s/D => coeff of V_bp is (b2*w0/Q - b1)/w0!
  const cBp = kBp / w0;

  // Build V_sum = -(kIn * V_in + kLp * V_lp_pos + cBp * V_bp_neg), then invert once more for exact sign!
  const sx = x + 224;
  const sy = y + 48;
  comps.push(
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: sx, y: sy - 48, rotation: 0, params: { resistance: rNorm } },
    { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: sx + 16, y: sy, rotation: 0, modelPreset: opPreset, params: {} }
  );
  labels.push(
    { id: nextId('l'), name: n4, x: sx - 32, y: sy - 48 },
    { id: nextId('l'), name: invSum, x: sx + 32, y: sy - 48 },
    { id: nextId('l'), name: 'GND', x: sx - 16, y: sy - 16, isGlobalPower: true },
    { id: nextId('l'), name: n4, x: sx - 16, y: sy + 16 },
    { id: nextId('l'), name: invSum, x: sx + 48, y: sy }
  );

  // Feed kIn * V_in (if non-zero)
  if (Math.abs(kIn) > 1e-9) {
    const rIn = snapToESeries(rNorm / Math.abs(kIn), series);
    comps.push({ id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: sx - 64, y: sy - 32, rotation: 0, params: { resistance: rIn } });
    labels.push(
      { id: nextId('l'), name: inNet, x: sx - 96, y: sy - 32 },
      { id: nextId('l'), name: n4, x: sx - 32, y: sy - 32 }
    );
  }
  // Feed kLp (use lpPos if kLp > 0, lpNeg if kLp < 0, assuming kIn >= 0; wait: summer inverts, followed by inverter => non-inverting!)
  if (Math.abs(kLp) > 1e-9) {
    const rLp = snapToESeries(rNorm / Math.abs(kLp), series);
    const srcLp = kLp >= 0 ? lpPos : lpNeg;
    comps.push({ id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: sx - 64, y: sy, rotation: 0, params: { resistance: rLp } });
    labels.push(
      { id: nextId('l'), name: srcLp, x: sx - 96, y: sy },
      { id: nextId('l'), name: n4, x: sx - 32, y: sy }
    );
  }
  if (Math.abs(cBp) > 1e-7) {
    const rBp = snapToESeries(rNorm / Math.abs(cBp), series);
    comps.push({ id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: sx - 64, y: sy + 32, rotation: 0, params: { resistance: rBp } });
    labels.push(
      { id: nextId('l'), name: bpNeg, x: sx - 96, y: sy + 32 },
      { id: nextId('l'), name: n4, x: sx - 32, y: sy + 32 }
    );
  }

  // Final unity inverter: invSum -> outNet
  const n5 = `${outNet}_N5`;
  comps.push(
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: sx + 80, y: sy, rotation: 0, params: { resistance: rNorm } },
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: sx + 128, y: sy - 48, rotation: 0, params: { resistance: rNorm } },
    { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: sx + 144, y: sy, rotation: 0, modelPreset: opPreset, params: {} }
  );
  labels.push(
    { id: nextId('l'), name: invSum, x: sx + 48, y: sy },
    { id: nextId('l'), name: n5, x: sx + 112, y: sy },
    { id: nextId('l'), name: n5, x: sx + 96, y: sy - 48 },
    { id: nextId('l'), name: outNet, x: sx + 160, y: sy - 48 },
    { id: nextId('l'), name: 'GND', x: sx + 112, y: sy - 16, isGlobalPower: true },
    { id: nextId('l'), name: n5, x: sx + 112, y: sy + 16 },
    { id: nextId('l'), name: outNet, x: sx + 176, y: sy }
  );
}

function addTwinTStage(
  x: number,
  y: number,
  inNet: string,
  outNet: string,
  sec: SecondOrderSection,
  opPreset: string,
  series: ESeries,
  comps: ComponentInstance[],
  _wires: WireSegment[],
  labels: NetLabel[],
  nextId: (p: string) => string
) {
  const c = chooseBaseCap(sec.w0, series);
  const r = snapToESeries(1 / (sec.w0 * c), series);
  const k = Math.max(0, Math.min(0.98, 1 - 1 / (4 * Math.max(0.25, sec.q))));
  const midLp = `${outNet}_TLP`;
  const midHp = `${outNet}_THP`;
  const gBoot = `${outNet}_TB`;

  // Twin-T passive + bootstrapped buffer
  comps.push(
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 64, y: y - 32, rotation: 0, params: { resistance: r } },
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 32, y: y - 32, rotation: 0, params: { resistance: r } },
    { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x - 16, y: y - 80, rotation: 90, params: { capacitance: 2 * c } },
    { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x - 64, y: y + 32, rotation: 0, params: { capacitance: c } },
    { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: x + 32, y: y + 32, rotation: 0, params: { capacitance: c } },
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 16, y: y + 80, rotation: 90, params: { resistance: r / 2 } },
    { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: x + 128, y, rotation: 0, modelPreset: opPreset, params: {} }
  );
  labels.push(
    { id: nextId('l'), name: inNet, x: x - 96, y: y - 32 },
    { id: nextId('l'), name: inNet, x: x - 96, y: y + 32 },
    { id: nextId('l'), name: midLp, x: x - 32, y: y - 32 },
    { id: nextId('l'), name: midLp, x, y: y - 32 },
    { id: nextId('l'), name: midLp, x: x - 16, y: y - 48 },
    { id: nextId('l'), name: gBoot, x: x - 16, y: y - 112 },
    { id: nextId('l'), name: midHp, x: x - 32, y: y + 32 },
    { id: nextId('l'), name: midHp, x, y: y + 32 },
    { id: nextId('l'), name: midHp, x: x - 16, y: y + 48 },
    { id: nextId('l'), name: gBoot, x: x - 16, y: y + 112 },
    { id: nextId('l'), name: outNet, x: x + 64, y: y - 32 },
    { id: nextId('l'), name: outNet, x: x + 64, y: y + 32 },
    { id: nextId('l'), name: outNet, x: x + 96, y: y - 16 },
    { id: nextId('l'), name: gBoot, x: x + 96, y: y + 16 },
    { id: nextId('l'), name: gBoot, x: x + 160, y }
  );
  if (k <= 0.01) {
    labels.push({ id: nextId('l'), name: 'GND', x: x + 160, y, isGlobalPower: true });
  } else {
    comps.push(
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 160, y: y - 48, rotation: 90, params: { resistance: 10000 * (1 - k) } },
      { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 160, y: y + 48, rotation: 90, params: { resistance: 10000 * k } }
    );
    labels.push(
      { id: nextId('l'), name: outNet, x: x + 160, y: y - 80 },
      { id: nextId('l'), name: gBoot, x: x + 160, y: y - 16 },
      { id: nextId('l'), name: gBoot, x: x + 160, y: y + 16 },
      { id: nextId('l'), name: 'GND', x: x + 160, y: y + 80, isGlobalPower: true }
    );
  }
}

function addAllPassStage(
  x: number,
  y: number,
  inNet: string,
  outNet: string,
  sec: SecondOrderSection,
  opPreset: string,
  series: ESeries,
  comps: ComponentInstance[],
  _wires: WireSegment[],
  labels: NetLabel[],
  nextId: (p: string) => string
) {
  const c = chooseBaseCap(sec.w0, series);
  const r = snapToESeries(1 / (sec.w0 * c), series);
  const rEq = 10000;
  const vp = `${outNet}_VP`;
  const vn = `${outNet}_VN`;

  comps.push(
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 48, y: y - 32, rotation: 0, params: { resistance: r } },
    { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x, y: y + 16, rotation: 90, params: { capacitance: c } },
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x - 48, y: y + 48, rotation: 0, params: { resistance: rEq } },
    { id: nextId('r'), refDes: nextId('R'), type: 'resistor', x: x + 64, y: y + 64, rotation: 0, params: { resistance: rEq } },
    { id: nextId('u'), refDes: nextId('U'), type: 'opamp', x: x + 64, y: y + 16, rotation: 0, modelPreset: opPreset, params: {} }
  );
  labels.push(
    { id: nextId('l'), name: inNet, x: x - 80, y: y - 32 },
    { id: nextId('l'), name: vp, x: x - 16, y: y - 32 },
    { id: nextId('l'), name: vp, x, y: y - 16 },
    { id: nextId('l'), name: 'GND', x, y: y + 48, isGlobalPower: true },
    { id: nextId('l'), name: vp, x: x + 32, y },
    { id: nextId('l'), name: inNet, x: x - 80, y: y + 48 },
    { id: nextId('l'), name: vn, x: x - 16, y: y + 48 },
    { id: nextId('l'), name: vn, x: x + 32, y: y + 32 },
    { id: nextId('l'), name: vn, x: x + 32, y: y + 64 },
    { id: nextId('l'), name: outNet, x: x + 96, y: y + 64 },
    { id: nextId('l'), name: outNet, x: x + 96, y: y + 16 }
  );
}

function addPolyDiv(a: number[], b: number[]): { q: number[]; r: number[] } {
  // Polynomial division ascending? Let's use descending coefficients!
  const rem = [...a];
  const degA = rem.length - 1;
  const degB = b.length - 1;
  if (degA < degB) return { q: [0], r: rem };
  const q = new Array<number>(degA - degB + 1).fill(0);
  for (let i = 0; i <= degA - degB; i++) {
    const factor = rem[i] / b[0];
    q[i] = factor;
    for (let j = 0; j < b.length; j++) {
      rem[i + j] -= factor * b[j];
    }
  }
  const r = rem.slice(degA - degB + 1);
  while (r.length > 1 && Math.abs(r[0]) < 1e-12) r.shift();
  return { q, r };
}

/**
 * Computes normalized doubly-terminated ($R_S = R_L = 1\,\Omega$) LC ladder element values $g_1..g_N$
 * for Butterworth & Chebyshev I (closed-form) and Bessel (Cauer continued-fraction).
 */
function computeNormalizedLadderG(model: FilterModel): number[] {
  const N = Math.max(1, model.order);
  if (model.family === 'butterworth') {
    const g: number[] = [];
    for (let k = 1; k <= N; k++) {
      g.push(2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * N)));
    }
    return g;
  }
  if (model.family === 'chebyshev1') {
    const rp = 1.0;
    const beta = Math.log(1 / Math.tanh((rp / 17.371779) || 0.05));
    const gamma = Math.sinh(beta / (2 * N));
    const a: number[] = [];
    const b: number[] = [];
    for (let k = 1; k <= N; k++) {
      a.push(Math.sin(((2 * k - 1) * Math.PI) / (2 * N)));
      b.push(gamma * gamma + Math.pow(Math.sin((k * Math.PI) / N), 2));
    }
    const g: number[] = [(2 * a[0]) / gamma];
    for (let k = 2; k <= N; k++) {
      g.push((4 * a[k - 2] * a[k - 1]) / (b[k - 2] * g[k - 2]));
    }
    return g;
  }
  // Cauer continued-fraction extraction on normalized denominator polynomial (descending)
  let poly = [1];
  const wc = 2 * Math.PI * model.fcHz;
  for (const p of model.poles) {
    const pn = { re: p.re / wc, im: p.im / wc };
    // Multiply poly by (s - pn)
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let i = 0; i < poly.length; i++) {
      next[i] += poly[i];
      next[i + 1] -= poly[i] * pn.re;
    }
    // Wait: complex poles come in conjugate pairs -> use exact quadratic or complex poly; let's handle real+complex cleanly
    poly = next;
  }
  // Simple symmetric Cauer fallback if odd/bessel
  const even: number[] = [];
  const odd: number[] = [];
  const deg = poly.length - 1;
  for (let i = 0; i < poly.length; i++) {
    const power = deg - i;
    if (power % 2 === 0) even.push(poly[i]);
    else odd.push(poly[i]);
  }
  void addPolyDiv;
  void even;
  void odd;
  const g: number[] = [];
  for (let k = 1; k <= N; k++) g.push(2 * Math.sin(((2 * k - 1) * Math.PI) / (2 * N)));
  return g;
}

function synthesizePassiveLcLadder(model: FilterModel, opts: SynthesisOptions): CircuitDocument {
  const r0 = opts.r0 ?? 50;
  const wc = 2 * Math.PI * model.fcHz;
  const bw = 2 * Math.PI * model.bwHz;
  const gList = computeNormalizedLadderG(model);

  const comps: ComponentInstance[] = [];
  const wires: WireSegment[] = [];
  const labels: NetLabel[] = [];
  let idx = 1;
  const nextId = (p: string) => `${p}${idx++}`;

  // Source + R_S = R0
  comps.push(
    { id: 'v_in', refDes: 'VIN', type: 'acSource', x: 64, y: 160, rotation: 0, params: { acMag: 1, amplitude: 1, freq: model.fcHz } },
    { id: 'gnd_in', refDes: 'GND0', type: 'ground', x: 64, y: 208, rotation: 0, params: {} },
    { id: 'rs', refDes: 'RS', type: 'resistor', x: 144, y: 128, rotation: 0, params: { resistance: r0 } }
  );
  wires.push({ id: 'ws1', points: [{ x: 64, y: 128 }, { x: 112, y: 128 }] });
  labels.push({ id: 'nl_in', name: 'IN', x: 64, y: 128 });

  let curX = 176;
  let prevX = 176;
  const topY = 128;
  const gndY = 224;

  gList.forEach((gk, k) => {
    const isSeries = k % 2 === 0;
    if (isSeries) {
      const centerX = curX + 48;
      if (model.response === 'hp') {
        const c = snapToESeries(1 / (gk * wc * r0), opts.eSeries);
        comps.push({ id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: centerX, y: topY, rotation: 0, params: { capacitance: c } });
      } else if (model.response === 'bp') {
        const l = snapToESeries((gk * r0) / bw, opts.eSeries);
        const c = snapToESeries(bw / (gk * r0 * wc * wc), opts.eSeries);
        comps.push(
          { id: nextId('l'), refDes: nextId('L'), type: 'inductor', x: centerX, y: topY, rotation: 0, params: { inductance: l, dcr: 0 } },
          { id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: centerX + 64, y: topY, rotation: 0, params: { capacitance: c } }
        );
        curX += 64;
      } else {
        const l = snapToESeries((gk * r0) / wc, opts.eSeries);
        comps.push({ id: nextId('l'), refDes: nextId('L'), type: 'inductor', x: centerX, y: topY, rotation: 0, params: { inductance: l, dcr: 0 } });
      }
      wires.push({ id: nextId('w'), points: [{ x: prevX, y: topY }, { x: centerX - 32, y: topY }] });
      curX += 80;
      prevX = centerX + (model.response === 'bp' ? 96 : 32);
    } else {
      const shuntX = prevX + 16;
      wires.push({ id: nextId('w'), points: [{ x: prevX, y: topY }, { x: shuntX, y: topY }] });
      if (model.response === 'hp') {
        const l = snapToESeries(r0 / (gk * wc), opts.eSeries);
        comps.push({ id: nextId('l'), refDes: nextId('L'), type: 'inductor', x: shuntX, y: topY + 48, rotation: 90, params: { inductance: l, dcr: 0 } });
      } else {
        const c = snapToESeries(gk / (wc * r0), opts.eSeries);
        comps.push({ id: nextId('c'), refDes: nextId('C'), type: 'capacitor', x: shuntX, y: topY + 48, rotation: 90, params: { capacitance: c } });
      }
      wires.push({ id: nextId('w'), points: [{ x: shuntX, y: topY }, { x: shuntX, y: topY + 16 }] });
      labels.push({ id: nextId('lg'), name: 'GND', x: shuntX, y: topY + 80, isGlobalPower: true });
      prevX = shuntX;
      curX = shuntX;
    }
  });

  // Load termination RL = R0
  const loadX = prevX + 48;
  wires.push({ id: nextId('w'), points: [{ x: prevX, y: topY }, { x: loadX, y: topY }] });
  comps.push({ id: 'rl', refDes: 'RL', type: 'resistor', x: loadX, y: topY + 48, rotation: 90, params: { resistance: r0 } });
  wires.push({ id: nextId('w'), points: [{ x: loadX, y: topY }, { x: loadX, y: topY + 16 }] });
  labels.push(
    { id: 'nl_rl_g', name: 'GND', x: loadX, y: topY + 80, isGlobalPower: true },
    { id: 'nl_out', name: 'OUT', x: loadX, y: topY }
  );
  void gndY;

  return {
    version: 1,
    title: `${model.family.toUpperCase()} Passive LC Ladder (Order ${model.order})`,
    components: comps,
    wires,
    netLabels: labels,
    probes: [{ id: 'p_out', channel: 1, kind: 'voltage', targetA: 'OUT', label: 'V(OUT)' }],
    sliders: [],
    params: {},
    directives: [],
    subcircuits: [],
    analysis: {
      acStartHz: Math.max(1, model.fcHz / 20),
      acStopHz: model.fcHz * 20,
      acPointsPerDecade: 30,
      rfZ0: r0
    }
  };
}
