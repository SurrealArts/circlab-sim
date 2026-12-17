import { describe, expect, it } from 'vitest';
import { compileTopology, computeWireCurrents } from '../compiler/topology';
import type { CircuitDocument } from '../model/types';

function emptyDoc(title = 'Test'): CircuitDocument {
  return {
    version: 1,
    title,
    components: [],
    wires: [],
    netLabels: [],
    probes: [],
    sliders: [],
    params: {},
    directives: [],
    subcircuits: []
  };
}

describe('Topology Compiler', () => {
  it('collapses wire chains and matching net labels into one node ID (0 MNA rows for wires)', () => {
    const doc = emptyDoc();
    doc.components.push(
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 64, rotation: 0, params: { voltage: 5 } },
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 112, rotation: 0, params: {} },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 160, y: 32, rotation: 0, params: { resistance: 1000 } }
    );
    // V1 '+' is at (0, 32), V1 '-' is at (0, 96). GND1 pin is at (0, 96).
    // R1 'a' is at (128, 32), R1 'b' is at (192, 32).
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 32 }, { x: 64, y: 32 }] },
      { id: 'w2', points: [{ x: 64, y: 32 }, { x: 128, y: 32 }] }
    );
    doc.netLabels.push(
      { id: 'n1', name: 'GND', x: 192, y: 32, isGlobalPower: true }
    );

    const compiled = compileTopology(doc);
    expect(compiled.hasGround).toBe(true);
    expect(compiled.nodeCount).toBe(1); // Only the V1+..R1.a node; GND is node 0
    expect(compiled.pinNodeMap.get('v1:+')).toBe(compiled.pinNodeMap.get('r1:a'));
    expect(compiled.pinNodeMap.get('r1:b')).toBe(0);
    expect(compiled.ercDiagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
  });

  it('partitions disconnected circuits into independent MNA islands', () => {
    const doc = emptyDoc();
    doc.components.push(
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 112, rotation: 0, params: {} },
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 64, rotation: 0, params: { voltage: 5 } },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 64, y: 64, rotation: 90, params: { resistance: 1000 } },
      // Island 2
      { id: 'g2', refDes: 'GND2', type: 'ground', x: 300, y: 112, rotation: 0, params: {} },
      { id: 'v2', refDes: 'V2', type: 'dcVoltage', x: 300, y: 64, rotation: 0, params: { voltage: 9 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 364, y: 64, rotation: 90, params: { resistance: 2000 } }
    );
    // Connect V1-R1 and V2-R2 separately
    doc.wires.push(
      { id: 'w1', points: [{ x: 0, y: 32 }, { x: 64, y: 32 }] },
      { id: 'w2', points: [{ x: 0, y: 96 }, { x: 64, y: 96 }] },
      { id: 'w3', points: [{ x: 300, y: 32 }, { x: 364, y: 32 }] },
      { id: 'w4', points: [{ x: 300, y: 96 }, { x: 364, y: 96 }] }
    );

    const compiled = compileTopology(doc);
    expect(compiled.islands.length).toBe(2);
  });

  it('flags missing GND, shorted voltage sources, floating nodes (Review Focus #3), and unconnected inputs', () => {
    const doc = emptyDoc();
    doc.components.push(
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 64, rotation: 0, params: { voltage: 5 } },
      { id: 'v2', refDes: 'V2', type: 'dcVoltage', x: 64, y: 64, rotation: 0, params: { voltage: 3 } },
      { id: 'u1', refDes: 'U1', type: 'gateNot', x: 200, y: 64, rotation: 0, params: {} },
      { id: 'rFloat', refDes: 'R1', type: 'resistor', x: 400, y: 64, rotation: 0, params: { resistance: 1000 } },
      { id: 'cFloat', refDes: 'C1', type: 'capacitor', x: 464, y: 64, rotation: 0, params: { capacitance: 1e-6 } }
    );
    // Short V1 across V2
    doc.wires.push(
      { id: 'ws1', points: [{ x: 0, y: 32 }, { x: 64, y: 32 }] },
      { id: 'ws2', points: [{ x: 0, y: 96 }, { x: 64, y: 96 }] }
    );

    const compiled = compileTopology(doc);
    const codes = compiled.ercDiagnostics.map((d) => d.code);
    expect(codes).toContain('NO_GROUND');
    expect(codes).toContain('SHORTED_SOURCE');
    expect(codes).toContain('UNCONNECTED_INPUT');
    expect(codes).toContain('FLOATING_NODE');
    expect(compiled.bleedNodeIds.length).toBeGreaterThan(0);
  });

  it('recovers exact KCL wire segment currents along a branched T-junction', () => {
    const doc = emptyDoc();
    doc.components.push(
      { id: 'v1', refDes: 'V1', type: 'dcVoltage', x: 0, y: 64, rotation: 0, params: { voltage: 10 } },
      { id: 'g1', refDes: 'GND1', type: 'ground', x: 0, y: 112, rotation: 0, params: {} },
      { id: 'r1', refDes: 'R1', type: 'resistor', x: 96, y: 64, rotation: 90, params: { resistance: 1000 } },
      { id: 'r2', refDes: 'R2', type: 'resistor', x: 160, y: 64, rotation: 90, params: { resistance: 1000 } }
    );
    doc.wires.push(
      { id: 'wA', points: [{ x: 0, y: 32 }, { x: 96, y: 32 }] },
      { id: 'wB', points: [{ x: 96, y: 32 }, { x: 160, y: 32 }] },
      { id: 'wG1', points: [{ x: 0, y: 96 }, { x: 96, y: 96 }] },
      { id: 'wG2', points: [{ x: 96, y: 96 }, { x: 160, y: 96 }] }
    );

    const compiled = compileTopology(doc);
    const pinCurrents = new Map<string, number>([
      ['v1:+', -0.02], // 20mA leaving V1+ into wire wA
      ['v1:-', 0.02],
      ['r1:a', 0.01],  // 10mA entering R1.a
      ['r1:b', -0.01],
      ['r2:a', 0.01],  // 10mA entering R2.a
      ['r2:b', -0.01]
    ]);
    const out = new Float64Array(compiled.wireSegments.length);
    computeWireCurrents(compiled, pinCurrents, out);
    // wA carries 20mA (0 -> 96), wB carries 10mA (96 -> 160)
    expect(Math.abs(out[0])).toBeCloseTo(0.02, 6);
    expect(Math.abs(out[1])).toBeCloseTo(0.01, 6);
  });
});
