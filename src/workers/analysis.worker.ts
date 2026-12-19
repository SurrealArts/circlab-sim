import type { AnalysisConfig, CircuitDocument } from '../engine/model/types';
import { runAcAnalysis, type AcResult } from '../engine/solver/acRfSolver';
import { runDcSweep, type DcSweepResult } from '../engine/solver/dcSolver';
import { runNoiseAnalysis, type NoiseResult } from '../engine/solver/noiseSolver';
import { runStepOrMonteCarlo, type StepMcOptions, type StepMcResult } from '../engine/solver/stepMcSolver';
import { runTranAnalysis, type TranResult } from '../engine/solver/tranSolver';

export type WorkerReq =
  | { id: number; kind: 'ac'; doc: CircuitDocument; cfg?: Partial<AnalysisConfig>; targetNet?: string }
  | { id: number; kind: 'tran'; doc: CircuitDocument; cfg?: Partial<AnalysisConfig>; traceNets?: string[] }
  | { id: number; kind: 'dc'; doc: CircuitDocument; cfg?: Partial<AnalysisConfig>; traceNets?: string[] }
  | { id: number; kind: 'noise'; doc: CircuitDocument; cfg?: Partial<AnalysisConfig> }
  | { id: number; kind: 'stepMc'; doc: CircuitDocument; opts: StepMcOptions };

export type WorkerRes =
  | { id: number; kind: 'ac'; result: AcResult }
  | { id: number; kind: 'tran'; times: Float64Array; traces: Array<[string, Float64Array]>; currentTraces: Array<[string, Float64Array]> }
  | { id: number; kind: 'dc'; xLabel: string; xValues: Float64Array; traces: Array<[string, Float64Array]> }
  | { id: number; kind: 'noise'; result: NoiseResult }
  | { id: number; kind: 'stepMc'; result: StepMcResult }
  | { id: number; kind: 'error'; message: string };

let latestId = 0;

self.onmessage = (ev: MessageEvent<WorkerReq>) => {
  const req = ev.data;
  latestId = req.id;

  try {
    if (req.kind === 'ac') {
      const result = runAcAnalysis(req.doc, req.cfg, req.targetNet);
      const transfers: Transferable[] = [
        result.freqs.buffer,
        result.magDb.buffer,
        result.phaseDeg.buffer,
        result.re.buffer,
        result.im.buffer
      ];
      if (result.rf1Port) {
        transfers.push(
          result.rf1Port.zRe.buffer,
          result.rf1Port.zIm.buffer,
          result.rf1Port.gammaRe.buffer,
          result.rf1Port.gammaIm.buffer,
          result.rf1Port.vswr.buffer,
          result.rf1Port.returnLossDb.buffer
        );
      }
      if (result.rf2Port) {
        transfers.push(
          result.rf2Port.s11Re.buffer,
          result.rf2Port.s11Im.buffer,
          result.rf2Port.s21Re.buffer,
          result.rf2Port.s21Im.buffer,
          result.rf2Port.s12Re.buffer,
          result.rf2Port.s12Im.buffer,
          result.rf2Port.s22Re.buffer,
          result.rf2Port.s22Im.buffer
        );
      }
      (self as unknown as { postMessage: (msg: WorkerRes, tr?: Transferable[]) => void }).postMessage(
        { id: req.id, kind: 'ac', result },
        transfers
      );
      return;
    }

    if (req.kind === 'tran') {
      const res: TranResult = runTranAnalysis(req.doc, req.cfg, req.traceNets, () => latestId !== req.id);
      const traces: Array<[string, Float64Array]> = Array.from(res.traces.entries());
      const currentTraces: Array<[string, Float64Array]> = Array.from(res.componentCurrentTraces.entries());
      const transfers: Transferable[] = [
        res.times.buffer,
        ...traces.map(([, a]) => a.buffer),
        ...currentTraces.map(([, a]) => a.buffer)
      ];
      (self as unknown as { postMessage: (msg: WorkerRes, tr?: Transferable[]) => void }).postMessage(
        { id: req.id, kind: 'tran', times: res.times, traces, currentTraces },
        transfers
      );
      return;
    }

    if (req.kind === 'dc') {
      const res: DcSweepResult = runDcSweep(req.doc, req.cfg, req.traceNets);
      const traces: Array<[string, Float64Array]> = Array.from(res.traces.entries());
      const transfers: Transferable[] = [res.xValues.buffer, ...traces.map(([, a]) => a.buffer)];
      (self as unknown as { postMessage: (msg: WorkerRes, tr?: Transferable[]) => void }).postMessage(
        { id: req.id, kind: 'dc', xLabel: res.xLabel, xValues: res.xValues, traces },
        transfers
      );
      return;
    }

    if (req.kind === 'noise') {
      const result = runNoiseAnalysis(req.doc, req.cfg);
      (self as unknown as { postMessage: (msg: WorkerRes, tr?: Transferable[]) => void }).postMessage(
        { id: req.id, kind: 'noise', result },
        [result.freqs.buffer, result.vOnoise.buffer]
      );
      return;
    }

    if (req.kind === 'stepMc') {
      const result = runStepOrMonteCarlo(req.doc, req.opts);
      const transfers: Transferable[] = [result.scalarSamples.buffer];
      if (result.freqs) transfers.push(result.freqs.buffer);
      if (result.nominalDb) transfers.push(result.nominalDb.buffer);
      if (result.minDb) transfers.push(result.minDb.buffer);
      if (result.maxDb) transfers.push(result.maxDb.buffer);
      (self as unknown as { postMessage: (msg: WorkerRes, tr?: Transferable[]) => void }).postMessage(
        { id: req.id, kind: 'stepMc', result },
        transfers
      );
    }
  } catch (err) {
    (self as unknown as { postMessage: (msg: WorkerRes) => void }).postMessage({
      id: req.id,
      kind: 'error',
      message: err instanceof Error ? err.message : String(err)
    });
  }
};
