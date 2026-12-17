import { compileTopology } from '../compiler/topology';
import type { CircuitDocument } from '../model/types';
import { parseSiValue } from '../utils/si';
import { runAcAnalysis } from './acRfSolver';
import { runOpAnalysis } from './opSolver';

export interface StepMcOptions {
  kind: 'step' | 'montecarlo';
  runs?: number;
  targetNet: string;
  mode?: 'op' | 'ac';
  stepCompId?: string;
  stepParamKey?: string;
  stepValues?: number[];
}

export interface StepMcResult {
  kind: 'step' | 'montecarlo';
  scalarSamples: Float64Array;
  mean: number;
  stdDev: number;
  min: number;
  max: number;
  /** Optional Bode family envelopes when mode === 'ac' */
  freqs?: Float64Array;
  nominalDb?: Float64Array;
  minDb?: Float64Array;
  maxDb?: Float64Array;
  allRunsDb?: Float64Array[];
  labels?: string[];
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runStepOrMonteCarlo(doc: CircuitDocument, opts: StepMcOptions): StepMcResult {
  const rng = mulberry32(1337);
  const runs = opts.kind === 'step' ? (opts.stepValues?.length ?? 5) : Math.max(5, Math.min(200, opts.runs ?? 30));
  const scalarSamples = new Float64Array(runs);
  const labels: string[] = [];

  let freqs: Float64Array | undefined;
  let nominalDb: Float64Array | undefined;
  let minDb: Float64Array | undefined;
  let maxDb: Float64Array | undefined;
  const allRunsDb: Float64Array[] = [];

  if (opts.mode === 'ac') {
    const nomAc = runAcAnalysis(doc, {}, opts.targetNet);
    freqs = nomAc.freqs;
    nominalDb = nomAc.magDb;
    minDb = new Float64Array(nomAc.magDb.length).fill(Infinity);
    maxDb = new Float64Array(nomAc.magDb.length).fill(-Infinity);
  }

  for (let r = 0; r < runs; r++) {
    const modDoc: CircuitDocument = {
      ...doc,
      components: doc.components.map((c) => {
        if (opts.kind === 'step' && opts.stepCompId && opts.stepParamKey && (c.id === opts.stepCompId || c.refDes === opts.stepCompId)) {
          const val = opts.stepValues?.[r] ?? 1000;
          labels.push(`${c.refDes}.${opts.stepParamKey}=${val}`);
          return { ...c, params: { ...c.params, [opts.stepParamKey]: val } };
        }
        if (opts.kind === 'montecarlo') {
          const tol = c.tolerance ?? 0.05;
          const nextParams = { ...c.params };
          for (const key of ['resistance', 'capacitance', 'inductance']) {
            if (nextParams[key] !== undefined) {
              const base = parseSiValue(nextParams[key], doc.params);
              if (base !== null && base > 0) {
                // Uniform / triangular within [-tol, +tol]
                const delta = (rng() + rng() - 1) * tol;
                nextParams[key] = base * (1 + delta);
              }
            }
          }
          return { ...c, params: nextParams };
        }
        return c;
      })
    };

    if (opts.mode === 'ac') {
      const ac = runAcAnalysis(modDoc, {}, opts.targetNet);
      allRunsDb.push(ac.magDb);
      for (let i = 0; i < ac.magDb.length; i++) {
        if (minDb && ac.magDb[i] < minDb[i]) minDb[i] = ac.magDb[i];
        if (maxDb && ac.magDb[i] > maxDb[i]) maxDb[i] = ac.magDb[i];
      }
      scalarSamples[r] = ac.metrics.f3dBHz ?? ac.magDb[0] ?? 0;
    } else {
      const op = runOpAnalysis(compileTopology(modDoc), modDoc);
      scalarSamples[r] = op.nodeVoltagesByName.get(opts.targetNet) ?? 0;
    }
  }

  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < runs; i++) {
    sum += scalarSamples[i];
    if (scalarSamples[i] < min) min = scalarSamples[i];
    if (scalarSamples[i] > max) max = scalarSamples[i];
  }
  const mean = sum / runs;
  let varSum = 0;
  for (let i = 0; i < runs; i++) varSum += (scalarSamples[i] - mean) ** 2;

  return {
    kind: opts.kind,
    scalarSamples,
    mean,
    stdDev: Math.sqrt(varSum / runs),
    min,
    max,
    freqs,
    nominalDb,
    minDb,
    maxDb,
    allRunsDb: opts.mode === 'ac' ? allRunsDb : undefined,
    labels: labels.length > 0 ? labels : undefined
  };
}
