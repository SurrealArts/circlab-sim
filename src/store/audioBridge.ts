import type { SecondOrderSection } from '../engine/filter/transforms';

export type AuditionSourceKind = 'sine' | 'saw' | 'square' | 'noise' | 'file';

export interface DiscreteBiquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Convert continuous-time SecondOrderSection (b2*s^2 + b1*s + b0) / (s^2 + (w0/Q)*s + w0^2)
 * via bilinear transform with pre-warping at w0 (or Nyquist-clamped sample rate).
 */
export function discretizeSection(sec: SecondOrderSection, sampleRate: number): DiscreteBiquad {
  if (sec.isFirstOrder) {
    // 1st order: (b1*s + b0) / (s + w0)
    const k = 2 * sampleRate;
    const w0 = Math.max(1e-3, sec.w0);
    const a0 = k + w0;
    return {
      b0: (sec.b1 * k + sec.b0) / a0,
      b1: (-sec.b1 * k + sec.b0) / a0,
      b2: 0,
      a1: (w0 - k) / a0,
      a2: 0
    };
  }

  const w0 = Math.max(1e-3, sec.w0);
  const f0 = Math.min(w0 / (2 * Math.PI), sampleRate * 0.45);
  const wd = 2 * Math.PI * f0;
  // Pre-warped K = wd / tan(wd / (2*fs))
  const arg = Math.min(Math.PI * 0.48, Math.max(1e-5, wd / (2 * sampleRate)));
  const k = wd / Math.tan(arg);
  const k2 = k * k;
  const wq = w0 / Math.max(0.05, sec.q);
  const a0 = k2 + wq * k + w0 * w0;

  return {
    b0: (sec.b2 * k2 + sec.b1 * k + sec.b0) / a0,
    b1: (2 * sec.b0 - 2 * sec.b2 * k2) / a0,
    b2: (sec.b2 * k2 - sec.b1 * k + sec.b0) / a0,
    a1: (2 * w0 * w0 - 2 * k2) / a0,
    a2: (k2 - wq * k + w0 * w0) / a0
  };
}

export class AudioBridge {
  private ctx: AudioContext | null = null;
  private worklet: AudioWorkletNode | null = null;
  private mediaBufferSource: AudioBufferSourceNode | null = null;
  private loadedAudioBuffer: AudioBuffer | null = null;
  private playing = false;
  private initPromise: Promise<boolean> | null = null;

  async ensureStarted(): Promise<boolean> {
    if (typeof window === 'undefined' || !('AudioContext' in window)) return false;
    if (this.worklet && this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return true;
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const ctx = new AudioContext();
        const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
        const url = `${base.endsWith('/') ? base : `${base}/`}worklets/audio-processor.js`;
        await ctx.audioWorklet.addModule(url);
        const node = new AudioWorkletNode(ctx, 'circlab-audio', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1]
        });
        // Hard safety DynamicsCompressor before speaker destination
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -10;
        comp.ratio.value = 12;
        comp.attack.value = 0.002;
        comp.release.value = 0.1;
        node.connect(comp);
        comp.connect(ctx.destination);
        this.ctx = ctx;
        this.worklet = node;
        if (ctx.state === 'suspended') await ctx.resume();
        return true;
      } catch {
        return false;
      }
    })();

    return this.initPromise;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  async startFilterAudition(
    sections: SecondOrderSection[],
    sourceKind: AuditionSourceKind,
    sourceFreq: number,
    gain = 0.22
  ): Promise<boolean> {
    const ok = await this.ensureStarted();
    if (!ok || !this.worklet || !this.ctx) return false;
    this.stopFileSource();

    const discrete = sections.map((s) => discretizeSection(s, this.ctx!.sampleRate));
    this.worklet.port.postMessage({ type: 'biquads', sections: discrete });
    this.worklet.port.postMessage({
      type: 'config',
      mode: 'biquad',
      sourceKind: sourceKind === 'file' ? 'external' : sourceKind,
      sourceFreq,
      gain
    });

    if (sourceKind === 'file' && this.loadedAudioBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.loadedAudioBuffer;
      src.loop = true;
      src.connect(this.worklet);
      src.start();
      this.mediaBufferSource = src;
    }

    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.playing = true;
    return true;
  }

  updateFilterSections(sections: SecondOrderSection[]): void {
    if (!this.worklet || !this.ctx) return;
    const discrete = sections.map((s) => discretizeSection(s, this.ctx!.sampleRate));
    this.worklet.port.postMessage({ type: 'biquads', sections: discrete });
  }

  updateAuditionSource(sourceKind: AuditionSourceKind, sourceFreq: number, gain: number): void {
    if (!this.worklet) return;
    this.worklet.port.postMessage({
      type: 'config',
      sourceKind: sourceKind === 'file' ? 'external' : sourceKind,
      sourceFreq,
      gain
    });
  }

  async loadAudioFile(file: File): Promise<boolean> {
    const ok = await this.ensureStarted();
    if (!ok || !this.ctx) return false;
    const buf = await file.arrayBuffer();
    this.loadedAudioBuffer = await this.ctx.decodeAudioData(buf);
    return true;
  }

  async startCircuitStream(gain = 0.25): Promise<boolean> {
    const ok = await this.ensureStarted();
    if (!ok || !this.worklet || !this.ctx) return false;
    this.stopFileSource();
    this.worklet.port.postMessage({ type: 'config', mode: 'stream', gain });
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.playing = true;
    return true;
  }

  pushCircuitSpeakerSamples(samples: Float32Array): void {
    if (!this.worklet || !this.playing || samples.length === 0) return;
    const copy = new Float32Array(samples);
    this.worklet.port.postMessage({ type: 'config', mode: 'stream', gain: 0.25 });
    this.worklet.port.postMessage({ type: 'samples', samples: copy }, [copy.buffer]);
  }

  private stopFileSource(): void {
    if (this.mediaBufferSource) {
      try {
        this.mediaBufferSource.stop();
        this.mediaBufferSource.disconnect();
      } catch {
        // Ignore already stopped
      }
      this.mediaBufferSource = null;
    }
  }

  stop(): void {
    this.stopFileSource();
    this.playing = false;
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend();
    }
  }

  dispose(): void {
    this.stopFileSource();
    this.worklet?.disconnect();
    void this.ctx?.close();
    this.worklet = null;
    this.ctx = null;
    this.playing = false;
  }
}
