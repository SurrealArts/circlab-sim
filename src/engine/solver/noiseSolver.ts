import { compileTopology } from '../compiler/topology';
import { ComplexMnaMatrix } from '../math/mnaMatrix';
import type { AnalysisConfig, CircuitDocument } from '../model/types';
import { DEFAULT_ANALYSIS_CONFIG } from '../model/types';
import { runOpAnalysis } from './opSolver';

export interface NoiseContributor {
  label: string;
  integratedV2: number;
  percent: number;
}

export interface NoiseResult {
  freqs: Float64Array;
  /** Output-referred noise density in V/sqrt(Hz) */
  vOnoise: Float64Array;
  integratedRmsV: number;
  contributors: NoiseContributor[];
}

/**
 * Computes output-referred noise spectral density using a single adjoint
 * transpose solve $Y^T(j\omega) V_a = e_{\text{out}}$ per frequency point.
 */
export function runNoiseAnalysis(
  doc: CircuitDocument,
  cfgOverride: Partial<AnalysisConfig> = {}
): NoiseResult {
  const cfg: AnalysisConfig = { ...DEFAULT_ANALYSIS_CONFIG, ...doc.analysis, ...cfgOverride };
  const compiled = compileTopology(doc);
  const op = runOpAnalysis(compiled, doc);
  const params = doc.params ?? {};
  const tempK = (cfg.tempC ?? 27) + 273.15;

  const f0 = Math.max(1e-2, cfg.acStartHz);
  const f1 = Math.max(f0 * 1.1, cfg.acStopHz);
  const count = Math.max(5, Math.min(400, Math.round(Math.log10(f1 / f0) * Math.max(2, cfg.acPointsPerDecade)) + 1));
  const freqs = new Float64Array(count);
  const vOnoise = new Float64Array(count);

  let outGlobalNode = compiled.nodeNames.indexOf(cfg.noiseOutNet);
  if (outGlobalNode <= 0) {
    const outFallback = compiled.nodeNames.find((n) => n === 'OUT' || n === 'VOUT');
    const probeFallback = doc.probes.find((p) => p.kind === 'voltage' && compiled.nodeNames.includes(p.targetA))?.targetA;
    const lastFallback = compiled.nodeNames.length > 1 ? compiled.nodeNames[compiled.nodeNames.length - 1] : 'GND';
    const picked = outFallback ?? probeFallback ?? lastFallback;
    outGlobalNode = Math.max(0, compiled.nodeNames.indexOf(picked));
  }
  let targetRtIdx = -1;
  let targetLocalNode = 0;
  if (outGlobalNode > 0) {
    op.runtimes.forEach((rt, idx) => {
      const ln = rt.island.localNodeMap.get(outGlobalNode);
      if (ln && ln > 0) {
        targetRtIdx = idx;
        targetLocalNode = ln;
      }
    });
  }

  const contribTotals = new Map<string, number>();
  let totalIntegratedV2 = 0;

  if (targetRtIdx >= 0 && targetLocalNode > 0) {
    const rt = op.runtimes[targetRtIdx];
    const cm = new ComplexMnaMatrix(rt.totalVars);
    const eOutRe = new Float64Array(rt.totalVars);
    const eOutIm = new Float64Array(rt.totalVars);
    eOutRe[targetLocalNode - 1] = 1.0;
    const vaRe = new Float64Array(rt.totalVars);
    const vaIm = new Float64Array(rt.totalVars);

    for (let fi = 0; fi < count; fi++) {
      const f = f0 * Math.pow(f1 / f0, count === 1 ? 0 : fi / (count - 1));
      freqs[fi] = f;
      const omega = 2 * Math.PI * f;

      cm.clear();
      for (const ln of rt.localBleedNodes) cm.stampAdmittance(ln, 0, 1e-9, 0);
      for (const slot of rt.slots) {
        slot.model.stampAC?.({
          mna: cm,
          nodes: slot.localNodes,
          extraRows: slot.extraRows,
          internalNodes: slot.internalNodes,
          comp: slot.comp,
          state: slot.state,
          params,
          omega,
          opSolution: op.islandSolutions[targetRtIdx]
        });
      }
      if (!cm.factor()) continue;
      cm.solveTranspose(eOutRe, eOutIm, vaRe, vaIm);

      let psdSum = 0;
      const df = fi > 0 ? freqs[fi] - freqs[fi - 1] : 0;

      for (const slot of rt.slots) {
        const gens = slot.model.noiseGenerators?.({
          nodes: slot.localNodes,
          extraRows: slot.extraRows,
          internalNodes: slot.internalNodes,
          comp: slot.comp,
          state: slot.state,
          params,
          freqHz: f,
          tempK,
          opSolution: op.islandSolutions[targetRtIdx]
        });
        if (!gens) continue;
        for (const g of gens) {
          const vPRe = g.nPlus > 0 ? vaRe[g.nPlus - 1] : 0;
          const vPIm = g.nPlus > 0 ? vaIm[g.nPlus - 1] : 0;
          const vNRe = g.nMinus > 0 ? vaRe[g.nMinus - 1] : 0;
          const vNIm = g.nMinus > 0 ? vaIm[g.nMinus - 1] : 0;
          const dRe = vPRe - vNRe;
          const dIm = vPIm - vNIm;
          const gainSq = dRe * dRe + dIm * dIm;
          const termPsd = gainSq * g.psdA2PerHz;
          psdSum += termPsd;
          const weight = df > 0 ? df : f / Math.max(1, count);
          contribTotals.set(g.label, (contribTotals.get(g.label) ?? 0) + termPsd * weight);
        }
      }
      vOnoise[fi] = Math.sqrt(Math.max(0, psdSum));
      if (fi > 0) {
        const avgPsd = 0.5 * (vOnoise[fi] * vOnoise[fi] + vOnoise[fi - 1] * vOnoise[fi - 1]);
        totalIntegratedV2 += avgPsd * (freqs[fi] - freqs[fi - 1]);
      }
    }
  } else {
    for (let fi = 0; fi < count; fi++) {
      freqs[fi] = f0 * Math.pow(f1 / f0, count === 1 ? 0 : fi / (count - 1));
    }
  }

  const sumContrib = Array.from(contribTotals.values()).reduce((a, b) => a + b, 0) || 1;
  const contributors: NoiseContributor[] = Array.from(contribTotals.entries())
    .map(([label, integratedV2]) => ({
      label,
      integratedV2,
      percent: (integratedV2 / sumContrib) * 100
    }))
    .sort((a, b) => b.percent - a.percent);

  return {
    freqs,
    vOnoise,
    integratedRmsV: Math.sqrt(Math.max(0, totalIntegratedV2)),
    contributors
  };
}
