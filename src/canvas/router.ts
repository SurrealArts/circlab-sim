import { COMPONENT_CATALOG } from '../engine/model/catalog';
import { getComponentPins, getPinWorldPos } from '../engine/model/subcircuit';
import type { CircuitDocument, ComponentInstance, ComponentType, Point, WireSegment } from '../engine/model/types';

export const GRID_SIZE = 16;

export function snapToGrid(val: number, grid = GRID_SIZE): number {
  return Math.round(val / grid) * grid;
}

export function snapPoint(p: Point, grid = GRID_SIZE): Point {
  return { x: snapToGrid(p.x, grid), y: snapToGrid(p.y, grid) };
}

/** Builds clean orthogonal Manhattan L-elbow points from `a` to `b`. */
export function buildManhattanPoints(a: Point, b: Point, flip = false): Point[] {
  const ax = snapToGrid(a.x);
  const ay = snapToGrid(a.y);
  const bx = snapToGrid(b.x);
  const by = snapToGrid(b.y);
  if (ax === bx || ay === by) {
    return [{ x: ax, y: ay }, { x: bx, y: by }];
  }
  const elbow = flip ? { x: ax, y: by } : { x: bx, y: ay };
  return [{ x: ax, y: ay }, elbow, { x: bx, y: by }];
}

function pointOnSeg(px: number, py: number, a: Point, b: Point): boolean {
  if (a.x === b.x && px === a.x) {
    return py >= Math.min(a.y, b.y) && py <= Math.max(a.y, b.y);
  }
  if (a.y === b.y && py === a.y) {
    return px >= Math.min(a.x, b.x) && px <= Math.max(a.x, b.x);
  }
  return false;
}

/** Detects T-junctions where a wire endpoint touches the strict interior of another segment. */
export function findWireJunctions(wires: WireSegment[]): Point[] {
  const segs: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
  const endpointCount = new Map<string, number>();

  for (const w of wires) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i];
      const b = w.points[i + 1];
      if (a.x === b.x && a.y === b.y) continue;
      segs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
      const ka = `${a.x},${a.y}`;
      const kb = `${b.x},${b.y}`;
      endpointCount.set(ka, (endpointCount.get(ka) ?? 0) + 1);
      endpointCount.set(kb, (endpointCount.get(kb) ?? 0) + 1);
    }
  }

  const seen = new Set<string>();
  const junctions: Point[] = [];

  for (const [key, cnt] of endpointCount) {
    const [xs, ys] = key.split(',');
    const px = Number(xs);
    const py = Number(ys);
    if (cnt >= 3) {
      if (!seen.has(key)) {
        seen.add(key);
        junctions.push({ x: px, y: py });
      }
      continue;
    }
    for (const s of segs) {
      if ((px === s.ax && py === s.ay) || (px === s.bx && py === s.by)) continue;
      const onH = s.ay === s.by && py === s.ay && px > Math.min(s.ax, s.bx) && px < Math.max(s.ax, s.bx);
      const onV = s.ax === s.bx && px === s.ax && py > Math.min(s.ay, s.by) && py < Math.max(s.ay, s.by);
      if (onH || onV) {
        if (!seen.has(key)) {
          seen.add(key);
          junctions.push({ x: px, y: py });
        }
        break;
      }
    }
  }

  return junctions;
}

/**
 * Moves a multi-component (and optional wire) selection by snapped `(rawDx, rawDy)`:
 * - Translates all selected components and any NetLabels anchored on their pins.
 * - Unless `detach: true` (Move mode), rubber-bands attached wires orthogonally while
 *   keeping user-pinched intermediate waypoints relative to the stationary side, and
 *   automatically spawns bridge wires if two directly-abutting pins are pulled apart
 *   (e.g. pulling V1 off GND1!).
 */
export function moveSelectionPreservingWires(
  doc: CircuitDocument,
  compIds: Set<string>,
  rawDx: number,
  rawDy: number,
  options?: { detach?: boolean; extraWireIds?: Set<string> }
): CircuitDocument {
  const dx = snapToGrid(rawDx);
  const dy = snapToGrid(rawDy);
  if (dx === 0 && dy === 0) return doc;
  if (compIds.size === 0 && (!options?.extraWireIds || options.extraWireIds.size === 0)) return doc;

  const detach = options?.detach ?? false;
  const extraWires = options?.extraWireIds ?? new Set<string>();

  const movedPinPts: Point[] = [];
  const movedPinKeys = new Set<string>();
  const stationaryPinKeys = new Set<string>();

  for (const comp of doc.components) {
    const pins = getComponentPins(comp, doc);
    for (const p of pins) {
      const wp = getPinWorldPos(comp, p);
      const key = `${wp.x},${wp.y}`;
      if (compIds.has(comp.id)) {
        if (!movedPinKeys.has(key)) {
          movedPinKeys.add(key);
          movedPinPts.push(wp);
        }
      } else {
        stationaryPinKeys.add(key);
      }
    }
  }

  const components = doc.components.map((c) =>
    compIds.has(c.id) ? { ...c, x: c.x + dx, y: c.y + dy } : c
  );

  // Move any netLabel resting directly on a moved component pin
  const netLabels = doc.netLabels.map((nl) =>
    movedPinKeys.has(`${nl.x},${nl.y}`) ? { ...nl, x: nl.x + dx, y: nl.y + dy } : nl
  );

  const wireEndpointKeys = new Set<string>();
  for (const w of doc.wires) {
    if (w.points.length < 2) continue;
    wireEndpointKeys.add(`${w.points[0].x},${w.points[0].y}`);
    const last = w.points[w.points.length - 1];
    wireEndpointKeys.add(`${last.x},${last.y}`);
  }

  const wires: WireSegment[] = doc.wires.map((w) => {
    if (w.points.length < 2) return w;
    if (extraWires.has(w.id)) {
      return { ...w, points: w.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
    }
    if (detach) return w;

    const pts = w.points.map((p) => ({ ...p }));
    const firstKey = `${pts[0].x},${pts[0].y}`;
    const lastIdx = pts.length - 1;
    const lastKey = `${pts[lastIdx].x},${pts[lastIdx].y}`;
    const firstMoved = movedPinKeys.has(firstKey);
    const lastMoved = movedPinKeys.has(lastKey);

    if (firstMoved && lastMoved) {
      return { ...w, points: pts.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
    }

    if (firstMoved) {
      const movedPt = { x: pts[0].x + dx, y: pts[0].y + dy };
      const anchor = pts[1];
      const routed = buildManhattanPoints(movedPt, anchor, false);
      pts.splice(0, 2, ...routed);
    } else if (lastMoved) {
      const curLast = pts.length - 1;
      const movedPt = { x: pts[curLast].x + dx, y: pts[curLast].y + dy };
      const anchor = pts[curLast - 1];
      const routed = buildManhattanPoints(anchor, movedPt, false);
      pts.splice(curLast - 1, 2, ...routed);
    }

    return { ...w, points: dedupeCollinear(pts) };
  });

  // Preserve direct pin-to-pin abutment AND T-junctions when pulling apart
  if (!detach) {
    let bridgeIdx = 0;
    const stamp = Date.now().toString(36);
    for (const pt of movedPinPts) {
      const k = `${pt.x},${pt.y}`;
      const touchedStationaryPin = stationaryPinKeys.has(k);
      const touchedStationaryWire = doc.wires.some(
        (w) =>
          !extraWires.has(w.id) &&
          !movedPinKeys.has(`${w.points[0]?.x},${w.points[0]?.y}`) &&
          !movedPinKeys.has(`${w.points[w.points.length - 1]?.x},${w.points[w.points.length - 1]?.y}`) &&
          w.points.some((p, i) => i + 1 < w.points.length && pointOnSeg(pt.x, pt.y, p, w.points[i + 1]))
      );
      if (touchedStationaryPin || touchedStationaryWire) {
        wires.push({
          id: `w_br_${stamp}_${bridgeIdx++}`,
          points: buildManhattanPoints(pt, { x: pt.x + dx, y: pt.y + dy }, false)
        });
      }
    }
  }

  return { ...doc, components, wires, netLabels };
}

/** Single-component convenience wrapper used by existing callers/tests. */
export function moveComponentPreservingWires(
  doc: CircuitDocument,
  compId: string,
  newX: number,
  newY: number
): CircuitDocument {
  const oldComp = doc.components.find((c) => c.id === compId);
  if (!oldComp) return doc;
  const sx = snapToGrid(newX);
  const sy = snapToGrid(newY);
  return moveSelectionPreservingWires(doc, new Set([compId]), sx - oldComp.x, sy - oldComp.y);
}

/**
 * KiCad / Fusion 360 style wire pinch:
 * Double-clicking on segment `segIdx` inserts an interactive pinch vertex at `worldPt`
 * (or removes an existing interior pinch vertex if double-clicked directly on it).
 */
export function pinchWireAtPoint(
  doc: CircuitDocument,
  wireId: string,
  segIdx: number,
  worldPt: Point
): { doc: CircuitDocument; vertexIndex: number | null } {
  const p = snapPoint(worldPt);
  let chosenVertex: number | null = null;

  const wires = doc.wires.map((w) => {
    if (w.id !== wireId || w.points.length < 2) return w;
    // If near an existing intermediate vertex, unpinch (remove) it cleanly
    for (let i = 1; i + 1 < w.points.length; i++) {
      if (Math.hypot(w.points[i].x - p.x, w.points[i].y - p.y) <= 10) {
        const nextPts = w.points.slice();
        nextPts.splice(i, 1);
        return { ...w, points: nextPts.length >= 2 ? buildManhattanPoints(nextPts[0], nextPts[nextPts.length - 1], false) : nextPts };
      }
    }
    const pts = w.points.map((q) => ({ ...q }));
    const insertAt = Math.max(1, Math.min(pts.length - 1, segIdx + 1));
    pts.splice(insertAt, 0, p);
    chosenVertex = insertAt;
    return { ...w, points: pts };
  });

  return { doc: { ...doc, wires }, vertexIndex: chosenVertex };
}

/**
 * Drags an interior pinched wire vertex `origPinchIdx` on `origWire` to `worldPt`,
 * routing clean orthogonal legs from `origWire.points[0] -> P -> origWire.points[last]`
 * (keeping anchored endpoints and non-adjacent user vertices intact).
 */
export function dragWirePinchFromSnapshot(
  doc: CircuitDocument,
  origWire: WireSegment,
  origPinchIdx: number,
  worldPt: Point
): { doc: CircuitDocument; activePinchIdx: number } {
  const p = snapPoint(worldPt);
  const pts = origWire.points;
  if (origPinchIdx <= 0 || origPinchIdx >= pts.length - 1) {
    return { doc, activePinchIdx: origPinchIdx };
  }

  const prevAnchor = pts[0];
  const nextAnchor = pts[pts.length - 1];
  // Build clean 2-elbow path passing through the user's pinched point `p`
  const leftLeg = buildManhattanPoints(prevAnchor, p, false);
  const rightLeg = buildManhattanPoints(p, nextAnchor, true);
  const combined = [...leftLeg.slice(0, -1), p, ...rightLeg.slice(1)];
  // Track exact index of pinched point `p`
  const activeIdx = leftLeg.length - 1;

  const wires = doc.wires.map((w) => (w.id === origWire.id ? { ...w, points: combined } : w));
  return { doc: { ...doc, wires }, activePinchIdx: activeIdx };
}

/** Slides a wire segment orthogonally (horizontal slides vertically, vertical slides horizontally). */
export function dragWireSegmentFromSnapshot(
  doc: CircuitDocument,
  origWire: WireSegment,
  segIdx: number,
  worldPt: Point
): CircuitDocument {
  const pts = origWire.points.map((q) => ({ ...q }));
  if (segIdx < 0 || segIdx + 1 >= pts.length) return doc;
  const p = snapPoint(worldPt);
  const a = pts[segIdx];
  const b = pts[segIdx + 1];
  const isHoriz = a.y === b.y;
  const isVert = a.x === b.x;

  let nextPts = pts;
  if (isHoriz) {
    if (segIdx === 0 && pts.length === 2) {
      nextPts = [a, { x: a.x, y: p.y }, { x: b.x, y: p.y }, b];
    } else {
      if (segIdx > 0) pts[segIdx] = { x: a.x, y: p.y };
      if (segIdx + 1 < pts.length - 1) pts[segIdx + 1] = { x: b.x, y: p.y };
      if (segIdx === 0) nextPts = [a, { x: a.x, y: p.y }, ...pts.slice(1)];
      else if (segIdx + 1 === pts.length - 1) nextPts = [...pts.slice(0, -1), { x: b.x, y: p.y }, b];
    }
  } else if (isVert) {
    if (segIdx === 0 && pts.length === 2) {
      nextPts = [a, { x: p.x, y: a.y }, { x: p.x, y: b.y }, b];
    } else {
      if (segIdx > 0) pts[segIdx] = { x: p.x, y: a.y };
      if (segIdx + 1 < pts.length - 1) pts[segIdx + 1] = { x: p.x, y: b.y };
      if (segIdx === 0) nextPts = [a, { x: p.x, y: a.y }, ...pts.slice(1)];
      else if (segIdx + 1 === pts.length - 1) nextPts = [...pts.slice(0, -1), { x: p.x, y: b.y }, b];
    }
  }

  const wires = doc.wires.map((w) => (w.id === origWire.id ? { ...w, points: dedupeCollinear(nextPts) } : w));
  return { ...doc, wires };
}

function dedupeCollinear(pts: Point[]): Point[] {
  if (pts.length <= 2) return pts;
  const out: Point[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    const cur = pts[i];
    if (prev.x === cur.x && prev.y === cur.y) continue;
    if (out.length >= 2) {
      const pp = out[out.length - 2];
      if ((pp.x === prev.x && prev.x === cur.x) || (pp.y === prev.y && prev.y === cur.y)) {
        out[out.length - 1] = cur;
        continue;
      }
    }
    out.push(cur);
  }
  return out;
}

/** Allocates the lowest unused RefDes (e.g. R1, R2, ...) for `type`, filling gaps after deletions. */
export function nextUniqueRefDes(doc: CircuitDocument, type: ComponentType): string {
  const prefix = COMPONENT_CATALOG[type].refPrefix;
  const used = new Set(doc.components.map((c) => c.refDes.toUpperCase()));
  let n = 1;
  while (used.has(`${prefix}${n}`.toUpperCase())) n++;
  return `${prefix}${n}`;
}

export interface WireSpliceMatch {
  wireId: string;
  segIdx: number;
  pinA: Point;
  pinB: Point;
}

/** Checks whether a 2-pin component placed at `comp` lies collinearly on an orthogonal wire segment. */
export function canSpliceComponentIntoWires(
  doc: CircuitDocument,
  comp: ComponentInstance
): WireSpliceMatch | null {
  const pins = getComponentPins(comp, doc);
  if (pins.length !== 2) return null;
  const pinA = getPinWorldPos(comp, pins[0]);
  const pinB = getPinWorldPos(comp, pins[1]);
  const isOrtho = (pinA.x === pinB.x && pinA.y !== pinB.y) || (pinA.y === pinB.y && pinA.x !== pinB.x);
  if (!isOrtho) return null;

  for (const w of doc.wires) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i];
      const b = w.points[i + 1];
      if (a.x === b.x && a.y === b.y) continue;
      if (pointOnSeg(pinA.x, pinA.y, a, b) && pointOnSeg(pinB.x, pinB.y, a, b)) {
        return { wireId: w.id, segIdx: i, pinA, pinB };
      }
    }
  }
  return null;
}

function isValidWirePoints(pts: Point[]): boolean {
  return pts.length >= 2 && (pts.length > 2 || pts[0].x !== pts[1].x || pts[0].y !== pts[1].y);
}

/** Adds `comp` to `doc` and splits any underlying straight wire segment between its 2 pins. */
export function insertComponentIntoWires(
  doc: CircuitDocument,
  comp: ComponentInstance
): CircuitDocument {
  const match = canSpliceComponentIntoWires(doc, comp);
  const nextComps = doc.components.some((c) => c.id === comp.id) ? doc.components : [...doc.components, comp];
  if (!match) return { ...doc, components: nextComps };

  const stamp = Date.now().toString(36);
  const nextWires: WireSegment[] = [];
  for (const w of doc.wires) {
    if (w.id !== match.wireId) {
      nextWires.push(w);
      continue;
    }
    const a = w.points[match.segIdx];
    const distA = Math.abs(match.pinA.x - a.x) + Math.abs(match.pinA.y - a.y);
    const distB = Math.abs(match.pinB.x - a.x) + Math.abs(match.pinB.y - a.y);
    const [near, far] = distA <= distB ? [match.pinA, match.pinB] : [match.pinB, match.pinA];

    const leftPts = dedupeCollinear([...w.points.slice(0, match.segIdx + 1), near]);
    const rightPts = dedupeCollinear([far, ...w.points.slice(match.segIdx + 1)]);
    const leftOk = isValidWirePoints(leftPts);
    const rightOk = isValidWirePoints(rightPts);

    if (leftOk) nextWires.push({ id: w.id, points: leftPts });
    if (rightOk) {
      nextWires.push({
        id: leftOk ? `${w.id}_sp_${stamp}` : w.id,
        points: rightPts
      });
    }
  }

  return { ...doc, components: nextComps, wires: nextWires };
}
