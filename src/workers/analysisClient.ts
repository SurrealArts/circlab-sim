import type { AnalysisConfig, CircuitDocument } from '../engine/model/types';
import type { AcResult } from '../engine/solver/acRfSolver';
import type { NoiseResult } from '../engine/solver/noiseSolver';
import type { StepMcOptions, StepMcResult } from '../engine/solver/stepMcSolver';
import type { WorkerReq, WorkerRes } from './analysis.worker';

export interface TranWorkerOutput {
  times: Float64Array;
  series: Array<{ label: string; values: Float64Array }>;
  currentSeries?: Array<{ label: string; values: Float64Array }>;
}

export interface DcWorkerOutput {
  xLabel: string;
  xValues: Float64Array;
  series: Array<{ label: string; values: Float64Array }>;
}

export class AnalysisClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, (res: WorkerRes) => void>();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<WorkerRes>) => {
        const cb = this.pending.get(ev.data.id);
        if (cb) {
          this.pending.delete(ev.data.id);
          cb(ev.data);
        }
      };
    }
    return this.worker;
  }

  private call(req: WorkerReq): Promise<WorkerRes> {
    const id = this.nextId++;
    const w = this.ensureWorker();
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      w.postMessage({ ...req, id });
    });
  }

  async runAc(doc: CircuitDocument, cfg?: Partial<AnalysisConfig>, targetNet?: string): Promise<AcResult | null> {
    const res = await this.call({ id: 0, kind: 'ac', doc, cfg, targetNet });
    return res.kind === 'ac' ? res.result : null;
  }

  async runTran(doc: CircuitDocument, cfg?: Partial<AnalysisConfig>, traceNets?: string[]): Promise<TranWorkerOutput | null> {
    const res = await this.call({ id: 0, kind: 'tran', doc, cfg, traceNets });
    return res.kind === 'tran'
      ? {
          times: res.times,
          series: res.traces.map(([label, values]) => ({ label, values })),
          currentSeries: res.currentTraces.map(([label, values]) => ({ label, values }))
        }
      : null;
  }

  async runDc(doc: CircuitDocument, cfg?: Partial<AnalysisConfig>, traceNets?: string[]): Promise<DcWorkerOutput | null> {
    const res = await this.call({ id: 0, kind: 'dc', doc, cfg, traceNets });
    return res.kind === 'dc'
      ? { xLabel: res.xLabel, xValues: res.xValues, series: res.traces.map(([label, values]) => ({ label, values })) }
      : null;
  }

  async runNoise(doc: CircuitDocument, cfg?: Partial<AnalysisConfig>): Promise<NoiseResult | null> {
    const res = await this.call({ id: 0, kind: 'noise', doc, cfg });
    return res.kind === 'noise' ? res.result : null;
  }

  async runStepMc(doc: CircuitDocument, opts: StepMcOptions): Promise<StepMcResult | null> {
    const res = await this.call({ id: 0, kind: 'stepMc', doc, opts });
    return res.kind === 'stepMc' ? res.result : null;
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}
