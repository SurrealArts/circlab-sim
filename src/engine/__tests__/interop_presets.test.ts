import { describe, expect, it } from 'vitest';
import { PRESET_LIBRARY } from '../../data/presets';
import { compileTopology } from '../compiler/topology';
import { exportBomCsv } from '../io/exporters';
import { importFalstadText } from '../io/falstadImport';
import { exportSpiceNetlist, importSpiceNetlist } from '../io/spiceNetlist';
import { LiveSimEngine } from '../solver/liveEngine';
import { runOpAnalysis } from '../solver/opSolver';

describe('SPICE/Falstad Interop, Exporters & 10 Curated Presets', () => {
  it('validates all 10 curated presets have 0 ERC errors, converge .op, and advance 50 Live steps cleanly', () => {
    expect(PRESET_LIBRARY).toHaveLength(10);
    for (const preset of PRESET_LIBRARY) {
      const compiled = compileTopology(preset.doc);
      const errors = compiled.ercDiagnostics.filter((d) => d.severity === 'error');
      expect(errors, `Preset "${preset.id}" ERC errors: ${JSON.stringify(errors)}`).toHaveLength(0);

      const op = runOpAnalysis(compiled, preset.doc);
      expect(op.converged, `Preset "${preset.id}" .op did not converge`).toBe(true);
      for (let i = 0; i < op.nodeVoltages.length; i++) {
        expect(Number.isFinite(op.nodeVoltages[i]), `Preset "${preset.id}" non-finite OP node`).toBe(true);
      }

      const engine = new LiveSimEngine();
      engine.loadCircuit(preset.doc, true);
      engine.advanceSteps(50);
      for (let i = 0; i < engine.store.nodeVoltages.length; i++) {
        expect(Number.isFinite(engine.store.nodeVoltages[i]), `Preset "${preset.id}" non-finite Live node`).toBe(true);
      }
    }
  });

  it('round-trips a SPICE .cir netlist with matching .op node voltages within 1e-4 V', () => {
    const preset = PRESET_LIBRARY.find((p) => p.id === 'basic-divider-led') ?? PRESET_LIBRARY[0];
    const spice = exportSpiceNetlist(preset.doc);
    expect(spice).toContain('V1');
    expect(spice).toContain('R1');
    expect(spice).toContain('.end');

    const imported = importSpiceNetlist(spice);
    const origOp = runOpAnalysis(compileTopology(preset.doc), preset.doc);
    const impOp = runOpAnalysis(compileTopology(imported), imported);
    expect(origOp.converged).toBe(true);
    expect(impOp.converged).toBe(true);

    // Verify key net voltages match cleanly within 1e-4 V
    for (const [net, vOrig] of origOp.nodeVoltagesByName) {
      if (net === 'GND' || net.startsWith('N')) continue;
      const vImp = impOp.nodeVoltagesByName.get(net);
      if (vImp !== undefined) {
        expect(Math.abs(vOrig - vImp)).toBeLessThan(1e-4);
      }
    }
  });

  it('imports a Falstad text circuit ($ 1 ...) and solves expected divider voltage', () => {
    const falstad = [
      '$ 1 0.000005 10.20027730826997 50 5 50 5e-11',
      'v 128 240 128 144 0 0 40 10 0 0 0.5',
      'g 128 240 128 256 0',
      'r 128 144 256 144 0 1000',
      'r 256 144 256 240 0 1000',
      'w 128 240 256 240 0'
    ].join('\n');

    const doc = importFalstadText(falstad);
    expect(doc.components.length).toBeGreaterThanOrEqual(4);
    const compiled = compileTopology(doc);
    const op = runOpAnalysis(compiled, doc);
    expect(op.converged).toBe(true);
    // Divider midpoint must be 5.0V (from 10V / 2)
    const vals = Array.from(op.nodeVoltages);
    expect(vals.some((v) => Math.abs(v - 10) < 1e-3)).toBe(true);
    expect(vals.some((v) => Math.abs(v - 5) < 1e-3)).toBe(true);
  });

  it('exports grouped BOM CSV with accurate counts and refDes', () => {
    const bcd = PRESET_LIBRARY.find((p) => p.id === 'bcd-7seg-74xx')!;
    const csv = exportBomCsv(bcd.doc);
    expect(csv).toContain('Count,Type,Value,RefDes');
    expect(csv).toContain('7,resistor');
  });
});
