import { describe, expect, it } from 'vitest';
import { formatSiValue, parseSiValue } from '../utils/si';
import { getComponentPins, flattenSubcircuits } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance } from '../model/types';

describe('SI & RKM value parser', () => {
  it('parses standard SI suffixes unambiguously (m vs M vs Meg)', () => {
    expect(parseSiValue('10m')).toBeCloseTo(0.01, 12);
    expect(parseSiValue('2.2M')).toBeCloseTo(2.2e6, 6);
    expect(parseSiValue('2.2Meg')).toBeCloseTo(2.2e6, 6);
    expect(parseSiValue('2.2MEG')).toBeCloseTo(2.2e6, 6);
    expect(parseSiValue('100n')).toBeCloseTo(1e-7, 15);
    expect(parseSiValue('22p')).toBeCloseTo(22e-12, 18);
    expect(parseSiValue('4.7u')).toBeCloseTo(4.7e-6, 12);
    expect(parseSiValue('4.7µ')).toBeCloseTo(4.7e-6, 12);
    expect(parseSiValue('1G')).toBeCloseTo(1e9, 3);
    expect(parseSiValue('100f')).toBeCloseTo(1e-13, 19);
    expect(parseSiValue('10k')).toBeCloseTo(10000, 9);
    expect(parseSiValue('10kΩ')).toBeCloseTo(10000, 9);
  });

  it('parses European RKM notation', () => {
    expect(parseSiValue('4k7')).toBeCloseTo(4700, 9);
    expect(parseSiValue('2R2')).toBeCloseTo(2.2, 9);
    expect(parseSiValue('1M5')).toBeCloseTo(1.5e6, 6);
    expect(parseSiValue('3n3')).toBeCloseTo(3.3e-9, 15);
  });

  it('evaluates parametric expressions safely', () => {
    expect(parseSiValue('{R_load * 2}', { R_load: 1000 })).toBeCloseTo(2000, 9);
    expect(parseSiValue('{1 / (2 * pi * 1k * 100n)}', {})).toBeCloseTo(1591.5494309, 4);
  });

  it('returns null instead of NaN on invalid inputs', () => {
    expect(parseSiValue('abc')).toBeNull();
    expect(parseSiValue('')).toBeNull();
    expect(parseSiValue('{missing}')).toBeNull();
    expect(parseSiValue(Number.NaN)).toBeNull();
  });

  it('formats SI values cleanly', () => {
    expect(formatSiValue(4700, 'Ω')).toBe('4.7 kΩ');
    expect(formatSiValue(1e-7, 'F')).toBe('100 nF');
    expect(formatSiValue(0, 'V')).toBe('0 V');
  });
});

describe('Component pinouts & subcircuit flattening', () => {
  it('switches 7447 between functional pins and physical 16-pin DIP pins', () => {
    const funcChip: ComponentInstance = {
      id: 'u1',
      refDes: 'U1',
      type: 'ic7447',
      x: 160,
      y: 160,
      rotation: 0,
      params: { dipMode: 0 }
    };
    const dipChip: ComponentInstance = { ...funcChip, params: { dipMode: 1 } };

    const funcPins = getComponentPins(funcChip);
    const dipPins = getComponentPins(dipChip);

    expect(funcPins.some((p) => p.name === 'VCC')).toBe(false);
    expect(dipPins.some((p) => p.name === 'VCC' && p.pinNumber === 16)).toBe(true);
    expect(dipPins.some((p) => p.name === 'GND' && p.pinNumber === 8)).toBe(true);
    expect(dipPins.length).toBe(16);
  });

  it('flattens hierarchical subcircuit instances with scoped net names', () => {
    const doc: CircuitDocument = {
      version: 1,
      title: 'Subckt Test',
      components: [
        {
          id: 'x1',
          refDes: 'X1',
          type: 'subckt',
          x: 160,
          y: 160,
          rotation: 0,
          subcircuitId: 'div',
          params: {}
        }
      ],
      wires: [],
      netLabels: [
        { id: 'nl1', name: 'IN', x: 160 - 48, y: 160 - 16 },
        { id: 'nl2', name: 'OUT', x: 160 + 48, y: 160 },
        { id: 'nl3', name: 'GND', x: 160 - 48, y: 160 + 16, isGlobalPower: true }
      ],
      probes: [],
      sliders: [],
      params: {},
      directives: [],
      subcircuits: [
        {
          id: 'div',
          name: 'Divider',
          ports: [
            { name: 'IN', dx: -48, dy: -16 },
            { name: 'OUT', dx: 48, dy: 0 },
            { name: 'GND', dx: -48, dy: 16 }
          ],
          components: [
            { id: 'sr1', refDes: 'R1', type: 'resistor', x: 0, y: 0, rotation: 0, params: { resistance: 1000 } },
            { id: 'sr2', refDes: 'R2', type: 'resistor', x: 80, y: 0, rotation: 0, params: { resistance: 1000 } }
          ],
          wires: [
            { id: 'sw1', points: [{ x: 32, y: 0 }, { x: 48, y: 0 }] }
          ],
          netLabels: [
            { id: 'sn1', name: 'IN', x: -32, y: 0 },
            { id: 'sn2', name: 'OUT', x: 48, y: 0 },
            { id: 'sn3', name: 'GND', x: 112, y: 0 }
          ]
        }
      ]
    };

    const flat = flattenSubcircuits(doc);
    expect(flat.components.length).toBe(2);
    expect(flat.components.every((c) => c.type === 'resistor')).toBe(true);
    expect(flat.components[0].refDes).toBe('X1:R1');
  });
});
