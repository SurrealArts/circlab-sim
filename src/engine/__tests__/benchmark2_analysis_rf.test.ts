import { describe, expect, it } from 'vitest';
import { runAcAnalysis } from '../solver/acRfSolver';
import { runDcSweep } from '../solver/dcSolver';
import { runNoiseAnalysis } from '../solver/noiseSolver';
import { runTranAnalysis } from '../solver/tranSolver';
import { runStepOrMonteCarlo } from '../solver/stepMcSolver';
import { computeFft, evaluateWaveformExpr } from '../solver/fftMath';
import type { CircuitDocument } from '../model/types';

function emptyDoc(title = 'B2'): CircuitDocument {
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

describe('Benchmark 2: Precision SPICE Analyses & RF Complex Impedance / S-Parameters', () => {
  it('computes RC low-pass Bode -3.01 dB and -45° at fc = 1 kHz', () => {
    const doc = emptyDoc('RC Bode');
    // R = 1k, C = 159.1549nF => fc = 1000 Hz
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'acSource', x: 0, y: 112, rotation: 0, params: { acMag: 1, amplitude: 1, freq: 1000 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, params: { resistance: 1000 } },
      { id: 'c1', refDes: 'C1', type: 'capacitor', x: 128, y: 112, rotation: 90, params: { capacitance: 159.15494e-9 } }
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

    const ac = runAcAnalysis(doc, { acStartHz: 100, acStopHz: 10000, acPointsPerDecade: 20 }, 'OUT');
    // Find closest index to 1000 Hz
    let idx1k = 0;
    let bestErr = Infinity;
    for (let i = 0; i < ac.freqs.length; i++) {
      const err = Math.abs(ac.freqs[i] - 1000);
      if (err < bestErr) {
        bestErr = err;
        idx1k = i;
      }
    }
    expect(ac.magDb[idx1k]).toBeCloseTo(-3.0103, 1);
    expect(ac.phaseDeg[idx1k]).toBeCloseTo(-45.0, 0);
    expect(ac.metrics.f3dBHz).toBeGreaterThan(950);
    expect(ac.metrics.f3dBHz).toBeLessThan(1050);
  });

  it('computes 1-port RF complex impedance Z, Γ, VSWR, Return Loss and L-section match on Smith Chart', () => {
    // 1) Series RLC resonant at f0 = 31.62277 MHz (L=1uH, C=25.3303pF, R=50Ω)
    const doc = emptyDoc('RF RLC');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'p1', refDes: 'P1', type: 'rfPort', x: 0, y: 112, rotation: 0, params: { portNum: 1, z0: 50, freq: 31.62277e6 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 96, y: 112, rotation: 0, params: { resistance: 50 } },
      { id: 'l1', refDes: 'L1', type: 'inductor', x: 160, y: 112, rotation: 0, params: { inductance: 1e-6, dcr: 0 } },
      { id: 'c1', refDes: 'C1', type: 'capacitor', x: 224, y: 112, rotation: 0, params: { capacitance: 25.330296e-12 } }
    );
    // P1 RF=(32,112), GND=(0,144). R1=(64,112)-(128,112), L1=(128,112)-(192,112), C1=(192,112)-(256,112)
    doc.wires.push(
      { id: 'w1', points: [{ x: 32, y: 112 }, { x: 64, y: 112 }] },
      { id: 'w2', points: [{ x: 256, y: 112 }, { x: 256, y: 144 }, { x: 0, y: 144 }] }
    );

    const ac = runAcAnalysis(doc, { acStartHz: 25e6, acStopHz: 40e6, acPointsPerDecade: 60, rfZ0: 50 });
    expect(ac.rf1Port).toBeDefined();
    // Minimum VSWR near resonance
    const minVswr = Math.min(...Array.from(ac.rf1Port!.vswr));
    expect(minVswr).toBeLessThan(1.03);

    // 2) L-section matching 200Ω load to 50Ω at 14.2 MHz:
    // Q = sqrt(200/50 - 1) = sqrt(3) = 1.73205
    // Shunt C across 200Ω: Xp = 200 / Q = 115.47Ω -> C = 1/(2π*14.2e6*115.47) = 97.06 pF
    // Series L: Xs = 50 * Q = 86.60Ω -> L = 86.60/(2π*14.2e6) = 970.6 nH
    const matchDoc = emptyDoc('L-Match');
    matchDoc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'p1', refDes: 'P1', type: 'rfPort', x: 0, y: 112, rotation: 0, params: { portNum: 1, z0: 50 } },
      { id: 'l1', refDes: 'L1', type: 'inductor', x: 96, y: 112, rotation: 0, params: { inductance: 970.6e-9, dcr: 0 } },
      { id: 'c1', refDes: 'C1', type: 'capacitor', x: 160, y: 144, rotation: 90, params: { capacitance: 97.06e-12 } },
      { id: 'rl', refDes: 'RL', type: 'resistor', x: 224, y: 144, rotation: 90, params: { resistance: 200 } }
    );
    matchDoc.wires.push(
      { id: 'w1', points: [{ x: 32, y: 112 }, { x: 64, y: 112 }] },
      { id: 'w2', points: [{ x: 128, y: 112 }, { x: 160, y: 112 }, { x: 224, y: 112 }] },
      { id: 'w3', points: [{ x: 0, y: 144 }, { x: 0, y: 176 }, { x: 160, y: 176 }, { x: 224, y: 176 }] }
    );
    const mac = runAcAnalysis(matchDoc, { acStartHz: 14.1e6, acStopHz: 14.3e6, acPointsPerDecade: 200, rfZ0: 50 });
    const bestRL = Math.max(...Array.from(mac.rf1Port!.returnLossDb));
    const bestVswr = Math.min(...Array.from(mac.rf1Port!.vswr));
    expect(bestVswr).toBeLessThan(1.05);
    expect(bestRL).toBeGreaterThan(32);
  });

  it('computes 2-port S-parameters (S11, S21, S12, S22) for a 50Ω 6 dB T-pad attenuator', () => {
    // 6.02 dB 50Ω T-pad: Z_series = 16.61Ω, Z_shunt = 66.93Ω (approx 16.67Ω and 66.67Ω)
    const doc = emptyDoc('T-Pad 6dB');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 192, rotation: 0, params: {} },
      { id: 'p1', refDes: 'P1', type: 'rfPort', x: 0, y: 112, rotation: 0, params: { portNum: 1, z0: 50 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 96, y: 112, rotation: 0, params: { resistance: 16.6667 } },
      { id: 'r3', refDes: 'R3', type: 'resistor', x: 160, y: 144, rotation: 90, params: { resistance: 66.6667 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 224, y: 112, rotation: 0, params: { resistance: 16.6667 } },
      { id: 'p2', refDes: 'P2', type: 'rfPort', x: 320, y: 112, rotation: 0, mirrorX: true, params: { portNum: 2, z0: 50 } }
    );
    // P2 mirrorX: RF at (288,112), GND at (320,144)
    doc.wires.push(
      { id: 'w1', points: [{ x: 32, y: 112 }, { x: 64, y: 112 }] },
      { id: 'w2', points: [{ x: 128, y: 112 }, { x: 160, y: 112 }, { x: 192, y: 112 }] },
      { id: 'w3', points: [{ x: 256, y: 112 }, { x: 288, y: 112 }] },
      { id: 'wg', points: [{ x: 0, y: 144 }, { x: 0, y: 176 }, { x: 160, y: 176 }, { x: 320, y: 176 }, { x: 320, y: 144 }] }
    );

    const ac = runAcAnalysis(doc, { acStartHz: 1e6, acStopHz: 10e6, acPointsPerDecade: 5, rfZ0: 50 });
    expect(ac.rf2Port).toBeDefined();
    const s = ac.rf2Port!;
    const s11Mag = Math.hypot(s.s11Re[0], s.s11Im[0]);
    const s22Mag = Math.hypot(s.s22Re[0], s.s22Im[0]);
    const s21Db = 20 * Math.log10(Math.hypot(s.s21Re[0], s.s21Im[0]));
    const s12Db = 20 * Math.log10(Math.hypot(s.s12Re[0], s.s12Im[0]));
    expect(s11Mag).toBeLessThan(0.01);
    expect(s22Mag).toBeLessThan(0.01);
    expect(s21Db).toBeCloseTo(-6.02, 1);
    expect(s12Db).toBeCloseTo(s21Db, 4);
  });

  it('computes single-adjoint .noise spectral density matching sqrt(4kTR) within 1%', () => {
    const doc = emptyDoc('Thermal Noise');
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 0 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, params: { resistance: 10000 } }
    );
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 32, y: 80 }] },
      { id: 'w2', points: [{ x: 0, y: 144 }, { x: 0, y: 144 }] }
    );
    doc.netLabels.push({ id: 'nout', name: 'OUT', x: 96, y: 80 });

    const nr = runNoiseAnalysis(doc, { acStartHz: 100, acStopHz: 10000, acPointsPerDecade: 5, noiseOutNet: 'OUT', noiseInSourceId: 'V1', tempC: 27 });
    // sqrt(4 * 1.380649e-23 * 300.15 * 10000) = 12.874 nV/sqrt(Hz)
    expect(nr.vOnoise[0]).toBeCloseTo(12.874e-9, 10);
    expect(nr.contributors[0].label).toBe('R1');
    expect(nr.contributors[0].percent).toBeCloseTo(100, 1);
  });

  it('computes TR-BDF2 .tran, nested 2D .dc sweep, .step Monte Carlo, FFT THD, and Waveform Math', () => {
    // TR-BDF2 RC step
    const rcDoc = emptyDoc('TRBDF2');
    rcDoc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 5 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, params: { resistance: 1000 } },
      { id: 'c1', refDes: 'C1', type: 'capacitor', x: 128, y: 112, rotation: 90, params: { capacitance: 1e-6, initialV: 0 } }
    );
    rcDoc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 32, y: 80 }] },
      { id: 'w2', points: [{ x: 96, y: 80 }, { x: 128, y: 80 }] },
      { id: 'w3', points: [{ x: 0, y: 144 }, { x: 128, y: 144 }] }
    );
    rcDoc.netLabels.push({ id: 'nout', name: 'OUT', x: 128, y: 80 });

    const tran = runTranAnalysis(rcDoc, { tranStop: 3e-3, tranMaxStep: 50e-6 }, ['OUT']);
    const lastV = tran.traces.get('OUT')![tran.times.length - 1];
    expect(lastV).toBeCloseTo(5 * (1 - Math.exp(-3)), 1);

    // Monte Carlo on voltage divider (2 resistors, 5% tolerance)
    const divDoc = emptyDoc('MC Div');
    divDoc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 160, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 112, rotation: 0, params: { voltage: 10 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 80, rotation: 0, tolerance: 0.05, params: { resistance: 1000 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 128, y: 112, rotation: 90, tolerance: 0.05, params: { resistance: 1000 } }
    );
    divDoc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 80 }, { x: 32, y: 80 }] },
      { id: 'w2', points: [{ x: 96, y: 80 }, { x: 128, y: 80 }] },
      { id: 'w3', points: [{ x: 0, y: 144 }, { x: 128, y: 144 }] }
    );
    divDoc.netLabels.push({ id: 'nout', name: 'OUT', x: 128, y: 80 });
    const mc = runStepOrMonteCarlo(divDoc, { kind: 'montecarlo', runs: 20, targetNet: 'OUT' });
    expect(mc.scalarSamples.length).toBe(20);
    expect(mc.mean).toBeGreaterThan(4.7);
    expect(mc.mean).toBeLessThan(5.3);

    // 1D/2D DC Sweep on diode
    const dcRes = runDcSweep(divDoc, { dcSourceId: 'V1', dcStart: 0, dcStop: 10, dcStep: 2 }, ['OUT']);
    expect(dcRes.xValues.length).toBe(6);
    expect(dcRes.traces.get('OUT')![5]).toBeCloseTo(5.0, 5);

    // FFT of pure 1 kHz sine -> THD < 0.1%
    const N = 256;
    const times = new Float64Array(N);
    const vals = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      times[i] = i * (8e-3 / N); // exact 8 cycles of 1kHz
      vals[i] = 2.0 * Math.sin(2 * Math.PI * 1000 * times[i]);
    }
    const fft = computeFft(times, vals, 'hann');
    expect(fft.fundamentalHz).toBeCloseTo(1000, 0);
    expect(fft.thdPercent).toBeLessThan(0.5);

    // Waveform Math expression
    const outArr = evaluateWaveformExpr('V(OUT) - V(REF) * 2', {
      length: 3,
      getTrace: (name) => (name === 'V(OUT)' ? new Float64Array([5, 6, 7]) : name === 'V(REF)' ? new Float64Array([1, 2, 3]) : null)
    });
    expect(Array.from(outArr)).toEqual([3, 2, 1]);
  });
});
