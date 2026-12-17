import { describe, expect, it } from 'vitest';
import {
  buildManhattanPoints,
  dragWirePinchFromSnapshot,
  findWireJunctions,
  moveComponentPreservingWires,
  moveSelectionPreservingWires,
  pinchWireAtPoint,
  snapToGrid
} from '../../canvas/router';
import { PRESET_LIBRARY } from '../../data/presets';
import { compileTopology } from '../compiler/topology';
import { runOpAnalysis } from '../solver/opSolver';
import type { CircuitDocument } from '../model/types';

describe('Manhattan Router & Wire-Preserving Drag', () => {
  it('snaps coordinates to 16px grid and routes orthogonal L-elbows with flip', () => {
    expect(snapToGrid(23)).toBe(16);
    expect(snapToGrid(25)).toBe(32);

    const p1 = buildManhattanPoints({ x: 0, y: 0 }, { x: 64, y: 48 }, false);
    expect(p1).toEqual([
      { x: 0, y: 0 },
      { x: 64, y: 0 },
      { x: 64, y: 48 }
    ]);

    const p2 = buildManhattanPoints({ x: 0, y: 0 }, { x: 64, y: 48 }, true);
    expect(p2).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 48 },
      { x: 64, y: 48 }
    ]);

    // Collinear produces 2 points
    expect(buildManhattanPoints({ x: 16, y: 32 }, { x: 96, y: 32 }, false)).toEqual([
      { x: 16, y: 32 },
      { x: 96, y: 32 }
    ]);
  });

  it('detects T-junction dots while ignoring 4-way non-connecting crossings', () => {
    const wires = [
      // Horizontal bus
      { id: 'w1', points: [{ x: 0, y: 32 }, { x: 128, y: 32 }] },
      // Vertical wire terminating on w1 (T-junction at 64,32)
      { id: 'w2', points: [{ x: 64, y: 32 }, { x: 64, y: 96 }] },
      // Vertical wire crossing w1 without stopping (4-way bridge at 96,32 -> NOT a junction)
      { id: 'w3', points: [{ x: 96, y: 0 }, { x: 96, y: 96 }] }
    ];
    const junctions = findWireJunctions(wires);
    expect(junctions).toEqual([{ x: 64, y: 32 }]);
  });

  it('moves a component while stretching connected wire endpoints orthogonally', () => {
    const doc: CircuitDocument = {
      version: 1,
      title: 'Drag',
      components: [
        { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 32, rotation: 0, params: { resistance: 1000 } }
      ],
      // R1 left pin is at (32, 32), right pin is at (96, 32)
      wires: [
        { id: 'w1', points: [{ x: 0, y: 32 }, { x: 32, y: 32 }] },
        { id: 'w2', points: [{ x: 96, y: 32 }, { x: 160, y: 32 }] }
      ],
      netLabels: [],
      probes: [],
      sliders: [],
      params: {},
      directives: [],
      subcircuits: []
    };

    const moved = moveComponentPreservingWires(doc, 'r1', 80, 64);
    const r1 = moved.components[0];
    expect(r1.x).toBe(80);
    expect(r1.y).toBe(64);
    // New left pin is (48, 64), new right pin is (112, 64)
    const w1End = moved.wires[0].points[moved.wires[0].points.length - 1];
    const w2Start = moved.wires[1].points[0];
    expect(w1End).toEqual({ x: 48, y: 64 });
    expect(w2Start).toEqual({ x: 112, y: 64 });
    // Verify all segments in moved wires remain strictly orthogonal
    for (const w of moved.wires) {
      for (let i = 0; i + 1 < w.points.length; i++) {
        const a = w.points[i];
        const b = w.points[i + 1];
        expect(a.x === b.x || a.y === b.y).toBe(true);
      }
    }
  });

  it('moves multi-selected components together and preserves Preset 1 V1->GND1 abutment & VIN label', () => {
    const preset1 = PRESET_LIBRARY[0].doc;
    const opBefore = runOpAnalysis(compileTopology(preset1), preset1);
    const vLedBefore = opBefore.nodeVoltagesByName.get('VLED')!;

    // Drag V1 by (+32, -48) away from GND1 (directly touching V1:-) and VIN label (on V1:+)
    const afterDragV1 = moveSelectionPreservingWires(preset1, new Set(['v1']), 32, -48);
    const cAfter = compileTopology(afterDragV1);
    expect(cAfter.ercDiagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    const opAfter = runOpAnalysis(cAfter, afterDragV1);
    expect(Math.abs(opAfter.nodeVoltagesByName.get('VLED')! - vLedBefore)).toBeLessThan(1e-6);

    // Multi-select V1 and SW1 together and shift right by 48px
    const multi = moveSelectionPreservingWires(preset1, new Set(['v1', 'sw1']), 48, 0);
    const cMulti = compileTopology(multi);
    expect(cMulti.ercDiagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    expect(multi.components.find((c) => c.id === 'v1')!.x).toBe(preset1.components.find((c) => c.id === 'v1')!.x + 48);
    expect(multi.components.find((c) => c.id === 'sw1')!.x).toBe(preset1.components.find((c) => c.id === 'sw1')!.x + 48);
  });

  it('supports KiCad-style double-click wire pinch & vertex drag while keeping endpoints anchored', () => {
    const preset1 = PRESET_LIBRARY[0].doc;
    const wire = preset1.wires[0];
    const startPt = wire.points[0];
    const endPt = wire.points[wire.points.length - 1];
    const midPt = { x: (startPt.x + endPt.x) / 2, y: startPt.y };

    const { doc: pinched, vertexIndex } = pinchWireAtPoint(preset1, wire.id, 0, midPt);
    expect(vertexIndex).toBe(1);
    const origWire = pinched.wires.find((w) => w.id === wire.id)!;
    const { doc: dragged } = dragWirePinchFromSnapshot(pinched, origWire, 1, { x: midPt.x, y: midPt.y - 48 });
    const dw = dragged.wires.find((w) => w.id === wire.id)!;
    expect(dw.points[0]).toEqual(startPt);
    expect(dw.points[dw.points.length - 1]).toEqual(endPt);
    expect(dw.points.some((p) => p.y === midPt.y - 48)).toBe(true);
    for (let i = 0; i + 1 < dw.points.length; i++) {
      const a = dw.points[i];
      const b = dw.points[i + 1];
      expect(a.x === b.x || a.y === b.y).toBe(true);
    }
  });
});
