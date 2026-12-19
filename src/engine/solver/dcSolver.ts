import { compileTopology } from '../compiler/topology';
import type { AnalysisConfig, CircuitDocument } from '../model/types';
import { DEFAULT_ANALYSIS_CONFIG } from '../model/types';
import { runOpAnalysis } from './opSolver';

export interface DcSweepResult {
  xLabel: string;
  xValues: Float64Array;
  traces: Map<string, Float64Array>;
  /** For nested 2D sweeps, outer parameter label and curves */
  curves2D?: Array<{ paramLabel: string; values: Map<string, Float64Array> }>;
}

export function runDcSweep(
  doc: CircuitDocument,
  cfgOverride: Partial<AnalysisConfig> = {},
  traceNets?: string[]
): DcSweepResult {
  const cfg: AnalysisConfig = { ...DEFAULT_ANALYSIS_CONFIG, ...doc.analysis, ...cfgOverride };
  const step = cfg.dcStep === 0 ? 0.5 : Math.abs(cfg.dcStep) * Math.sign(cfg.dcStop - cfg.dcStart || 1);
  const xVals: number[] = [];
  const dir = Math.sign(step) || 1;
  for (let v = cfg.dcStart; dir > 0 ? v <= cfg.dcStop + 1e-12 : v >= cfg.dcStop - 1e-12; v += step) {
    xVals.push(Number(v.toPrecision(10)));
    if (xVals.length > 500) break;
  }

  const probeCompiled = compileTopology(doc);
  const nets = traceNets && traceNets.length > 0
    ? traceNets
    : probeCompiled.nodeNames.filter((n) => n !== 'GND').slice(0, 6);

  const sweepableTypes = new Set(['dcVoltage', 'battery', 'benchPsu', 'acSource', 'currentSource']);
  const explicitMatch = doc.components.find((c) => c.refDes === cfg.dcSourceId || c.id === cfg.dcSourceId);
  const resolvedSource = explicitMatch ?? doc.components.find((c) => sweepableTypes.has(c.type));
  const effectiveSourceRef = resolvedSource?.refDes ?? cfg.dcSourceId;
  const effectiveSourceId = resolvedSource?.id ?? cfg.dcSourceId;

  const run1D = (baseDoc: CircuitDocument): Map<string, Float64Array> => {
    const out = new Map<string, Float64Array>();
    for (const n of nets) out.set(n, new Float64Array(xVals.length));
    for (const c of baseDoc.components) {
      if (c.type !== 'ground') out.set(`I(${c.refDes})`, new Float64Array(xVals.length));
    }

    for (let i = 0; i < xVals.length; i++) {
      const workDoc: CircuitDocument = {
        ...baseDoc,
        components: baseDoc.components.map((c) =>
          c.refDes === effectiveSourceRef || c.id === effectiveSourceId
            ? { ...c, params: { ...c.params, voltage: xVals[i], current: xVals[i], dcOffset: xVals[i] } }
            : c
        )
      };
      const op = runOpAnalysis(compileTopology(workDoc), workDoc);
      for (const n of nets) {
        out.get(n)![i] = op.nodeVoltagesByName.get(n) ?? 0;
      }
      for (const c of workDoc.components) {
        const arr = out.get(`I(${c.refDes})`);
        if (arr) arr[i] = op.componentCurrents.get(c.id) ?? 0;
      }
    }
    return out;
  };

  const traces = run1D(doc);
  let curves2D: DcSweepResult['curves2D'];
  if (cfg.dc2SourceId && cfg.dc2Start !== undefined && cfg.dc2Stop !== undefined && cfg.dc2Step) {
    curves2D = [];
    const s2 = Math.abs(cfg.dc2Step) * Math.sign(cfg.dc2Stop - cfg.dc2Start || 1);
    const d2 = Math.sign(s2) || 1;
    for (let v2 = cfg.dc2Start; d2 > 0 ? v2 <= cfg.dc2Stop + 1e-12 : v2 >= cfg.dc2Stop - 1e-12; v2 += s2) {
      const modDoc: CircuitDocument = {
        ...doc,
        components: doc.components.map((c) =>
          c.refDes === cfg.dc2SourceId || c.id === cfg.dc2SourceId
            ? { ...c, params: { ...c.params, voltage: v2, current: v2 } }
            : c
        )
      };
      curves2D.push({
        paramLabel: `${cfg.dc2SourceId}=${Number(v2.toPrecision(4))}`,
        values: run1D(modDoc)
      });
      if (curves2D.length >= 16) break;
    }
  }

  return {
    xLabel: effectiveSourceRef,
    xValues: Float64Array.from(xVals),
    traces,
    curves2D
  };
}
