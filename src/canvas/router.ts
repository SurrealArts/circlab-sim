import { getComponentPins, getPinWorldPos } from '../engine/model/subcircuit';
import type { CircuitDocument, Point, WireSegment } from '../engine/model/types';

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
    // Check if endpoint rests strictly inside another segment (T-junction)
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
 * Moves a component to `(newX, newY)` while stretching any wires attached to its
 * pins orthogonally (KiCad `G` wire-preserving drag).
 */
export function moveComponentPreservingWires(
  doc: CircuitDocument,
  compId: string,
  newX: number,
  newY: number
): CircuitDocument {
  const sx = snapToGrid(newX);
  const sy = snapToGrid(newY);
  const oldComp = doc.components.find((c) => c.id === compId);
  if (!oldComp) return doc;
  const dx = sx - oldComp.x;
  const dy = sy - oldComp.y;
  if (dx === 0 && dy === 0) return doc;

  const oldPins = getComponentPins(oldComp, doc).map((p) => getPinWorldPos(oldComp, p));
  const pinSet = new Set(oldPins.map((p) => `${p.x},${p.y}`));

  const components = doc.components.map((c) => (c.id === compId ? { ...c, x: sx, y: sy } : c));

  const wires = doc.wires.map((w) => {
    if (w.points.length < 2) return w;
    const pts = w.points.map((p) => ({ ...p }));
    const firstKey = `${pts[0].x},${pts[0].y}`;
    const lastIdx = pts.length - 1;
    const lastKey = `${pts[lastIdx].x},${pts[lastIdx].y}`;

    if (pinSet.has(firstKey)) {
      const movedPt = { x: pts[0].x + dx, y: pts[0].y + dy };
      const anchor = pts[1];
      const routed = buildManhattanPoints(movedPt, anchor, false);
      pts.splice(0, 2, ...routed);
    } else if (pinSet.has(lastKey)) {
      const curLast = pts.length - 1;
      const movedPt = { x: pts[curLast].x + dx, y: pts[curLast].y + dy };
      const anchor = pts[curLast - 1];
      const routed = buildManhattanPoints(anchor, movedPt, false);
      pts.splice(curLast - 1, 2, ...routed);
    }
    return { ...w, points: dedupeCollinear(pts) };
  });

  return { ...doc, components, wires };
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
