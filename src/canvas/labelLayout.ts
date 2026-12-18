import type { CompiledCircuit } from '../engine/compiler/topology';
import { getComponentPins, getPinWorldPos } from '../engine/model/subcircuit';
import type { CircuitDocument, ComponentInstance, Point } from '../engine/model/types';
import { formatSiValue } from '../engine/utils/si';
import type { SimStore } from '../store/simStore';
import { formatComponentSubtitle, getComponentBounds } from './symbols';

export interface LabelRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface LabelLine {
  text: string;
  role: 'ref' | 'val' | 'op';
}

export interface PlacedCompLabel {
  compId: string;
  x: number;
  /** Baseline Y of the first line */
  y: number;
  align: CanvasTextAlign;
  lines: LabelLine[];
  box: LabelRect;
}

export interface PlacedNetChip {
  id: string;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  probeChannel?: 1 | 2 | 3 | 4;
  isGlobalPower?: boolean;
  needsLeader: boolean;
  box: LabelRect;
}

export interface SchematicLabelLayout {
  compLabels: PlacedCompLabel[];
  netChips: PlacedNetChip[];
}

export function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

export function rectOverlapArea(a: LabelRect, b: LabelRect): number {
  const ox = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
  const oy = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  return ox * oy;
}

export function findProbeCoord(
  target: string,
  doc: CircuitDocument,
  compiled: CompiledCircuit | undefined
): Point | null {
  const nl = doc.netLabels.find((n) => n.name === target);
  if (nl) return { x: nl.x, y: nl.y };
  if (compiled) {
    const targetIdx = compiled.nodeNames.indexOf(target);
    if (targetIdx > 0) {
      const seg = compiled.wireSegments.find((s) => s.nodeId === targetIdx);
      if (seg) return { x: (seg.ax + seg.bx) / 2, y: (seg.ay + seg.by) / 2 };
    }
  }
  const comp = doc.components.find((c) => c.id === target || c.refDes === target);
  if (comp) return { x: comp.x, y: comp.y };
  return null;
}

function getWorldCompBounds(comp: ComponentInstance, doc: CircuitDocument): { hw: number; hh: number } {
  const raw = getComponentBounds(comp, doc);
  const swap = comp.rotation === 90 || comp.rotation === 270;
  return {
    hw: (swap ? raw.h : raw.w) * 0.5,
    hh: (swap ? raw.w : raw.h) * 0.5
  };
}

function defaultMeasureText(text: string): number {
  return text.length * 6.4;
}

/**
 * Computes greedy, collision-free positions for component designators/values/.op blocks
 * and unified NetLabel + Probe chips using KiCad/Falstad-style candidate scoring.
 */
export function computeSchematicLabelLayout(
  doc: CircuitDocument,
  compiled: CompiledCircuit | undefined,
  store: SimStore,
  showOpOverlays: boolean,
  measureText: (text: string, font: string) => number = defaultMeasureText
): SchematicLabelLayout {
  const compBoxes: LabelRect[] = [];
  const wireBoxes: LabelRect[] = [];
  const placedBoxes: LabelRect[] = [];

  for (const c of doc.components) {
    const { hw, hh } = getWorldCompBounds(c, doc);
    compBoxes.push({
      x1: c.x - hw - 2,
      y1: c.y - hh - 2,
      x2: c.x + hw + 2,
      y2: c.y + hh + 2
    });
  }

  for (const w of doc.wires) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i];
      const b = w.points[i + 1];
      if (a.x === b.x && a.y === b.y) continue;
      wireBoxes.push({
        x1: Math.min(a.x, b.x) - 3,
        y1: Math.min(a.y, b.y) - 3,
        x2: Math.max(a.x, b.x) + 3,
        y2: Math.max(a.y, b.y) + 3
      });
    }
  }

  const scoreBox = (box: LabelRect, anchorX: number, anchorY: number, slotRank: number): number => {
    let cost = slotRank * 14;
    for (let i = 0; i < placedBoxes.length; i++) {
      const area = rectOverlapArea(box, placedBoxes[i]);
      if (area > 0) cost += 6000 + area * 80;
    }
    for (let i = 0; i < compBoxes.length; i++) {
      const area = rectOverlapArea(box, compBoxes[i]);
      if (area > 0) cost += 2500 + area * 40;
    }
    for (let i = 0; i < wireBoxes.length; i++) {
      const area = rectOverlapArea(box, wireBoxes[i]);
      if (area > 0) cost += 450 + area * 14;
    }
    const cx = (box.x1 + box.x2) * 0.5;
    const cy = (box.y1 + box.y2) * 0.5;
    cost += Math.hypot(cx - anchorX, cy - anchorY) * 0.35;
    return cost;
  };

  // 1. Place unified NetLabel + Probe chips first (highest diagnostic priority)
  const netChips: PlacedNetChip[] = [];
  const usedProbeIds = new Set<string>();

  interface ChipTask {
    id: string;
    anchorX: number;
    anchorY: number;
    text: string;
    probeChannel?: 1 | 2 | 3 | 4;
    isGlobalPower?: boolean;
  }
  const chipTasks: ChipTask[] = [];

  for (const nl of doc.netLabels) {
    const nid = compiled?.coordNodeMap.get(`${Math.round(nl.x)},${Math.round(nl.y)}`) ?? 0;
    const v = store.nodeVoltages[nid] ?? 0;
    const probe = doc.probes.find((p) => !usedProbeIds.has(p.id) && p.targetA === nl.name);
    if (probe) usedProbeIds.add(probe.id);
    const showV = showOpOverlays || Boolean(probe);
    const text = showV ? `${nl.name} (${formatSiValue(v, 'V', 3)})` : nl.name;
    chipTasks.push({
      id: nl.id,
      anchorX: nl.x,
      anchorY: nl.y,
      text,
      probeChannel: probe?.channel,
      isGlobalPower: nl.isGlobalPower
    });
  }

  for (const pr of doc.probes) {
    if (usedProbeIds.has(pr.id)) continue;
    const coord = findProbeCoord(pr.targetA, doc, compiled);
    if (!coord) continue;
    const existing = chipTasks.find((t) => !t.probeChannel && Math.hypot(t.anchorX - coord.x, t.anchorY - coord.y) <= 2);
    if (existing) {
      existing.probeChannel = pr.channel;
      const nid = compiled?.coordNodeMap.get(`${Math.round(existing.anchorX)},${Math.round(existing.anchorY)}`) ?? 0;
      const v = store.nodeVoltages[nid] ?? 0;
      if (!existing.text.includes('(')) {
        existing.text = `${existing.text} (${formatSiValue(v, 'V', 3)})`;
      }
      continue;
    }
    chipTasks.push({
      id: pr.id,
      anchorX: coord.x,
      anchorY: coord.y,
      text: pr.label || `C${pr.channel}`,
      probeChannel: pr.channel
    });
  }

  for (const task of chipTasks) {
    const tw = measureText(task.text, '700 10.5px monospace');
    const badgeW = task.probeChannel ? 18 : 0;
    const w = Math.ceil(tw + 12 + badgeW);
    const h = 16;

    // 12 compass candidate slots around node dot (inner ring + outer ring)
    const offsets: Array<[number, number]> = [
      [6, -20],
      [-w - 6, -20],
      [6, 5],
      [-w - 6, 5],
      [-w * 0.5, -24],
      [-w * 0.5, 8],
      [14, -8],
      [-w - 14, -8],
      [14, -36],
      [-w - 14, -36],
      [14, 20],
      [-w - 14, 20],
      [28, -22],
      [-w - 28, -22],
      [-w * 0.5, -42],
      [-w * 0.5, 26]
    ];

    let bestCost = Infinity;
    let bestBox: LabelRect = { x1: task.anchorX + 6, y1: task.anchorY - 20, x2: task.anchorX + 6 + w, y2: task.anchorY - 4 };
    offsets.forEach(([ox, oy], idx) => {
      const box: LabelRect = {
        x1: task.anchorX + ox,
        y1: task.anchorY + oy,
        x2: task.anchorX + ox + w,
        y2: task.anchorY + oy + h
      };
      const cost = scoreBox(box, task.anchorX, task.anchorY, idx);
      if (cost < bestCost) {
        bestCost = cost;
        bestBox = box;
      }
    });

    placedBoxes.push(bestBox);
    const dx = Math.max(0, bestBox.x1 - task.anchorX, task.anchorX - bestBox.x2);
    const dy = Math.max(0, bestBox.y1 - task.anchorY, task.anchorY - bestBox.y2);
    netChips.push({
      id: task.id,
      anchorX: task.anchorX,
      anchorY: task.anchorY,
      x: bestBox.x1,
      y: bestBox.y1,
      w,
      h,
      text: task.text,
      probeChannel: task.probeChannel,
      isGlobalPower: task.isGlobalPower,
      needsLeader: Math.hypot(dx, dy) > 10,
      box: bestBox
    });
  }

  // 2. Place compact Component label blocks (refDes + value + optional .op)
  const compLabels: PlacedCompLabel[] = [];
  for (const c of doc.components) {
    if (c.type === 'ground' || c.type === 'noConnect' || c.type === 'textNote') continue;
    const lines: LabelLine[] = [{ text: c.refDes, role: 'ref' }];
    const sub = formatComponentSubtitle(c, doc.params);
    if (sub) lines.push({ text: sub, role: 'val' });
    if (showOpOverlays) {
      const cur = store.componentCurrents.get(c.id) ?? 0;
      const pwr = store.componentPowers.get(c.id) ?? 0;
      if (Math.abs(cur) > 1e-7 || pwr > 1e-6) {
        lines.push({ text: `${formatSiValue(cur, 'A', 2)} · ${formatSiValue(pwr, 'W', 2)}`, role: 'op' });
      }
    }

    let maxW = 16;
    for (const ln of lines) {
      const font = ln.role === 'ref' ? '600 10.5px monospace' : ln.role === 'val' ? '500 10px monospace' : '600 9.5px monospace';
      maxW = Math.max(maxW, measureText(ln.text, font));
    }
    const blockW = Math.ceil(maxW + 6);
    const lineH = 12;
    const blockH = lines.length * lineH;

    const pins = getComponentPins(c, doc);
    let minPx = Infinity, maxPx = -Infinity, minPy = Infinity, maxPy = -Infinity;
    for (const p of pins) {
      const wp = getPinWorldPos(c, p);
      if (wp.x < minPx) minPx = wp.x;
      if (wp.x > maxPx) maxPx = wp.x;
      if (wp.y < minPy) minPy = wp.y;
      if (wp.y > maxPy) maxPy = wp.y;
    }
    const isVert = pins.length >= 2 && (maxPy - minPy) > (maxPx - minPx);
    const { hw, hh } = getWorldCompBounds(c, doc);

    interface CompCand {
      x: number;
      y: number;
      align: CanvasTextAlign;
      box: LabelRect;
    }

    const mkTop = (pad: number): CompCand => {
      const x1 = c.x - blockW * 0.5;
      const y1 = c.y - hh - pad - blockH;
      return { x: c.x, y: y1 + 9, align: 'center', box: { x1, y1, x2: x1 + blockW, y2: y1 + blockH } };
    };
    const mkBot = (pad: number): CompCand => {
      const x1 = c.x - blockW * 0.5;
      const y1 = c.y + hh + pad;
      return { x: c.x, y: y1 + 9, align: 'center', box: { x1, y1, x2: x1 + blockW, y2: y1 + blockH } };
    };
    const mkRight = (pad: number, dy = 0): CompCand => {
      const x1 = c.x + hw + pad;
      const y1 = c.y - blockH * 0.5 + dy;
      return { x: x1 + 2, y: y1 + 9, align: 'left', box: { x1, y1, x2: x1 + blockW, y2: y1 + blockH } };
    };
    const mkLeft = (pad: number, dy = 0): CompCand => {
      const x2 = c.x - hw - pad;
      const x1 = x2 - blockW;
      const y1 = c.y - blockH * 0.5 + dy;
      return { x: x2 - 2, y: y1 + 9, align: 'right', box: { x1, y1, x2, y2: y1 + blockH } };
    };
    const mkDiag = (sx: 1 | -1, sy: 1 | -1, pad = 6): CompCand => {
      const y1 = sy < 0 ? c.y - hh - pad - blockH : c.y + hh + pad;
      const x1 = sx > 0 ? c.x + hw * 0.45 : c.x - hw * 0.45 - blockW;
      return {
        x: sx > 0 ? x1 + 2 : x1 + blockW - 2,
        y: y1 + 9,
        align: sx > 0 ? 'left' : 'right',
        box: { x1, y1, x2: x1 + blockW, y2: y1 + blockH }
      };
    };

    const candidates: CompCand[] = isVert
      ? [
          mkRight(6), mkLeft(6),
          mkRight(6, -18), mkLeft(6, -18),
          mkRight(6, 18), mkLeft(6, 18),
          mkDiag(1, -1), mkDiag(-1, -1), mkDiag(1, 1), mkDiag(-1, 1),
          mkTop(5), mkBot(5),
          mkRight(22), mkLeft(22), mkTop(22), mkBot(22)
        ]
      : [
          mkTop(5), mkBot(5),
          mkDiag(1, -1), mkDiag(-1, -1), mkDiag(1, 1), mkDiag(-1, 1),
          mkRight(6), mkLeft(6),
          mkTop(22), mkBot(22), mkRight(22), mkLeft(22)
        ];

    let best = candidates[0];
    let bestCost = Infinity;
    candidates.forEach((cand, idx) => {
      const cost = scoreBox(cand.box, c.x, c.y, idx);
      if (cost < bestCost) {
        bestCost = cost;
        best = cand;
      }
    });

    placedBoxes.push(best.box);
    compLabels.push({
      compId: c.id,
      x: best.x,
      y: best.y,
      align: best.align,
      lines,
      box: best.box
    });
  }

  return { compLabels, netChips };
}
