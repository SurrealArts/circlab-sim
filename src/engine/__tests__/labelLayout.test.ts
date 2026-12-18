import { describe, expect, it } from 'vitest';
import { computeSchematicLabelLayout, rectsOverlap, type LabelRect } from '../../canvas/labelLayout';
import { getComponentBounds } from '../../canvas/symbols';
import { SimStore } from '../../store/simStore';
import { compileTopology } from '../compiler/topology';
import { importFalstad } from '../io/falstadImport';
import type { CircuitDocument, ComponentInstance } from '../model/types';
import { LiveSimEngine } from '../solver/liveEngine';

const TESLA_COIL_XML = `<cir f="1" ts="1e-8" ic="12.050203812241895" cb="30" pb="50" vr="120" mts="5e-11">
  <g x="240 304 240 336" f="0"/>
  <r x="240 256 176 256" f="0" r="10"/>
  <R x="176 256 144 256" f="0" wf="1" fr="60" maxv="169.7056274847714"/>
  <T x="240 256 320 304" f="2" in="10" ra="100" co="0.999" wi="48" c0="-0.22315965834894358" c1="0.0022339536245314937"/>
  <c x="384 224 464 224" f="0" c="2e-8" iv="0.001" sr="0" vd="9786.282384387965"/>
  <w x="320 304 320 336" f="0"/>
  <w x="384 336 464 336" f="0"/>
  <w x="320 224 320 256" f="0"/>
  <g x="320 336 320 368" f="0"/>
  <w x="320 224 384 224" f="2"/>
  <w x="320 336 384 336" f="0"/>
  <w x="464 224 464 256" f="0"/>
  <w x="464 304 464 336" f="0"/>
  <c x="528 256 528 144" f="0" c="2.5e-11" iv="0.001" sr="0" vd="-0.0056773456981388725"/>
  <r x="528 304 528 352" f="0" r="0.1"/>
  <g x="528 352 528 368" f="0"/>
  <T x="464 256 528 304" f="2" in="0.0000316628" ra="28.28427" co="0.1" wi="48" c0="-0.002243739914809677" c1="6.763234550845276e-9"/>
  <SparkGap x="384 224 384 336" f="0" on="1" of="1000000000" br="10000" ho="0.001"/>
  <w x="528 144 592 144" f="0"/>
  <g x="592 144 592 368" f="0"/>
  <o en="17" sp="64" f="x3" p="0">
    <p v="0" sc="10240"/>
    <p v="3" sc="0.00009765625"/>
  </o>
  <o en="13" sp="64" f="x2" p="0">
    <p v="0" sc="0.009765625"/>
    <p v="3" sc="0.00009765625"/>
  </o>
</cir>`;

const BUCK_COMPACT_XML = `<cir f="1" ts="0.000005" vr="5">
  <R x="160 160 160 128" f="0" wf="0" maxv="5"/>
  <R x="160 224 160 192" f="0" wf="2" fr="1000" maxv="5"/>
  <f x="160 192 224 192" f="1"/>
  <w x="160 160 160 192" f="0"/>
  <d x="224 272 224 192" f="0"/>
  <l x="224 192 304 192" f="0" l="1"/>
  <c x="304 192 304 272" f="0" c="0.00001"/>
  <r x="368 192 368 272" f="0" r="1000"/>
  <w x="304 192 368 192" f="0"/>
  <w x="224 272 304 272" f="0"/>
  <w x="304 272 368 272" f="0"/>
  <g x="224 272 224 304" f="0"/>
  <O x="368 192 416 192" f="0"/>
  <o en="1" sp="64" f="x2" p="0"><p v="0" sc="5"/></o>
  <o en="12" sp="64" f="x2" p="1"><p v="0" sc="5"/></o>
</cir>`;

function compRect(c: ComponentInstance, doc: CircuitDocument): LabelRect {
  const raw = getComponentBounds(c, doc);
  const swap = c.rotation === 90 || c.rotation === 270;
  const hw = (swap ? raw.h : raw.w) * 0.5;
  const hh = (swap ? raw.w : raw.h) * 0.5;
  return { x1: c.x - hw, y1: c.y - hh, x2: c.x + hw, y2: c.y + hh };
}

function assertCleanLayout(doc: CircuitDocument, showOpOverlays: boolean) {
  const compiled = compileTopology(doc);
  let store = new SimStore();
  if (showOpOverlays) {
    const engine = new LiveSimEngine();
    engine.loadCircuit(doc, true);
    engine.stepFrame(40);
    store = engine.store;
  }
  const layout = computeSchematicLabelLayout(doc, compiled, store, showOpOverlays);
  const allBoxes: Array<{ id: string; box: LabelRect }> = [
    ...layout.compLabels.map((l) => ({ id: l.compId, box: l.box })),
    ...layout.netChips.map((n) => ({ id: n.id, box: n.box }))
  ];

  for (let i = 0; i < allBoxes.length; i++) {
    for (let j = i + 1; j < allBoxes.length; j++) {
      expect(
        rectsOverlap(allBoxes[i].box, allBoxes[j].box),
        `Label overlap between ${allBoxes[i].id} and ${allBoxes[j].id} (op=${showOpOverlays})`
      ).toBe(false);
    }
  }

  const cBoxes = doc.components.map((c) => ({ id: c.refDes, box: compRect(c, doc) }));
  for (const lb of allBoxes) {
    for (const cb of cBoxes) {
      expect(
        rectsOverlap(lb.box, cb.box),
        `Label ${lb.id} overlaps component body ${cb.id} (op=${showOpOverlays})`
      ).toBe(false);
    }
  }
}

describe('Falstad compact spacing & collision-avoiding label layout', () => {
  it('imports Tesla Coil XML without unsolicited VIN clutter and places labels with zero collisions', () => {
    const doc = importFalstad(TESLA_COIL_XML);
    expect(doc.components.length).toBeGreaterThanOrEqual(11);
    expect(doc.netLabels.some((n) => n.name === 'VIN1')).toBe(false);
    expect(doc.probes).toHaveLength(2);

    assertCleanLayout(doc, false);
    assertCleanLayout(doc, true);
  });

  it('auto-scales compact Buck Converter XML to avoid component overlap and places labels cleanly', () => {
    const doc = importFalstad(BUCK_COMPACT_XML);
    expect(doc.probes).toHaveLength(2);

    // Non-ground components must not overlap each other
    const cBoxes = doc.components
      .filter((c) => c.type !== 'ground' && c.type !== 'noConnect')
      .map((c) => ({ id: c.refDes, box: compRect(c, doc) }));
    for (let i = 0; i < cBoxes.length; i++) {
      for (let j = i + 1; j < cBoxes.length; j++) {
        expect(
          rectsOverlap(cBoxes[i].box, cBoxes[j].box),
          `Component overlap ${cBoxes[i].id} vs ${cBoxes[j].id}`
        ).toBe(false);
      }
    }

    assertCleanLayout(doc, false);
    assertCleanLayout(doc, true);
  });
});
