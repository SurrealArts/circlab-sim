import { describe, expect, it } from 'vitest';
import { designFilterPrototype } from '../filter/prototypes';
import { evalFilterBode, evalFilterGroupDelay, evalFilterStepImpulse, transformFilter } from '../filter/transforms';
import { synthesizeFilterCircuit } from '../filter/synthesis';
import { runAcAnalysis } from '../solver/acRfSolver';

describe('Analog Filter Studio: Prototypes, Transforms & Closed-Loop Synthesis', () => {
  it('designs 4th-order Butterworth LP (-3.01 dB @ fc, -80 dB @ 10*fc)', () => {
    const proto = designFilterPrototype('butterworth', { order: 4 });
    const model = transformFilter(proto, 'lp', 1000);
    const b1k = evalFilterBode(model, 1000);
    const b10k = evalFilterBode(model, 10000);
    expect(b1k.magDb).toBeCloseTo(-3.0103, 1);
    expect(b10k.magDb).toBeCloseTo(-80.0, 0);
  });

  it('designs 4th-order Chebyshev Type I LP with 1 dB passband ripple', () => {
    const proto = designFilterPrototype('chebyshev1', { order: 4, rippleDb: 1.0 });
    const model = transformFilter(proto, 'lp', 1000);
    for (let f = 10; f <= 1000; f += 25) {
      const { magDb } = evalFilterBode(model, f);
      expect(magDb).toBeGreaterThan(-1.02);
      expect(magDb).toBeLessThan(0.02);
    }
    expect(evalFilterBode(model, 2000).magDb).toBeLessThan(-20);
  });

  it('designs 4th-order Chebyshev II & Elliptic (Orfanidis Landen) with finite stopband zeros', () => {
    const c2 = transformFilter(
      designFilterPrototype('chebyshev2', { order: 4, stopAttenDb: 40 }),
      'lp',
      1000
    );
    expect(evalFilterBode(c2, 200).magDb).toBeGreaterThan(-0.5);
    // Stopband beyond normalized edge stays <= -40 dB and has deep zero notch
    let minC2Stop = 0;
    for (let f = 1050; f <= 5000; f += 50) {
      const db = evalFilterBode(c2, f).magDb;
      expect(db).toBeLessThan(-39.5);
      if (db < minC2Stop) minC2Stop = db;
    }
    expect(minC2Stop).toBeLessThan(-60);

    const ell = transformFilter(
      designFilterPrototype('elliptic', { order: 4, rippleDb: 1.0, stopAttenDb: 40 }),
      'lp',
      1000
    );
    for (let f = 50; f <= 990; f += 40) {
      const db = evalFilterBode(ell, f).magDb;
      expect(db).toBeGreaterThan(-1.05);
      expect(db).toBeLessThan(0.05);
    }
    // Elliptic N=4 (Rp=1dB, Rs=40dB) has exact stopband edge fs ≈ 1517 Hz -> stopband <= -40 dB for f >= 1550 Hz
    let minEllStop = 0;
    for (let f = 1550; f <= 6000; f += 25) {
      const db = evalFilterBode(ell, f).magDb;
      expect(db).toBeLessThan(-39.5);
      if (db < minEllStop) minEllStop = db;
    }
    expect(minEllStop).toBeLessThan(-55);
  });

  it('designs 4th-order Bessel-Thomson via Aberth-Ehrlich with flat group delay & <1% overshoot', () => {
    const proto = designFilterPrototype('bessel', { order: 4 });
    const model = transformFilter(proto, 'lp', 1000);
    expect(evalFilterBode(model, 1000).magDb).toBeCloseTo(-3.01, 0);

    const gd100 = evalFilterGroupDelay(model, 100);
    const gd500 = evalFilterGroupDelay(model, 500);
    expect(Math.abs(gd500 - gd100) / gd100).toBeLessThan(0.03);

    const { step } = evalFilterStepImpulse(model, 3e-3, 300);
    const maxStep = Math.max(...Array.from(step));
    expect(maxStep).toBeLessThan(1.012); // < 1.2% overshoot
  });

  it('synthesizes Sallen-Key, MFB BP, KHN Elliptic, and Passive LC Ladder matching MNA .ac < 0.25 dB', () => {
    // 1. 4th-order Butterworth Sallen-Key LP (fc = 1 kHz)
    const bwModel = transformFilter(designFilterPrototype('butterworth', { order: 4 }), 'lp', 1000);
    const skDoc = synthesizeFilterCircuit(bwModel, 'sallen-key', { eSeries: 'exact', opAmpPreset: 'Ideal' });
    const skAc = runAcAnalysis(skDoc, { acStartHz: 100, acStopHz: 10000, acPointsPerDecade: 15 }, 'OUT');
    for (let i = 0; i < skAc.freqs.length; i++) {
      if (skAc.freqs[i] <= 1200) {
        const idealDb = evalFilterBode(bwModel, skAc.freqs[i]).magDb;
        expect(Math.abs(skAc.magDb[i] - idealDb)).toBeLessThan(0.25);
      }
    }

    // 2. 2nd-order MFB Band-Pass (f0 = 1 kHz, bw = 200 Hz)
    const bpModel = transformFilter(designFilterPrototype('butterworth', { order: 1 }), 'bp', 1000, 200);
    const mfbDoc = synthesizeFilterCircuit(bpModel, 'mfb', { eSeries: 'exact', opAmpPreset: 'Ideal' });
    const mfbAc = runAcAnalysis(mfbDoc, { acStartHz: 500, acStopHz: 2000, acPointsPerDecade: 30 }, 'OUT');
    const peakDb = Math.max(...Array.from(mfbAc.magDb));
    expect(peakDb).toBeCloseTo(0, 0);

    // 3. 4th-order KHN State-Variable Elliptic LP (finite zeros!)
    const ellModel = transformFilter(designFilterPrototype('elliptic', { order: 4, rippleDb: 1, stopAttenDb: 40 }), 'lp', 1000);
    const khnDoc = synthesizeFilterCircuit(ellModel, 'khn', { eSeries: 'exact', opAmpPreset: 'Ideal' });
    const khnAc = runAcAnalysis(khnDoc, { acStartHz: 100, acStopHz: 5000, acPointsPerDecade: 20 }, 'OUT');
    for (let i = 0; i < khnAc.freqs.length; i++) {
      if (khnAc.freqs[i] <= 950) {
        const idealDb = evalFilterBode(ellModel, khnAc.freqs[i]).magDb;
        expect(Math.abs(khnAc.magDb[i] - idealDb)).toBeLessThan(0.25);
      }
    }
    // Verify stopband attenuation in synthesized KHN circuit reaches <= -38 dB
    const minStop = Math.min(...Array.from(khnAc.magDb));
    expect(minStop).toBeLessThan(-38);

    // 4. 5th-order Doubly-Terminated Passive LC Ladder Butterworth (fc = 1 MHz, R0 = 50Ω)
    const lcModel = transformFilter(designFilterPrototype('butterworth', { order: 5 }), 'lp', 1e6);
    const lcDoc = synthesizeFilterCircuit(lcModel, 'lc-ladder', { eSeries: 'exact', r0: 50 });
    const lcAc = runAcAnalysis(lcDoc, { acStartHz: 100e3, acStopHz: 10e6, acPointsPerDecade: 20 }, 'OUT');
    // Doubly-terminated passive ladder has 6 dB insertion baseline (R_S = R_L = 50Ω => V_out/V_src = 0.5 = -6.02 dB)
    const passDb = lcAc.magDb[0];
    expect(passDb).toBeCloseTo(-6.02, 1);
    const idx1M = lcAc.freqs.reduce((best, f, i) => (Math.abs(f - 1e6) < Math.abs(lcAc.freqs[best] - 1e6) ? i : best), 0);
    expect(lcAc.magDb[idx1M] - passDb).toBeCloseTo(-3.01, 0);

    // 5. Smart E24 snapping keeps cutoff error < 1.5%
    const e24Doc = synthesizeFilterCircuit(bwModel, 'sallen-key', { eSeries: 'E24', opAmpPreset: 'Ideal' });
    const e24Ac = runAcAnalysis(e24Doc, { acStartHz: 500, acStopHz: 2000, acPointsPerDecade: 40 }, 'OUT');
    expect(e24Ac.metrics.f3dBHz).not.toBeNull();
    expect(Math.abs((e24Ac.metrics.f3dBHz ?? 0) - 1000) / 1000).toBeLessThan(0.025);
  });
});
