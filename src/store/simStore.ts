import type { DeviceVisualState } from '../engine/devices/interface';

export interface ScopeChannelBuffer {
  min: Float64Array;
  max: Float64Array;
  latest: number;
}

/**
 * Mutable simulation store decoupled from React state so Canvas 2D and
 * Oscilloscope loops read 60fps Float64Arrays with zero DOM/GC churn.
 */
export class SimStore {
  nodeVoltages: Float64Array = new Float64Array(0);
  nodeNames: string[] = ['GND'];
  wireCurrents: Float64Array = new Float64Array(0);
  wireDotPhases: Float64Array = new Float64Array(0);
  componentCurrents: Map<string, number> = new Map();
  componentPowers: Map<string, number> = new Map();
  pinCurrents: Map<string, number> = new Map();
  visualStates: Map<string, DeviceVisualState> = new Map();
  simTime = 0;
  currentDt = 2e-5;
  running = true;
  converged = true;
  stepCount = 0;
  lastFrameSimMs = 0;
  /** Audio ring buffer for Speaker components */
  audioSamples: Float64Array = new Float64Array(4096);
  audioWritePtr = 0;

  /** 4-channel oscilloscope circular buffers (8192 samples/ch for deep horizontal zoom) */
  readonly scopeSize = 8192;
  scopeWritePtr = 0;
  scopeSampleDt = 5e-5;
  scopeSampleCount = 0;
  scopeTotalSamples = 0;
  scopeTimes: Float64Array = new Float64Array(8192);
  scopeChannels: [Float64Array, Float64Array, Float64Array, Float64Array] = [
    new Float64Array(8192),
    new Float64Array(8192),
    new Float64Array(8192),
    new Float64Array(8192)
  ];
  scopeChannelActive: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  scopeChannelLabels: [string, string, string, string] = ['CH1', 'CH2', 'CH3', 'CH4'];
  scopeChannelUnits: [string, string, string, string] = ['V', 'V', 'V', 'V'];
  circuitGeneration = 0;
  stopTriggered = false;

  /** Real-time DMM rolling buffer (256 samples for True RMS / DC Avg / Vpp) */
  dmmNodeA = 1;
  dmmNodeB = 0;
  readonly dmmSize = 256;
  dmmSamples: Float64Array = new Float64Array(256);
  dmmWritePtr = 0;
  dmmSampleCount = 0;

  /** 16-channel logic analyzer circular buffer (1024 samples) */
  readonly logicSize = 1024;
  logicThresholdV = 2.0;
  logicWritePtr = 0;
  logicBuffers: Uint8Array[] = Array.from({ length: 16 }, () => new Uint8Array(1024));
  logicLabels: string[] = Array.from({ length: 16 }, (_, i) => `D${i}`);
  logicSampleCount = 0;

  resize(nodeCount: number, wireCount: number): void {
    if (this.nodeVoltages.length !== nodeCount + 1) {
      this.nodeVoltages = new Float64Array(nodeCount + 1);
    } else {
      this.nodeVoltages.fill(0);
    }
    if (this.wireCurrents.length !== wireCount) {
      this.wireCurrents = new Float64Array(wireCount);
      this.wireDotPhases = new Float64Array(wireCount);
    } else {
      this.wireCurrents.fill(0);
      this.wireDotPhases.fill(0);
    }
  }

  pushScopeSample(ch0: number, ch1: number, ch2: number, ch3: number, dt: number, simTime = this.simTime): void {
    const p = this.scopeWritePtr;
    this.scopeChannels[0][p] = ch0;
    this.scopeChannels[1][p] = ch1;
    this.scopeChannels[2][p] = ch2;
    this.scopeChannels[3][p] = ch3;
    this.scopeTimes[p] = simTime;
    this.scopeWritePtr = (p + 1) % this.scopeSize;
    this.scopeSampleDt = dt;
    this.scopeSampleCount = Math.min(this.scopeSize, this.scopeSampleCount + 1);
    this.scopeTotalSamples++;
  }

  pushDmmSample(vDiff: number): void {
    const p = this.dmmWritePtr;
    this.dmmSamples[p] = vDiff;
    this.dmmWritePtr = (p + 1) % this.dmmSize;
    this.dmmSampleCount = Math.min(this.dmmSize, this.dmmSampleCount + 1);
  }

  clearDmm(): void {
    this.dmmSamples.fill(0);
    this.dmmWritePtr = 0;
    this.dmmSampleCount = 0;
  }

  pushAudioSample(val: number): void {
    this.audioSamples[this.audioWritePtr] = val;
    this.audioWritePtr = (this.audioWritePtr + 1) % this.audioSamples.length;
  }

  clearScope(): void {
    for (const buf of this.scopeChannels) buf.fill(0);
    this.scopeTimes.fill(0);
    this.scopeWritePtr = 0;
    this.scopeSampleCount = 0;
    this.scopeTotalSamples = 0;
    this.clearDmm();
    for (const lb of this.logicBuffers) lb.fill(0);
    this.logicWritePtr = 0;
    this.logicSampleCount = 0;
  }
}
