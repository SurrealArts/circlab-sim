import { COMPONENT_CATALOG } from './catalog';
import type { CircuitDocument, ComponentInstance, PinDef, Point } from './types';

/**
 * Returns pin definitions for a component, dynamically selecting physical DIP pins
 * (with VCC/GND) when `params.dipMode === 1` and the catalog entry defines `dipPins`.
 */
export function getComponentPins(comp: ComponentInstance, doc?: CircuitDocument): PinDef[] {
  if (comp.type === 'subckt' && comp.subcircuitId && doc) {
    const def = doc.subcircuits.find((s) => s.id === comp.subcircuitId);
    if (def) {
      return def.ports.map((p) => ({
        id: p.name,
        name: p.name,
        dx: p.dx,
        dy: p.dy,
        direction: 'passive'
      }));
    }
  }
  const entry = COMPONENT_CATALOG[comp.type];
  if (Number(comp.params.dipMode) === 1 && entry.dipPins) {
    return entry.dipPins;
  }
  return entry.pins;
}

/** Transforms a local pin offset into snapped world coordinates. */
export function getPinWorldPos(comp: ComponentInstance, pin: PinDef): Point {
  let dx = comp.mirrorX ? -pin.dx : pin.dx;
  let dy = comp.mirrorY ? -pin.dy : pin.dy;
  const rad = (comp.rotation * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  return { x: comp.x + rx, y: comp.y + ry };
}

/**
 * Recursively flattens `subckt` instances into a flat `CircuitDocument` with
 * scoped refDes (`X1:R1`) and scoped internal net labels (`X1$mid`), stitching
 * external port connections cleanly into the parent netlist.
 */
export function flattenSubcircuits(doc: CircuitDocument, depth = 0): CircuitDocument {
  if (depth > 8 || !doc.components.some((c) => c.type === 'subckt')) {
    return doc;
  }

  const outComps: ComponentInstance[] = [];
  const outWires = [...doc.wires];
  const outLabels = [...doc.netLabels];

  for (const comp of doc.components) {
    if (comp.type !== 'subckt' || !comp.subcircuitId) {
      outComps.push(comp);
      continue;
    }

    const def = doc.subcircuits.find((s) => s.id === comp.subcircuitId);
    if (!def) continue;

    // Give each subcircuit instance a deterministic non-overlapping coordinate frame
    // far from parent geometry, and stitch port labels to the parent pin coordinates.
    const instIndex = outComps.length + 1;
    const offsetX = 100000 * (depth + 1) + instIndex * 4000;
    const offsetY = 100000 * (depth + 1);
    const portNames = new Set(def.ports.map((p) => p.name));

    for (const port of def.ports) {
      const parentPinPos = getPinWorldPos(comp, {
        id: port.name,
        name: port.name,
        dx: port.dx,
        dy: port.dy,
        direction: 'passive'
      });
      const scopedPortNet = `${comp.refDes}$${port.name}`;
      // Attach parent-side scoped label right at the subcircuit's pin coordinate
      outLabels.push({
        id: `${comp.id}_p_${port.name}`,
        name: scopedPortNet,
        x: parentPinPos.x,
        y: parentPinPos.y
      });
      // And match any inner label of the same port name
      void portNames;
    }

    for (const inner of def.components) {
      outComps.push({
        ...inner,
        id: `${comp.id}:${inner.id}`,
        refDes: `${comp.refDes}:${inner.refDes}`,
        x: inner.x + offsetX,
        y: inner.y + offsetY
      });
    }

    for (const iw of def.wires) {
      outWires.push({
        id: `${comp.id}:${iw.id}`,
        points: iw.points.map((pt) => ({ x: pt.x + offsetX, y: pt.y + offsetY }))
      });
    }

    for (const il of def.netLabels) {
      const isGlobal = il.isGlobalPower || il.name.toUpperCase() === 'GND';
      outLabels.push({
        id: `${comp.id}:${il.id}`,
        name: isGlobal ? il.name : `${comp.refDes}$${il.name}`,
        x: il.x + offsetX,
        y: il.y + offsetY,
        isGlobalPower: il.isGlobalPower
      });
    }
  }

  const nextDoc: CircuitDocument = {
    ...doc,
    components: outComps,
    wires: outWires,
    netLabels: outLabels
  };

  return flattenSubcircuits(nextDoc, depth + 1);
}
