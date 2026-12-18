import { describe, expect, it } from 'vitest';
import { PRESET_LIBRARY } from '../../data/presets';
import { compileTopology } from '../compiler/topology';
import { exportBomCsv } from '../io/exporters';
import { exportFalstadXml, importFalstad, importFalstadText } from '../io/falstadImport';
import { exportSpiceNetlist, importSpiceNetlist } from '../io/spiceNetlist';
import { LiveSimEngine } from '../solver/liveEngine';
import { runOpAnalysis } from '../solver/opSolver';

describe('SPICE/Falstad Interop, Exporters & 11 Curated Presets', () => {
  it('validates all 11 curated presets have 0 ERC errors, converge .op, and advance 50 Live steps cleanly', () => {
    expect(PRESET_LIBRARY).toHaveLength(11);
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

  it('imports user Falstad <cir> op-amp voltage follower XML, creates probes, has 0 ERC errors, and tracks 5V 40Hz sine within 0.05V', () => {
    const xml = `<cir f="1" ts="0.000005" ic="10.20027730826997" cb="57" pb="50" vr="5" mts="5e-11">
  <v x="96 224 96 80" f="0" wf="1" fr="40" maxv="5"/>
  <g x="96 224 96 272" f="0"/>
  <w x="192 176 192 224" f="0"/>
  <a x="192 160 320 160" f="1" ma="15" mi="-15" ga="100000" vd="0.000014791923540036223"/>
  <w x="320 160 320 224" f="0"/>
  <w x="96 80 192 80" f="0"/>
  <w x="192 80 192 144" f="0"/>
  <w x="192 224 320 224" f="0"/>
  <O x="384 160 432 160" f="0" sc="0"/>
  <w x="320 160 384 160" f="0"/>
  <r x="384 160 384 224" f="0" r="1000"/>
  <g x="384 224 384 272" f="0"/>
  <o en="0" sp="64" f="x2" p="0">
    <p v="0" sc="5"/>
    <p v="3" sc="0.00009765625"/>
  </o>
  <o en="8" sp="64" f="x2" p="1">
    <p v="0" sc="5"/>
  </o>
</cir>`;

    const doc = importFalstad(xml);
    expect(doc.components.length).toBeGreaterThanOrEqual(5);
    expect(doc.probes.length).toBeGreaterThanOrEqual(2);
    const opamp = doc.components.find((c) => c.type === 'opamp')!;
    expect(opamp).toBeDefined();
    expect(Boolean(opamp.mirrorY)).toBe(false);

    const compiled = compileTopology(doc);
    const errors = compiled.ercDiagnostics.filter((d) => d.severity === 'error');
    expect(errors, `ERC errors: ${JSON.stringify(errors)}`).toHaveLength(0);

    const op = runOpAnalysis(compiled, doc);
    expect(op.converged).toBe(true);

    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.advanceToTime(0.00625, 2e-5); // Quarter cycle of 40Hz -> +5.0V peak
    const src = doc.components.find((c) => c.type === 'acSource')!;
    const vIn = engine.store.nodeVoltages[compiled.pinNodeMap.get(`${src.id}:+`) ?? 0] ?? 0;
    const vOut = engine.store.nodeVoltages[compiled.pinNodeMap.get(`${opamp.id}:out`) ?? 0] ?? 0;
    expect(Math.abs(vIn - 5)).toBeLessThan(0.15);
    expect(Math.abs(vOut - vIn)).toBeLessThan(0.05);
  });

  it('supports f="0" mirrorY op-amp, 1-post <R> rail, <adj> slider, and XML round-trip .op accuracy', () => {
    const xml = `<cir ts="0.000005">
  <R x="96 80 96 48" f="0" wf="0" maxv="9"/>
  <r x="96 80 96 144" f="0" r="1000"/>
  <r x="96 144 96 208" f="0" r="2000"/>
  <g x="96 208 96 240" f="0"/>
  <a x="160 144 256 144" f="0" ma="15" mi="-15" ga="100000"/>
  <adj e="1" mn="1" mx="10000" st="Sweep R1"/>
</cir>`;
    const doc = importFalstad(xml);
    const opamp = doc.components.find((c) => c.type === 'opamp')!;
    expect(opamp.mirrorY).toBe(true);
    expect(doc.components.some((c) => c.type === 'powerRail')).toBe(true);
    expect(doc.sliders.length).toBeGreaterThanOrEqual(1);

    // Export XML -> re-import -> compare divider voltages
    const divPreset = PRESET_LIBRARY.find((p) => p.id === 'basic-divider-led') ?? PRESET_LIBRARY[0];
    const reimported = importFalstad(exportFalstadXml(divPreset.doc));
    const origOp = runOpAnalysis(compileTopology(divPreset.doc), divPreset.doc);
    const impOp = runOpAnalysis(compileTopology(reimported), reimported);
    expect(origOp.converged).toBe(true);
    expect(impOp.converged).toBe(true);
    for (const v of origOp.nodeVoltages) {
      if (Math.abs(v) < 1e-3) continue;
      const closest = Array.from(impOp.nodeVoltages).reduce((best, x) =>
        Math.abs(x - v) < Math.abs(best - v) ? x : best
      );
      expect(Math.abs(closest - v)).toBeLessThan(1e-4);
    }
  });

  it('imports Falstad Tesla Coil XML with dual <T> transformers and 9.6kV <SparkGap>, solves cleanly, and round-trips <T>', () => {
    const teslaXml = `<cir f="1" ts="1e-8">
  <v x="64 224 64 128" f="0" wf="1" fr="60" maxv="170"/>
  <r x="64 128 128 128" f="0" r="10"/>
  <g x="64 224 64 272" f="0"/>
  <T x="160 128 224 128" f="0" in="4" ra="100" co="0.999" wi="64"/>
  <g x="160 192 160 224" f="0"/>
  <w x="128 128 160 128" f="0"/>
  <SparkGap x="288 128 288 224" f="0" on="10" of="1000000000" br="9600" ho="0.01"/>
  <w x="224 128 288 128" f="0"/>
  <w x="224 192 288 224" f="0"/>
  <g x="288 224 288 272" f="0"/>
  <c x="288 128 352 128" f="0" c="2e-8"/>
  <T x="352 128 416 128" f="0" in="0.00001" ra="31.6227" co="0.25" wi="64"/>
  <w x="288 224 352 192" f="0"/>
  <c x="416 64 416 128" f="0" c="2.5e-11"/>
  <r x="416 192 416 240" f="0" r="0.1"/>
  <g x="416 240 416 272" f="0"/>
  <g x="480 240 480 272" f="0"/>
  <w x="416 64 480 64" f="0"/>
  <w x="480 64 480 240" f="0"/>
  <o en="6" sp="64" f="2" p="0"><p v="0" sc="10000"/></o>
  <o en="13" sp="64" f="2" p="1"><p v="0" sc="1000"/></o>
</cir>`;
    const doc = importFalstad(teslaXml);
    const xfmrs = doc.components.filter((c) => c.type === 'transformer');
    expect(xfmrs).toHaveLength(2);
    expect(Number(xfmrs[0].params.l1)).toBeCloseTo(4, 5);
    expect(Number(xfmrs[0].params.l2)).toBeCloseTo(40000, 0);
    expect(Number(xfmrs[1].params.coupling)).toBeCloseTo(0.25, 3);

    const sg = doc.components.find((c) => c.type === 'sparkGap')!;
    expect(sg).toBeDefined();
    expect(Number(sg.params.vBreak)).toBe(9600);
    expect(Number(sg.params.rOn)).toBe(10);
    expect(doc.probes.length).toBeGreaterThanOrEqual(2);

    const compiled = compileTopology(doc);
    expect(compiled.ercDiagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    const eng = new LiveSimEngine();
    eng.loadCircuit(doc, true);
    eng.advanceSteps(30);
    for (const v of eng.store.nodeVoltages) {
      expect(Number.isFinite(v)).toBe(true);
    }

    const exported = exportFalstadXml(doc);
    expect(exported).toContain('<T ');
    expect(exported).toContain('br="9600"');
    const reDoc = importFalstad(exported);
    expect(reDoc.components.filter((c) => c.type === 'transformer')).toHaveLength(2);
  });
});
