/**
 * CircLab AudioWorkletProcessor
 * Supports two modes in the same lightweight audio thread:
 * 1) 'biquad': filters an internal signal generator (sine, saw, square, white noise)
 *    or external WebAudio input through up to 8 cascaded bilinear biquad sections,
 *    with soft tanh/clamp protection.
 * 2) 'stream': plays live circuit speaker samples sent via MessagePort Float32Array chunks.
 */

class CircLabAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mode = 'biquad';
    this.sourceKind = 'sine'; // 'sine' | 'saw' | 'square' | 'noise' | 'external'
    this.sourceFreq = 440;
    this.phase = 0;
    this.noiseSeed = 0x1234567;
    this.gain = 0.22;
    this.biquads = []; // [{ b0, b1, b2, a1, a2, z1, z2 }]

    // Ring buffer for live circuit audio stream (2048 frames ~42ms @ 48kHz)
    this.ring = new Float32Array(8192);
    this.ringRead = 0;
    this.ringWrite = 0;

    this.port.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'config') {
        if (msg.mode) this.mode = msg.mode;
        if (msg.sourceKind) this.sourceKind = msg.sourceKind;
        if (typeof msg.sourceFreq === 'number') this.sourceFreq = msg.sourceFreq;
        if (typeof msg.gain === 'number') this.gain = Math.max(0, Math.min(0.6, msg.gain));
      } else if (msg.type === 'biquads' && Array.isArray(msg.sections)) {
        const prev = this.biquads;
        this.biquads = msg.sections.map((s, idx) => ({
          b0: s.b0,
          b1: s.b1,
          b2: s.b2,
          a1: s.a1,
          a2: s.a2,
          z1: prev[idx] ? prev[idx].z1 : 0,
          z2: prev[idx] ? prev[idx].z2 : 0
        }));
      } else if (msg.type === 'samples' && msg.samples instanceof Float32Array) {
        const src = msg.samples;
        for (let i = 0; i < src.length; i++) {
          this.ring[this.ringWrite & 8191] = src[i];
          this.ringWrite++;
        }
      }
    };
  }

  nextSourceSample(extSample) {
    if (this.sourceKind === 'external') return extSample;
    if (this.sourceKind === 'noise') {
      this.noiseSeed = (this.noiseSeed * 1664525 + 1013904223) | 0;
      return ((this.noiseSeed >> 16) / 32768.0) - 0.0;
    }
    const dt = this.sourceFreq / sampleRate;
    this.phase += dt;
    if (this.phase >= 1) this.phase -= Math.floor(this.phase);
    if (this.sourceKind === 'sine') return Math.sin(2 * Math.PI * this.phase);
    if (this.sourceKind === 'saw') return 2 * this.phase - 1;
    return this.phase < 0.5 ? 1 : -1;
  }

  process(inputs, outputs) {
    const out = outputs[0]?.[0];
    if (!out) return true;
    const ext = inputs[0]?.[0];

    if (this.mode === 'stream') {
      for (let i = 0; i < out.length; i++) {
        let s = 0;
        if (this.ringRead < this.ringWrite) {
          s = this.ring[this.ringRead & 8191];
          this.ringRead++;
        }
        // Soft saturation limiter so circuit spikes never clip ear drums
        out[i] = Math.tanh(s * this.gain * 2.0) * 0.45;
      }
      return true;
    }

    for (let i = 0; i < out.length; i++) {
      let x = this.nextSourceSample(ext ? ext[i] : 0);
      for (let k = 0; k < this.biquads.length; k++) {
        const bq = this.biquads[k];
        const y = bq.b0 * x + bq.z1;
        bq.z1 = bq.b1 * x - bq.a1 * y + bq.z2;
        bq.z2 = bq.b2 * x - bq.a2 * y;
        if (!Number.isFinite(y)) {
          bq.z1 = 0;
          bq.z2 = 0;
          x = 0;
        } else {
          x = y;
        }
      }
      out[i] = Math.tanh(x * this.gain * 2.2) * 0.45;
    }

    // Mirror across extra output channels
    for (let c = 1; c < outputs[0].length; c++) {
      outputs[0][c].set(out);
    }
    return true;
  }
}

registerProcessor('circlab-audio', CircLabAudioProcessor);
