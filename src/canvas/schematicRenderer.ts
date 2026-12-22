import { CompiledCircuit } from '../engine/compiler/topology';
import { COMPONENT_CATALOG } from '../engine/model/catalog';
import { getComponentPins, getPinWorldPos } from '../engine/model/subcircuit';
import type { CircuitDocument, ComponentInstance, ComponentType, Point } from '../engine/model/types';
import type { SimStore } from '../store/simStore';
import { powerToColor, voltageToColor, type CanvasTheme } from './colors';
import { computeSchematicLabelLayout, type SchematicLabelLayout } from './labelLayout';
import { canSpliceComponentIntoWires, findWireJunctions, GRID_SIZE } from './router';
import { drawComponentSymbol, getComponentBounds } from './symbols';

interface CachedLayoutEntry {
  doc: CircuitDocument;
  showOpOverlays: boolean;
  compiled: CompiledCircuit | undefined;
  timestamp: number;
  layout: SchematicLabelLayout;
}
let cachedLayout: CachedLayoutEntry | null = null;

function getCachedLabelLayout(
  ctx: CanvasRenderingContext2D,
  doc: CircuitDocument,
  compiled: CompiledCircuit | undefined,
  store: SimStore,
  showOpOverlays: boolean
): SchematicLabelLayout {
  const now = performance.now();
  if (
    cachedLayout &&
    cachedLayout.doc === doc &&
    cachedLayout.showOpOverlays === showOpOverlays &&
    cachedLayout.compiled === compiled &&
    now - cachedLayout.timestamp < 250
  ) {
    return cachedLayout.layout;
  }
  const measure = (text: string, font: string) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
  const layout = computeSchematicLabelLayout(doc, compiled, store, showOpOverlays, measure);
  cachedLayout = { doc, showOpOverlays, compiled, timestamp: now, layout };
  return layout;
}

export interface Viewport {
  panX: number;
  panY: number;
  zoom: number;
}

export interface RenderOptions {
  selectedIds: Set<string>;
  hoveredCompId: string | null;
  hoveredNodeId: number | null;
  showVoltages: boolean;
  showCurrentDots: boolean;
  showPowerHeatmap: boolean;
  showOpOverlays: boolean;
  colorblindSafe: boolean;
  wirePreview?: Point[];
  marqueeRect?: { x: number; y: number; w: number; h: number } | null;
  pulsePin?: { x: number; y: number; untilMs: number } | null;
  cursorWorld?: Point | null;
  showCrosshair?: boolean;
  placeGhostType?: ComponentType | null;
  placeGhostRotation?: 0 | 90 | 180 | 270;
  placeGhostMirrorX?: boolean;
  placeGhostMirrorY?: boolean;
  placeGhostNetLabel?: boolean;
}

export function screenToWorld(sx: number, sy: number, vp: Viewport): Point {
  return {
    x: (sx - vp.panX) / vp.zoom,
    y: (sy - vp.panY) / vp.zoom
  };
}

/** Layer 0: Draws blueprint dot + major 160px gridlines (redrawn only on pan/zoom/resize/theme). */
export function renderGridLayer(
  canvas: HTMLCanvasElement,
  vp: Viewport,
  theme: CanvasTheme
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = theme.bgCanvas;
  ctx.fillRect(0, 0, w, h);

  const minor = GRID_SIZE * vp.zoom;
  const major = GRID_SIZE * 5 * vp.zoom;

  // Major gridlines
  ctx.strokeStyle = theme.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const startMajX = ((vp.panX % major) + major) % major;
  const startMajY = ((vp.panY % major) + major) % major;
  for (let x = startMajX; x < w; x += major) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = startMajY; y < h; y += major) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  // Minor grid dots when zoom isn't tiny
  if (minor >= 7) {
    ctx.fillStyle = theme.gridDot;
    const startX = ((vp.panX % minor) + minor) % minor;
    const startY = ((vp.panY % minor) + minor) % minor;
    for (let x = startX; x < w; x += minor) {
      for (let y = startY; y < h; y += minor) {
        ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
      }
    }
  }
}

/** Layer 1: Draws wires, animated current dots, components, probes, and .op overlays at 60fps. */
export function renderActiveLayer(
  canvas: HTMLCanvasElement,
  doc: CircuitDocument,
  compiled: CompiledCircuit | undefined,
  store: SimStore,
  vp: Viewport,
  theme: CanvasTheme,
  opts: RenderOptions
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  ctx.translate(vp.panX, vp.panY);
  ctx.scale(vp.zoom, vp.zoom);

  // 1. Draw Wires with voltage coloring
  let maxAbsV = 0;
  for (let i = 0; i < store.nodeVoltages.length; i++) {
    const av = Math.abs(store.nodeVoltages[i]);
    if (Number.isFinite(av) && av > maxAbsV) maxAbsV = av;
  }
  const colorRangeV = maxAbsV > 6 ? maxAbsV : maxAbsV > 0.05 && maxAbsV < 1.5 ? Math.max(0.25, maxAbsV * 1.1) : 5;

  const wireSegs = compiled?.wireSegments ?? [];
  let segCursor = 0;

  for (const wire of doc.wires) {
    const isSel = opts.selectedIds.has(wire.id);
    for (let i = 0; i + 1 < wire.points.length; i++) {
      const a = wire.points[i];
      const b = wire.points[i + 1];
      if (a.x === b.x && a.y === b.y) continue;
      const segInfo = wireSegs[segCursor];
      const nid = segInfo?.nodeId ?? 0;
      const v = store.nodeVoltages[nid] ?? 0;

      ctx.strokeStyle = isSel
        ? theme.accent
        : opts.hoveredNodeId === nid
          ? theme.accent
          : opts.showVoltages
            ? voltageToColor(v, colorRangeV, theme.isDark, opts.colorblindSafe)
            : theme.textPrimary;
      ctx.lineWidth = isSel ? 3.2 : 2.2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      // Animated current dots
      if (opts.showCurrentDots && segCursor < store.wireCurrents.length) {
        const cur = store.wireCurrents[segCursor];
        if (Math.abs(cur) > 1e-6) {
          drawDotsAlongSegment(ctx, a.x, a.y, b.x, b.y, store.wireDotPhases[segCursor], theme.dotCurrent);
        }
      }
      segCursor++;
    }
    // Draw customizable pinch/bend handles on intermediate vertices of selected wires
    if (isSel && wire.points.length > 2) {
      ctx.fillStyle = theme.accent;
      ctx.strokeStyle = theme.surface;
      ctx.lineWidth = 1.2;
      for (let i = 1; i + 1 < wire.points.length; i++) {
        const pt = wire.points[i];
        ctx.fillRect(pt.x - 3.5, pt.y - 3.5, 7, 7);
        ctx.strokeRect(pt.x - 3.5, pt.y - 3.5, 7, 7);
      }
    }
  }

  // 2. Wire junction dots
  const junctions = findWireJunctions(doc.wires);
  ctx.fillStyle = theme.textPrimary;
  for (const j of junctions) {
    ctx.beginPath();
    ctx.arc(j.x, j.y, 3.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. Wire routing preview
  if (opts.wirePreview && opts.wirePreview.length >= 2) {
    ctx.save();
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(opts.wirePreview[0].x, opts.wirePreview[0].y);
    for (let i = 1; i < opts.wirePreview.length; i++) {
      ctx.lineTo(opts.wirePreview[i].x, opts.wirePreview[i].y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 4. Components
  for (const comp of doc.components) {
    const isSel = opts.selectedIds.has(comp.id);
    const isHover = opts.hoveredCompId === comp.id;
    const vis = store.visualStates.get(comp.id);
    let strokeOverride: string | undefined;
    if (isSel || isHover) strokeOverride = theme.accent;
    else if (opts.showPowerHeatmap) {
      const pw = store.componentPowers.get(comp.id) ?? 0;
      if (pw > 1e-4) strokeOverride = powerToColor(pw, comp.ratings?.maxPowerW ?? 0.25, theme.isDark);
    }

    let pinVoltages: number[] | undefined;
    if (opts.showVoltages && compiled) {
      const pins = getComponentPins(comp, doc);
      pinVoltages = pins.map((p) => {
        const nid = compiled.pinNodeMap.get(`${comp.id}:${p.id}`) ?? 0;
        return store.nodeVoltages[nid] ?? 0;
      });
    }

    drawComponentSymbol(
      ctx,
      comp,
      vis,
      theme,
      doc,
      strokeOverride,
      pinVoltages,
      opts.showVoltages,
      opts.colorblindSafe
    );

    if (isSel) {
      const b = getComponentBounds(comp, doc);
      ctx.save();
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(comp.x - b.w / 2, comp.y - b.h / 2, b.w, b.h);
      ctx.restore();
    }

    // Pin dots when hovered or wiring
    if (isHover || opts.wirePreview) {
      const pins = getComponentPins(comp, doc);
      ctx.fillStyle = theme.accent;
      for (const p of pins) {
        const wp = getPinWorldPos(comp, p);
        ctx.beginPath();
        ctx.arc(wp.x, wp.y, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 5 & 6. Smart-Placed Component Labels & Unified Net/Probe Chips
  const layout = getCachedLabelLayout(ctx, doc, compiled, store, opts.showOpOverlays);

  for (const lbl of layout.compLabels) {
    ctx.fillStyle = theme.isDark ? 'rgba(9, 14, 23, 0.78)' : 'rgba(248, 250, 252, 0.84)';
    ctx.fillRect(lbl.box.x1, lbl.box.y1, lbl.box.x2 - lbl.box.x1, lbl.box.y2 - lbl.box.y1);
    ctx.textAlign = lbl.align;
    lbl.lines.forEach((ln, idx) => {
      if (ln.role === 'ref') {
        ctx.font = '600 10.5px var(--font-mono), monospace';
        ctx.fillStyle = theme.textSecondary;
      } else if (ln.role === 'val') {
        ctx.font = '500 10px var(--font-mono), monospace';
        ctx.fillStyle = theme.textMuted;
      } else {
        ctx.font = '600 9.5px var(--font-mono), monospace';
        ctx.fillStyle = theme.warn;
      }
      ctx.fillText(ln.text, lbl.x, lbl.y + idx * 12);
    });
  }

  for (const chip of layout.netChips) {
    const chCol = chip.probeChannel ? theme.chColors[chip.probeChannel - 1] : null;
    const isNlSelected = doc.netLabels.some((nl) => nl.id === chip.id) && opts.selectedIds.has(chip.id);
    const strokeCol = isNlSelected ? theme.accent : (chCol ?? (chip.isGlobalPower ? theme.warn : theme.accent));

    if (chip.needsLeader) {
      const targetX = Math.max(chip.x, Math.min(chip.anchorX, chip.x + chip.w));
      const targetY = Math.max(chip.y, Math.min(chip.anchorY, chip.y + chip.h));
      ctx.save();
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isNlSelected ? 1.8 : 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(chip.anchorX, chip.anchorY);
      ctx.lineTo(targetX, targetY);
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = strokeCol;
    ctx.beginPath();
    ctx.arc(chip.anchorX, chip.anchorY, isNlSelected ? 3.5 : 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = theme.surface;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = isNlSelected ? 2.2 : 1.2;
    ctx.fillRect(chip.x, chip.y, chip.w, chip.h);
    ctx.strokeRect(chip.x, chip.y, chip.w, chip.h);
    if (isNlSelected) {
      ctx.save();
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(chip.x - 3, chip.y - 3, chip.w + 6, chip.h + 6);
      ctx.restore();
    }

    if (chip.probeChannel && chCol) {
      ctx.fillStyle = chCol;
      ctx.fillRect(chip.x + 2, chip.y + 2, 16, chip.h - 4);
      ctx.fillStyle = '#04131e';
      ctx.font = '700 9px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`C${chip.probeChannel}`, chip.x + 10, chip.y + 11.5);
    }

    ctx.font = '700 10.5px var(--font-mono), monospace';
    ctx.fillStyle = strokeCol;
    ctx.textAlign = 'left';
    ctx.fillText(chip.text, chip.x + (chip.probeChannel ? 22 : 6), chip.y + 11.5);
  }

  // 7. ERC Pulse Marker
  if (opts.pulsePin && opts.pulsePin.untilMs > performance.now()) {
    ctx.strokeStyle = theme.danger;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(opts.pulsePin.x, opts.pulsePin.y, 14, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 8. Marquee Rectangle
  if (opts.marqueeRect) {
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.2;
    ctx.fillRect(opts.marqueeRect.x, opts.marqueeRect.y, opts.marqueeRect.w, opts.marqueeRect.h);
    ctx.strokeRect(opts.marqueeRect.x, opts.marqueeRect.y, opts.marqueeRect.w, opts.marqueeRect.h);
  }

  // 9. Ghost component / net label preview during Place or Drag-and-Drop
  if (opts.placeGhostType && opts.cursorWorld) {
    const def = COMPONENT_CATALOG[opts.placeGhostType];
    if (def) {
      const ghost: ComponentInstance = {
        id: '__ghost__',
        type: opts.placeGhostType,
        refDes: def.refPrefix,
        x: opts.cursorWorld.x,
        y: opts.cursorWorld.y,
        rotation: opts.placeGhostRotation ?? 0,
        mirrorX: opts.placeGhostMirrorX ?? false,
        mirrorY: opts.placeGhostMirrorY ?? false,
        params: { ...def.defaultParams }
      };

      const splice = canSpliceComponentIntoWires(doc, ghost);
      if (splice) {
        ctx.save();
        // Clear underlying wire span subtly so auto-splice reads like LTspice/Proteus
        ctx.strokeStyle = theme.bgCanvas;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(splice.pinA.x, splice.pinA.y);
        ctx.lineTo(splice.pinB.x, splice.pinB.y);
        ctx.stroke();

        ctx.strokeStyle = theme.warn;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(splice.pinA.x, splice.pinA.y);
        ctx.lineTo(splice.pinB.x, splice.pinB.y);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.globalAlpha = 0.65;
      drawComponentSymbol(ctx, ghost, undefined, theme, doc, theme.accent, undefined, false);
      ctx.restore();

      // Highlight spliced pin targets and pin-to-pin / wire-endpoint snaps
      const existingPts = new Set<string>();
      for (const c of doc.components) {
        for (const p of getComponentPins(c, doc)) {
          const wp = getPinWorldPos(c, p);
          existingPts.add(`${wp.x},${wp.y}`);
        }
      }
      for (const w of doc.wires) {
        for (const pt of w.points) existingPts.add(`${pt.x},${pt.y}`);
      }

      const ghostPins = getComponentPins(ghost, doc);
      ctx.save();
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2;
      if (splice) {
        for (const pt of [splice.pinA, splice.pinB]) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      for (const p of ghostPins) {
        const wp = getPinWorldPos(ghost, p);
        if (
          splice &&
          ((wp.x === splice.pinA.x && wp.y === splice.pinA.y) ||
            (wp.x === splice.pinB.x && wp.y === splice.pinB.y))
        ) {
          continue;
        }
        if (existingPts.has(`${wp.x},${wp.y}`)) {
          ctx.beginPath();
          ctx.arc(wp.x, wp.y, 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  } else if (opts.placeGhostNetLabel && opts.cursorWorld) {
    const x = opts.cursorWorld.x;
    const y = opts.cursorWorld.y;
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    ctx.arc(x, y, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = theme.surface;
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 2]);
    ctx.fillRect(x + 6, y - 16, 36, 16);
    ctx.strokeRect(x + 6, y - 16, 36, 16);
    ctx.setLineDash([]);
    ctx.font = '700 10px var(--font-mono), monospace';
    ctx.fillStyle = theme.accent;
    ctx.textAlign = 'left';
    ctx.fillText('NET', x + 14, y - 4.5);
    ctx.restore();
  }

  ctx.restore();

  // 10. Fullscreen snapped hairline crosshair guides (screen space, exact 1px)
  if (opts.showCrosshair && opts.cursorWorld) {
    const sx = Math.round(opts.cursorWorld.x * vp.zoom + vp.panX) + 0.5;
    const sy = Math.round(opts.cursorWorld.y * vp.zoom + vp.panY) + 0.5;
    ctx.save();
    ctx.strokeStyle = theme.isDark ? 'rgba(203, 213, 225, 0.28)' : 'rgba(51, 65, 85, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, h);
    ctx.moveTo(0, sy);
    ctx.lineTo(w, sy);
    ctx.stroke();
    ctx.restore();
  }
}

function drawDotsAlongSegment(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  phase: number,
  color: string
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 4) return;
  const ux = dx / len;
  const uy = dy / len;
  const spacing = 16;
  ctx.fillStyle = color;
  for (let d = ((phase % spacing) + spacing) % spacing; d < len; d += spacing) {
    const px = ax + ux * d;
    const py = ay + uy * d;
    ctx.fillRect(px - 1.8, py - 1.8, 3.6, 3.6);
  }
}

export type SchematicHit =
  | { kind: 'component'; id: string }
  | { kind: 'netLabel'; id: string }
  | { kind: 'wireVertex'; wireId: string; vertexIdx: number; pos: Point }
  | { kind: 'wire'; id: string; nodeId: number; segIdx: number }
  | { kind: 'pin'; compId: string; pinId: string; pos: Point };

export function hitTestSchematic(
  wx: number,
  wy: number,
  doc: CircuitDocument,
  compiled: CompiledCircuit | undefined
): SchematicHit | null {
  // Check wire pinch vertices on multi-segment wires first (9px radius)
  for (const wire of doc.wires) {
    for (let i = 1; i + 1 < wire.points.length; i++) {
      const vp = wire.points[i];
      if (Math.hypot(wx - vp.x, wy - vp.y) <= 9) {
        return { kind: 'wireVertex', wireId: wire.id, vertexIdx: i, pos: vp };
      }
    }
  }
  // Check net labels (anchor dot radius or rendered chip rect)
  for (let i = doc.netLabels.length - 1; i >= 0; i--) {
    const nl = doc.netLabels[i];
    if (Math.hypot(wx - nl.x, wy - nl.y) <= 14) {
      return { kind: 'netLabel', id: nl.id };
    }
  }
  if (cachedLayout && cachedLayout.doc === doc) {
    for (let i = cachedLayout.layout.netChips.length - 1; i >= 0; i--) {
      const chip = cachedLayout.layout.netChips[i];
      if (wx >= chip.x && wx <= chip.x + chip.w && wy >= chip.y && wy <= chip.y + chip.h) {
        const nl = doc.netLabels.find((l) => l.id === chip.id);
        if (nl) return { kind: 'netLabel', id: nl.id };
      }
    }
  }
  // Check pins (8px radius)
  for (const comp of doc.components) {
    for (const p of getComponentPins(comp, doc)) {
      const wp = getPinWorldPos(comp, p);
      if (Math.hypot(wx - wp.x, wy - wp.y) <= 8) {
        return { kind: 'pin', compId: comp.id, pinId: p.id, pos: wp };
      }
    }
  }
  // Check component body AABBs
  for (let i = doc.components.length - 1; i >= 0; i--) {
    const comp = doc.components[i];
    const b = getComponentBounds(comp, doc);
    if (Math.abs(wx - comp.x) <= b.w / 2 && Math.abs(wy - comp.y) <= b.h / 2) {
      return { kind: 'component', id: comp.id };
    }
  }
  // Check wires
  let segCursor = 0;
  for (const wire of doc.wires) {
    for (let i = 0; i + 1 < wire.points.length; i++) {
      const a = wire.points[i];
      const b = wire.points[i + 1];
      if (a.x === b.x && a.y === b.y) continue;
      if (distToSeg(wx, wy, a.x, a.y, b.x, b.y) <= 7) {
        const nid = compiled?.wireSegments[segCursor]?.nodeId ?? 0;
        return { kind: 'wire', id: wire.id, nodeId: nid, segIdx: i };
      }
      segCursor++;
    }
  }
  return null;
}

function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
