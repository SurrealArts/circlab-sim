import { compileTopology } from '../compiler/topology';
import { cAbs, cArg, cDiv, type Complex } from '../math/complex';
import { ComplexMnaMatrix } from '../math/mnaMatrix';
import type { AnalysisConfig, CircuitDocument } from '../model/types';
import { DEFAULT_ANALYSIS_CONFIG } from '../model/types';
import { parseSiValue } from '../utils/si';
import { runOpAnalysis } from './opSolver';

export interface Rf1PortData {
  z0: number;
  zRe: Float64Array;
  zIm: Float64Array;
  gammaRe: Float64Array;
  gammaIm: Float64Array;
  vswr: Float64Array;
  returnLossDb: Float64Array;
}

export interface Rf2PortData {
  z0: number;
  s11Re: Float64Array;
  s11Im: Float64Array;
  s21Re: Float64Array;
  s21Im: Float64Array;
  s12Re: Float64Array;
  s12Im: Float64Array;
  s22Re: Float64Array;
  s22Im: Float64Array;
}

export interface AcMetrics {
  passbandGainDb: number;
  f3dBHz: number | null;
  gainMarginDb: number | null;
  phaseMarginDeg: number | null;
}

export interface AcResult {
  freqs: Float64Array;
  magDb: Float64Array;
  phaseDeg: Float64Array;
  re: Float64Array;
  im: Float64Array;
  outNetName: string;
  metrics: AcMetrics;
  rf1Port?: Rf1PortData;
  rf2Port?: Rf2PortData;
}

function buildFreqGrid(startHz: number, stopHz: number, ptsPerDec: number): Float64Array {
  const f0 = Math.max(1e-3, startHz);
  const f1 = Math.max(f0 * 1.01, stopHz);
  const decades = Math.max(0.05, Math.log10(f1 / f0));
  const count = Math.max(5, Math.min(2000, Math.round(decades * Math.max(2, ptsPerDec)) + 1));
  const freqs = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1);
    freqs[i] = f0 * Math.pow(f1 / f0, t);
  }
  return freqs;
}

export function runAcAnalysis(
  doc: CircuitDocument,
  cfgOverride: Partial<AnalysisConfig> = {},
  outNetOverride?: string
): AcResult {
  const cfg: AnalysisConfig = { ...DEFAULT_ANALYSIS_CONFIG, ...doc.analysis, ...cfgOverride };
  const compiled = compileTopology(doc);
  const op = runOpAnalysis(compiled, doc);
  const params = doc.params ?? {};

  const freqs = buildFreqGrid(cfg.acStartHz, cfg.acStopHz, cfg.acPointsPerDecade);
  const nPts = freqs.length;

  // Determine target output net
  let outNetName = outNetOverride ?? compiled.nodeNames.find((n) => n === 'OUT' || n === 'VOUT') ?? '';
  if (!outNetName) {
    const vProbe = doc.probes.find((p) => p.kind === 'voltage');
    outNetName = vProbe?.targetA ?? (compiled.nodeNames[compiled.nodeNames.length - 1] || 'GND');
  }
  const outGlobalNode = Math.max(0, compiled.nodeNames.indexOf(outNetName));

  const re = new Float64Array(nPts);
  const im = new Float64Array(nPts);
  const magDb = new Float64Array(nPts);
  const phaseDeg = new Float64Array(nPts);

  // Detect RF ports across islands
  let port1Info: { rtIdx: number; slotIdx: number; z0: number } | null = null;
  let port2Info: { rtIdx: number; slotIdx: number; z0: number } | null = null;
  op.runtimes.forEach((rt, rtIdx) => {
    rt.slots.forEach((slot, slotIdx) => {
      if (slot.comp.type === 'rfPort') {
        const pn = Math.round(parseSiValue(slot.comp.params.portNum, params) ?? 1);
        const z0 = Math.max(1, parseSiValue(slot.comp.params.z0, params) ?? cfg.rfZ0);
        if (pn === 1 && !port1Info) port1Info = { rtIdx, slotIdx, z0 };
        else if (pn === 2 && !port2Info) port2Info = { rtIdx, slotIdx, z0 };
      }
    });
  });

  const has1Port = port1Info !== null;
  const has2Port = port1Info !== null && port2Info !== null;
  const z0Ref = (port1Info as { z0: number } | null)?.z0 ?? cfg.rfZ0;

  const rf1Port: Rf1PortData | undefined = has1Port
    ? {
        z0: z0Ref,
        zRe: new Float64Array(nPts),
        zIm: new Float64Array(nPts),
        gammaRe: new Float64Array(nPts),
        gammaIm: new Float64Array(nPts),
        vswr: new Float64Array(nPts),
        returnLossDb: new Float64Array(nPts)
      }
    : undefined;

  const rf2Port: Rf2PortData | undefined = has2Port
    ? {
        z0: z0Ref,
        s11Re: new Float64Array(nPts),
        s11Im: new Float64Array(nPts),
        s21Re: new Float64Array(nPts),
        s21Im: new Float64Array(nPts),
        s12Re: new Float64Array(nPts),
        s12Im: new Float64Array(nPts),
        s22Re: new Float64Array(nPts),
        s22Im: new Float64Array(nPts)
      }
    : undefined;

  const complexMats = op.runtimes.map((rt) => new ComplexMnaMatrix(rt.totalVars));
  const outReVecs = op.runtimes.map((rt) => new Float64Array(rt.totalVars));
  const outImVecs = op.runtimes.map((rt) => new Float64Array(rt.totalVars));

  const solveAtFreq = (omega: number, activeRfPort: number) => {
    for (let rIdx = 0; rIdx < op.runtimes.length; rIdx++) {
      const rt = op.runtimes[rIdx];
      const cm = complexMats[rIdx];
      if (rt.totalVars === 0) continue;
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
          opSolution: op.islandSolutions[rIdx],
          activeRfPort,
          rfExciteMag: 2
        });
      }
      if (cm.factor()) {
        cm.solve(outReVecs[rIdx], outImVecs[rIdx]);
      } else {
        outReVecs[rIdx].fill(0);
        outImVecs[rIdx].fill(0);
      }
    }
  };

  let prevPhase = 0;
  for (let fi = 0; fi < nPts; fi++) {
    const omega = 2 * Math.PI * freqs[fi];
    solveAtFreq(omega, 1);

    // Output transfer node
    let vRe = 0;
    let vIm = 0;
    if (outGlobalNode > 0) {
      for (let rIdx = 0; rIdx < op.runtimes.length; rIdx++) {
        const ln = op.runtimes[rIdx].island.localNodeMap.get(outGlobalNode);
        if (ln && ln > 0) {
          vRe = outReVecs[rIdx][ln - 1];
          vIm = outImVecs[rIdx][ln - 1];
          break;
        }
      }
    }
    re[fi] = vRe;
    im[fi] = vIm;
    const mag = Math.hypot(vRe, vIm);
    magDb[fi] = 20 * Math.log10(Math.max(1e-12, mag));
    let deg = (Math.atan2(vIm, vRe) * 180) / Math.PI;
    if (fi > 0) {
      while (deg - prevPhase > 180) deg -= 360;
      while (deg - prevPhase < -180) deg += 360;
    }
    phaseDeg[fi] = deg;
    prevPhase = deg;

    // 1-Port RF Impedance & Smith
    if (rf1Port && port1Info) {
      const p1 = port1Info as { rtIdx: number; slotIdx: number; z0: number };
      const slot1 = op.runtimes[p1.rtIdx].slots[p1.slotIdx];
      const nP = slot1.localNodes[0];
      const nM = slot1.localNodes[1];
      const vr = outReVecs[p1.rtIdx];
      const vi = outImVecs[p1.rtIdx];
      const vPort: Complex = {
        re: (nP > 0 ? vr[nP - 1] : 0) - (nM > 0 ? vr[nM - 1] : 0),
        im: (nP > 0 ? vi[nP - 1] : 0) - (nM > 0 ? vi[nM - 1] : 0)
      };
      // Current entering DUT is -x[extraRow]
      const iRow = slot1.extraRows[0];
      const iDut: Complex = { re: -vr[iRow], im: -vi[iRow] };
      const zin = cDiv(vPort, iDut);
      const gamma = cDiv(
        { re: zin.re - p1.z0, im: zin.im },
        { re: zin.re + p1.z0, im: zin.im }
      );
      const gMag = Math.min(0.999999, cAbs(gamma));
      rf1Port.zRe[fi] = zin.re;
      rf1Port.zIm[fi] = zin.im;
      rf1Port.gammaRe[fi] = gamma.re;
      rf1Port.gammaIm[fi] = gamma.im;
      rf1Port.vswr[fi] = (1 + gMag) / Math.max(1e-6, 1 - gMag);
      rf1Port.returnLossDb[fi] = -20 * Math.log10(Math.max(1e-7, gMag));

      if (rf2Port && port2Info) {
        const p2 = port2Info as { rtIdx: number; slotIdx: number; z0: number };
        const slot2 = op.runtimes[p2.rtIdx].slots[p2.slotIdx];
        const vr2 = outReVecs[p2.rtIdx];
        const vi2 = outImVecs[p2.rtIdx];
        const n2P = slot2.localNodes[0];
        const n2M = slot2.localNodes[1];
        const v2: Complex = {
          re: (n2P > 0 ? vr2[n2P - 1] : 0) - (n2M > 0 ? vr2[n2M - 1] : 0),
          im: (n2P > 0 ? vi2[n2P - 1] : 0) - (n2M > 0 ? vi2[n2M - 1] : 0)
        };
        const sScale21 = Math.sqrt(p1.z0 / p2.z0);
        rf2Port.s11Re[fi] = gamma.re;
        rf2Port.s11Im[fi] = gamma.im;
        rf2Port.s21Re[fi] = v2.re * sScale21;
        rf2Port.s21Im[fi] = v2.im * sScale21;

        // Second excitation from Port 2 -> S22 and S12
        solveAtFreq(omega, 2);
        const v2_2: Complex = {
          re: (n2P > 0 ? outReVecs[p2.rtIdx][n2P - 1] : 0) - (n2M > 0 ? outReVecs[p2.rtIdx][n2M - 1] : 0),
          im: (n2P > 0 ? outImVecs[p2.rtIdx][n2P - 1] : 0) - (n2M > 0 ? outImVecs[p2.rtIdx][n2M - 1] : 0)
        };
        const iRow2 = slot2.extraRows[0];
        const iDut2: Complex = { re: -outReVecs[p2.rtIdx][iRow2], im: -outImVecs[p2.rtIdx][iRow2] };
        const zin2 = cDiv(v2_2, iDut2);
        const g2 = cDiv(
          { re: zin2.re - p2.z0, im: zin2.im },
          { re: zin2.re + p2.z0, im: zin2.im }
        );
        const v1_2: Complex = {
          re: (nP > 0 ? outReVecs[p1.rtIdx][nP - 1] : 0) - (nM > 0 ? outReVecs[p1.rtIdx][nM - 1] : 0),
          im: (nP > 0 ? outImVecs[p1.rtIdx][nP - 1] : 0) - (nM > 0 ? outImVecs[p1.rtIdx][nM - 1] : 0)
        };
        const sScale12 = Math.sqrt(p2.z0 / p1.z0);
        rf2Port.s22Re[fi] = g2.re;
        rf2Port.s22Im[fi] = g2.im;
        rf2Port.s12Re[fi] = v1_2.re * sScale12;
        rf2Port.s12Im[fi] = v1_2.im * sScale12;
      }
    }
  }

  // Extract Bode metrics (-3dB, GM, PM)
  const passbandGainDb = magDb[0] ?? 0;
  let f3dBHz: number | null = null;
  let gainMarginDb: number | null = null;
  let phaseMarginDeg: number | null = null;

  for (let i = 1; i < nPts; i++) {
    if (f3dBHz === null && magDb[i] <= passbandGainDb - 3.0103 && magDb[i - 1] > passbandGainDb - 3.0103) {
      const frac = (passbandGainDb - 3.0103 - magDb[i - 1]) / (magDb[i] - magDb[i - 1]);
      f3dBHz = freqs[i - 1] * Math.pow(freqs[i] / freqs[i - 1], Math.max(0, Math.min(1, frac)));
    }
    if (phaseMarginDeg === null && magDb[i] <= 0 && magDb[i - 1] > 0) {
      phaseMarginDeg = 180 + phaseDeg[i];
    }
    if (gainMarginDb === null && phaseDeg[i] <= -180 && phaseDeg[i - 1] > -180) {
      gainMarginDb = -magDb[i];
    }
  }

  void cArg;
  return {
    freqs,
    magDb,
    phaseDeg,
    re,
    im,
    outNetName,
    metrics: { passbandGainDb, f3dBHz, gainMarginDb, phaseMarginDeg },
    rf1Port,
    rf2Port
  };
}
