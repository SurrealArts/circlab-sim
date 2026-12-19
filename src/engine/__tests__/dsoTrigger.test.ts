import { describe, expect, it } from 'vitest';
import {
  computeAutoScale,
  computeBenchAutoSet,
  extractChronological,
  extractValidChronological,
  findStabilizedTrigger,
  measurePhaseDeg,
  measureWaveform,
  resampleTimeWindow,
  resampleWindow
} from '../solver/dsoTrigger';

describe('dsoTrigger DSP & Trigger Stabilization', () => {
  it('locks onto fractional-sample sine crossings with sub-0.01 sample jitter', () => {
    const N = 600;
    const period = 47.3;
    const pre = 40;
    const winLen = 200;

    const capturedOffsets: number[] = [];
    for (const phaseOffset of [0, 0.27, 0.61, 0.89]) {
      const sig = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        sig[i] = 5 * Math.sin((2 * Math.PI * (i + phaseOffset)) / period);
      }
      const res = findStabilizedTrigger(sig, {
        edge: 'rising',
        level: 0,
        preSamples: pre,
        postSamples: winLen - pre,
        holdoffSamples: 0,
        hfReject: false
      });
      expect(res.triggered).toBe(true);
      const aligned = resampleWindow(sig, res.startExact, winLen);
      // At exact preSamples index, aligned trace must sit near target 0V regardless of fractional phase
      expect(Math.abs(aligned[pre])).toBeLessThan(0.05);
      // Expected exact phase at trigger sample modulo period
      const trigMod = (res.exactTrigIdx + phaseOffset) % period;
      capturedOffsets.push(trigMod);
    }

    // All phase shifts should yield practically identical modulo crossing phase (< 0.01 samples error)
    for (const off of capturedOffsets) {
      const diff = Math.abs(off - capturedOffsets[0]);
      const circDiff = Math.min(diff, period - diff);
      expect(circDiff).toBeLessThan(0.01);
    }
  });

  it('uses Schmitt hysteresis to reject noise ripples hovering near trigger level', () => {
    // 5 V peak-to-peak pulse early in trace sets span, followed by tiny ±0.03 V ripple around 0 V
    const sig = new Float64Array(300);
    sig[5] = 2.5;
    sig[6] = -2.5;
    for (let i = 10; i < 300; i++) {
      sig[i] = (i % 2 === 0 ? 1 : -1) * 0.03;
    }

    const res = findStabilizedTrigger(sig, {
      edge: 'rising',
      level: 0,
      preSamples: 50,
      postSamples: 100,
      holdoffSamples: 0,
      hfReject: false
    });
    expect(res.triggered).toBe(false);
  });

  it('enforces holdoff to lock onto the leading edge of repeating bursts without mid-burst re-triggering', () => {
    // Construct two identical damped bursts starting cleanly at i=100 and i=280
    const sig = new Float64Array(480);
    const addBurst = (start: number) => {
      for (let k = 0; k < 40; k++) {
        sig[start + k] = 10 * Math.exp(-k / 14) * Math.sin((2 * Math.PI * k) / 8 + 0.3);
      }
    };
    addBurst(100);
    addBurst(280);

    const res = findStabilizedTrigger(sig, {
      edge: 'rising',
      level: 2.0,
      preSamples: 40,
      postSamples: 100,
      holdoffSamples: 55, // spans entire 40-sample burst so ring cycles never re-arm mid-burst
      hfReject: false
    });

    expect(res.triggered).toBe(true);
    // Must lock right near the first positive crossing of the 2nd burst (idx ~ 280), NOT mid-burst (~288..304)
    expect(res.exactTrigIdx).toBeGreaterThanOrEqual(279);
    expect(res.exactTrigIdx).toBeLessThanOrEqual(282);
  });

  it('returns triggered=false on flat DC signals', () => {
    const dc = new Float64Array(320).fill(3.3);
    const res = findStabilizedTrigger(dc, {
      edge: 'rising',
      level: 3.3,
      preSamples: 40,
      postSamples: 100,
      holdoffSamples: 0,
      hfReject: false
    });
    expect(res.triggered).toBe(false);
  });

  it('accurately measures Freq, Duty, 10%-90% Rise/Fall time, and CH1->CH2 Phase', () => {
    const dt = 1e-6; // 1 MHz sampling
    const n = 1000;
    // 10 kHz (100 samples/period) trapezoidal wave: 5-sample rise, 25-sample high, 5-sample fall, 65-sample low
    const pwm = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const m = i % 100;
      if (m < 5) pwm[i] = (m / 5) * 5;
      else if (m < 30) pwm[i] = 5;
      else if (m < 35) pwm[i] = 5 * (1 - (m - 30) / 5);
      else pwm[i] = 0;
    }

    const stats = measureWaveform(pwm, dt);
    expect(stats.freqHz).toBeGreaterThan(9900);
    expect(stats.freqHz).toBeLessThan(10100);
    expect(stats.dutyPct).toBeGreaterThan(28);
    expect(stats.dutyPct).toBeLessThan(32);
    // 10% to 90% of a 5 us linear ramp = 0.8 * 5 us = 4.0 us
    expect(stats.riseTimeS).toBeGreaterThan(3.5e-6);
    expect(stats.riseTimeS).toBeLessThan(4.5e-6);
    expect(stats.fallTimeS).toBeGreaterThan(3.5e-6);
    expect(stats.fallTimeS).toBeLessThan(4.5e-6);

    // 90 deg phase check between sin(w t) and -cos(w t) (= sin(w t - 90 deg))
    const sinWave = new Float64Array(n);
    const delayedWave = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const theta = (2 * Math.PI * i) / 50;
      sinWave[i] = 3 * Math.sin(theta);
      delayedWave[i] = 3 * Math.sin(theta - Math.PI * 0.5);
    }
    const phase = measurePhaseDeg(sinWave, delayedWave, dt);
    expect(phase).not.toBeNull();
    expect(Math.abs((phase ?? 0) - 90)).toBeLessThan(2);
  });

  it('extractChronological + computeAutoScale selects AC trigger channel and ~3-cycle window', () => {
    const size = 2048;
    const ring0 = new Float64Array(size).fill(5); // Flat 5V DC on CH1
    const ring1 = new Float64Array(size);
    const writePtr = 1357;
    const dt = 1e-5; // 100 kHz sample rate
    // 1 kHz sine on CH2 => 100 samples/period, ~3.2 periods => ~320 samples
    for (let i = 0; i < size; i++) {
      ring1[(writePtr + i) % size] = 8 * Math.sin((2 * Math.PI * i) / 100) + 2;
    }

    const ch0 = extractChronological(ring0, size, writePtr, 1024, 'DC', false);
    const ch1 = extractChronological(ring1, size, writePtr, 1024, 'DC', false);
    const auto = computeAutoScale([ch0, ch1, null, null], dt);

    expect(auto.trigSrc).toBe(1);
    expect(Math.abs(auto.trigLevelV - 2)).toBeLessThan(0.5);
    expect(auto.windowSamples).toBeGreaterThanOrEqual(280);
    expect(auto.windowSamples).toBeLessThanOrEqual(360);
    expect(auto.vPerDivs[1]).toBe(5); // peak ~10V -> 5 V/div covers ±20V cleanly on 8-div screen
  });

  it('extractValidChronological avoids stale leading zeros when validCount < maxCount', () => {
    const size = 64;
    const ring = new Float64Array(size);
    // Write only 5 samples starting at index 0
    for (let i = 0; i < 5; i++) ring[i] = 10 + i;
    const valid = extractValidChronological(ring, size, 5, 5, 32, 'DC', false);
    expect(valid.length).toBe(5);
    expect(Array.from(valid)).toEqual([10, 11, 12, 13, 14]);
  });

  it('resampleTimeWindow linearly resamples non-uniform timestamps onto a uniform grid', () => {
    const times = new Float64Array([0, 0.2, 0.7, 1.0]);
    const values = new Float64Array([0, 2, 7, 10]);
    const out = resampleTimeWindow(times, values, 0, 1.0, 11);
    expect(out.length).toBe(11);
    for (let i = 0; i <= 10; i++) {
      expect(out[i]).toBeCloseTo(i, 6);
    }
  });

  it('findStabilizedTrigger respects minTrigIdx for Single-shot arming and anchorIdx for burst holdoff', () => {
    const sig = new Float64Array(480);
    // Pulse 1 at 55, Pulse 2 at 215, Pulse 3 at 320
    for (let i = 55; i < 75; i++) sig[i] = 5;
    for (let i = 215; i < 235; i++) sig[i] = 5;
    for (let i = 320; i < 340; i++) sig[i] = 5;

    // Arm strictly past first rising edge (minTrigIdx = 120)
    const single = findStabilizedTrigger(sig, {
      edge: 'rising',
      level: 2.5,
      preSamples: 40,
      postSamples: 60,
      holdoffSamples: 0,
      hfReject: false,
      minTrigIdx: 120
    });
    expect(single.triggered).toBe(true);
    expect(single.exactTrigIdx).toBeGreaterThanOrEqual(318);
    expect(single.exactTrigIdx).toBeLessThanOrEqual(321);

    // With anchorIdx=55 and holdoff=200, pulse 2 (215, delta=160) is skipped and pulse 3 (320, delta=265) locks
    const held = findStabilizedTrigger(sig, {
      edge: 'rising',
      level: 2.5,
      preSamples: 40,
      postSamples: 60,
      holdoffSamples: 200,
      hfReject: false,
      anchorIdx: 55
    });
    expect(held.triggered).toBe(true);
    expect(held.exactTrigIdx).toBeGreaterThanOrEqual(318);
    expect(held.exactTrigIdx).toBeLessThanOrEqual(321);
  });

  it('computeBenchAutoSet detects AC ripple, unipolar offset, trigger source, and suggestedSimRate', () => {
    const n = 1024;
    const dt = 1e-5; // 100 kHz
    // CH0: flat 3.3V DC
    const dc = new Float64Array(n).fill(3.3);
    // CH1: 0.4 Vpp 2 kHz ripple riding on 12 V DC -> should pick AC coupling & trigger on CH1
    const ripple = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      ripple[i] = 12 + 0.2 * Math.sin(2 * Math.PI * 2000 * i * dt);
    }
    // CH2: 0..5 V unipolar square pulse at 1 kHz -> should apply vertical offset
    const pulse = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      pulse[i] = (i % 100) < 50 ? 5 : 0;
    }

    const res = computeBenchAutoSet([dc, ripple, pulse, null], dt);
    expect(res.channels[1].coupling).toBe('AC');
    expect(res.channels[1].offsetDiv).toBe(0);
    expect(res.channels[2].coupling).toBe('DC');
    expect(res.channels[2].offsetDiv).toBeLessThan(0); // shifted downward to center 2.5V
    expect(res.trigSrc).toBe(2); // largest periodic Vpp

    // When dominant freq is 8 kHz and dt = 1e-5 (12.5 samples/cycle < 18), suggest finer simRate
    const fast = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      fast[i] = 3 * Math.sin(2 * Math.PI * 8000 * i * dt);
    }
    const fastRes = computeBenchAutoSet([fast, null, null, null], dt);
    expect(fastRes.suggestedSimRate).toBeDefined();
    expect(fastRes.suggestedSimRate!).toBeGreaterThan(0);
  });
});
