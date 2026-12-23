import { useCallback, useEffect, useRef, useState } from 'react';
import { readCanvasTheme } from '../canvas/colors';
import {
  buildManhattanPoints,
  dragWirePinchFromSnapshot,
  dragWireSegmentFromSnapshot,
  insertComponentIntoWires,
  moveSelectionPreservingWires,
  nextUniqueRefDes,
  pinchWireAtPoint,
  snapPoint
} from '../canvas/router';
import {
  hitTestSchematic,
  renderActiveLayer,
  renderGridLayer,
  screenToWorld,
  type Viewport
} from '../canvas/schematicRenderer';
import type { CompiledCircuit } from '../engine/compiler/topology';
import { COMPONENT_CATALOG } from '../engine/model/catalog';
import type { CircuitDocument, ComponentInstance, ComponentType, Point } from '../engine/model/types';
import { formatSiValue } from '../engine/utils/si';
import type { LiveSimEngine } from '../engine/solver/liveEngine';
import type { PaletteDragItem } from './ComponentRail';
import type { EditorTool } from './Toolbar';

interface SchematicCanvasProps {
  doc: CircuitDocument;
  compiled: CompiledCircuit | undefined;
  engine: LiveSimEngine;
  tool: EditorTool;
  onToolChange: (t: EditorTool) => void;
  selectedIds: Set<string>;
  onSelectIds: (ids: Set<string>) => void;
  onChangeDoc: (next: CircuitDocument, recordHistory?: boolean) => void;
  onToggleLiveSwitch: (compId: string) => void;
  onSetLiveParam: (compId: string, key: string, val: number | string) => void;
  onAddProbe: (kind: 'voltage' | 'diff' | 'current' | 'power', targetA: string, targetB?: string) => void;
  showOpOverlays: boolean;
  onToggleOpOverlays: () => void;
  simRate: number;
  onSimRateChange: (rate: number) => void;
  fitSignal: number;
  focusPoint: Point | null;
  hasSpeaker?: boolean;
  speakerAudioOn?: boolean;
  onToggleSpeakerAudio?: () => void;
  onStopTriggered?: () => void;
  draggingPaletteItem?: PaletteDragItem | null;
  onClearDraggingPaletteItem?: () => void;
}

function createPlacedComponent(
  doc: CircuitDocument,
  type: ComponentType,
  pos: Point,
  rotation: 0 | 90 | 180 | 270,
  mirrorX: boolean
): ComponentInstance {
  const cat = COMPONENT_CATALOG[type];
  return {
    id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    type,
    refDes: nextUniqueRefDes(doc, type),
    x: pos.x,
    y: pos.y,
    rotation,
    mirrorX,
    mirrorY: false,
    params: { ...cat.defaultParams },
    modelPreset: cat.defaultPreset,
    tolerance: 0.05,
    ratings: cat.defaultRatings ? { ...cat.defaultRatings } : undefined
  };
}

function pruneSelectionFromDoc(doc: CircuitDocument, removeIds: Set<string>): CircuitDocument {
  const removedComps = doc.components.filter((c) => removeIds.has(c.id));
  const removedRefs = new Set(removedComps.map((c) => c.refDes));
  return {
    ...doc,
    components: doc.components.filter((c) => !removeIds.has(c.id)),
    wires: doc.wires.filter((w) => !removeIds.has(w.id)),
    netLabels: doc.netLabels.filter((nl) => !removeIds.has(nl.id)),
    sliders: doc.sliders.filter((s) => !removeIds.has(s.componentId)),
    probes: doc.probes.filter((p) => {
      if ((p.kind === 'current' || p.kind === 'power') && (removeIds.has(p.targetA) || removedRefs.has(p.targetA))) {
        return false;
      }
      return true;
    })
  };
}

export function SchematicCanvas({
  doc,
  compiled,
  engine,
  tool,
  onToolChange,
  selectedIds,
  onSelectIds,
  onChangeDoc,
  onToggleLiveSwitch,
  onSetLiveParam,
  onAddProbe,
  showOpOverlays,
  onToggleOpOverlays,
  simRate,
  onSimRateChange,
  fitSignal,
  focusPoint,
  hasSpeaker = false,
  speakerAudioOn = false,
  onToggleSpeakerAudio,
  onStopTriggered,
  draggingPaletteItem = null,
  onClearDraggingPaletteItem
}: SchematicCanvasProps) {
  const gridCanvasRef = useRef<HTMLCanvasElement>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement>(null);
  const vpRef = useRef<Viewport>({ panX: 180, panY: 160, zoom: 1.0 });

  const [zoomPct, setZoomPct] = useState(100);
  const [showVoltages, setShowVoltages] = useState(true);
  const [showCurrentDots, setShowCurrentDots] = useState(true);
  const [showPowerHeatmap, setShowPowerHeatmap] = useState(false);
  const [colorblindSafe, setColorblindSafe] = useState(false);
  const [detachMoveMode, setDetachMoveMode] = useState(false);
  const [isDropOverCanvas, setIsDropOverCanvas] = useState(false);
  const [hoverText, setHoverText] = useState('Hover any node or part');
  const [simTimeText, setSimTimeText] = useState('t=0 s · Δt=20 µs');
  const [contextMenu, setContextMenu] = useState<{
    sx: number;
    sy: number;
    world: Point;
    compId?: string;
    wireId?: string;
    netLabelId?: string;
    segIdx?: number;
    nodeId?: number;
  } | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const placeGhostRotRef = useRef<0 | 90 | 180 | 270>(0);
  const placeGhostMirrorXRef = useRef(false);
  const draggingItemRef = useRef<PaletteDragItem | null>(null);
  draggingItemRef.current = draggingPaletteItem ?? null;

  const activePointersRef = useRef<Map<number, Point>>(new Map());
  const pinchZoomRef = useRef<{ dist: number; mid: Point } | null>(null);

  type DragState =
    | {
        kind: 'components';
        startWorld: Point;
        origDoc: CircuitDocument;
        compIds: Set<string>;
        wireIds: Set<string>;
        detach: boolean;
        moved: boolean;
        toggleOnReleaseCompId: string | null;
      }
    | { kind: 'netLabel'; id: string; startWorld: Point; origDoc: CircuitDocument; moved: boolean }
    | { kind: 'wireVertex'; wireId: string; vertexIdx: number; startWorld: Point; origDoc: CircuitDocument; moved: boolean }
    | { kind: 'wireSegment'; wireId: string; segIdx: number; startWorld: Point; origDoc: CircuitDocument; moved: boolean };

  // Mutable interaction state for 60fps rAF loop
  const interactionRef = useRef<{
    hoveredCompId: string | null;
    hoveredNodeId: number | null;
    wireStart: Point | null;
    wirePreview: Point[] | undefined;
    wireFlip: boolean;
    dragState: DragState | null;
    panning: boolean;
    panStart: Point;
    panTotalDist: number;
    cursorWorld: Point | null;
    marqueeStart: Point | null;
    marqueeRect: { x: number; y: number; w: number; h: number } | null;
    probeDragStartNode: string | null;
    spaceHeld: boolean;
    pulsePin: { x: number; y: number; untilMs: number } | null;
    gridDirty: boolean;
  }>({
    hoveredCompId: null,
    hoveredNodeId: null,
    wireStart: null,
    wirePreview: undefined,
    wireFlip: false,
    dragState: null,
    panning: false,
    panStart: { x: 0, y: 0 },
    panTotalDist: 0,
    cursorWorld: null,
    marqueeStart: null,
    marqueeRect: null,
    probeDragStartNode: null,
    spaceHeld: false,
    pulsePin: null,
    gridDirty: true
  });

  // Reset hover readout when loading a different circuit/preset
  useEffect(() => {
    interactionRef.current.hoveredCompId = null;
    interactionRef.current.hoveredNodeId = null;
    setHoverText('Hover any node or part');
  }, [doc.title, doc.components.length]);

  // Fit view to schematic bounds
  const fitView = useCallback(() => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    const cw = canvas.clientWidth || 800;
    const ch = canvas.clientHeight || 500;
    if (doc.components.length === 0) {
      vpRef.current = { panX: cw / 2, panY: ch / 2, zoom: 1 };
      setZoomPct(100);
      interactionRef.current.gridDirty = true;
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of doc.components) {
      minX = Math.min(minX, c.x - 64);
      minY = Math.min(minY, c.y - 64);
      maxX = Math.max(maxX, c.x + 64);
      maxY = Math.max(maxY, c.y + 64);
    }
    const bw = Math.max(160, maxX - minX);
    const bh = Math.max(160, maxY - minY);
    const zoom = Math.max(0.45, Math.min(1.6, Math.min((cw - 80) / bw, (ch - 80) / bh)));
    vpRef.current = {
      panX: cw / 2 - ((minX + maxX) / 2) * zoom,
      panY: ch / 2 - ((minY + maxY) / 2) * zoom,
      zoom
    };
    setZoomPct(Math.round(zoom * 100));
    interactionRef.current.gridDirty = true;
  }, [doc.components]);

  useEffect(() => {
    fitView();
  }, [fitSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!focusPoint || !activeCanvasRef.current) return;
    const cw = activeCanvasRef.current.clientWidth || 800;
    const ch = activeCanvasRef.current.clientHeight || 500;
    const z = vpRef.current.zoom;
    vpRef.current.panX = cw / 2 - focusPoint.x * z;
    vpRef.current.panY = ch / 2 - focusPoint.y * z;
    interactionRef.current.pulsePin = { x: focusPoint.x, y: focusPoint.y, untilMs: performance.now() + 2000 };
    interactionRef.current.gridDirty = true;
  }, [focusPoint]);

  // 60fps Canvas Loop (runs LiveSimEngine stepRealTime + Layer 0/1 rendering)
  useEffect(() => {
    let rafId = 0;
    let lastTickMs = performance.now();
    let lastReadoutMs = 0;
    let prevStopTriggered = engine.store.stopTriggered;

    const tick = (now: number) => {
      const elapsedSec = Math.max(0, Math.min(0.1, (now - lastTickMs) / 1000));
      lastTickMs = now;
      engine.stepRealTime(elapsedSec, 8);
      if (!prevStopTriggered && engine.store.stopTriggered) {
        onStopTriggered?.();
      }
      prevStopTriggered = engine.store.stopTriggered;

      const gridC = gridCanvasRef.current;
      const activeC = activeCanvasRef.current;
      const theme = readCanvasTheme();

      if (gridC && interactionRef.current.gridDirty) {
        renderGridLayer(gridC, vpRef.current, theme);
        interactionRef.current.gridDirty = false;
      }
      if (activeC) {
        const dragItem = draggingItemRef.current;
        const activeGhostCompType =
          dragItem?.kind === 'component'
            ? dragItem.type
            : typeof tool === 'object' && 'place' in tool
              ? tool.place
              : null;
        const activeGhostNetLabel = dragItem?.kind === 'netLabel' || tool === 'netLabel';
        const isPlacementOrWire =
          tool === 'wire' ||
          tool === 'probe' ||
          tool === 'netLabel' ||
          (typeof tool === 'object' && 'place' in tool) ||
          Boolean(dragItem);
        renderActiveLayer(activeC, doc, compiled, engine.store, vpRef.current, theme, {
          selectedIds,
          hoveredCompId: interactionRef.current.hoveredCompId,
          hoveredNodeId: interactionRef.current.hoveredNodeId,
          showVoltages,
          showCurrentDots,
          showPowerHeatmap,
          showOpOverlays,
          colorblindSafe,
          wirePreview: interactionRef.current.wirePreview,
          marqueeRect: interactionRef.current.marqueeRect,
          pulsePin: interactionRef.current.pulsePin,
          cursorWorld: interactionRef.current.cursorWorld,
          showCrosshair: isPlacementOrWire,
          placeGhostType: activeGhostCompType,
          placeGhostRotation: placeGhostRotRef.current,
          placeGhostMirrorX: placeGhostMirrorXRef.current,
          placeGhostNetLabel: activeGhostNetLabel
        });
      }

      // Throttled 12Hz hover & live t / Δt telemetry refresh
      if (now - lastReadoutMs > 85) {
        lastReadoutMs = now;
        setSimTimeText(
          `t=${formatSiValue(engine.store.simTime, 's', 3)} · Δt=${formatSiValue(engine.store.currentDt, 's', 2)}`
        );
        const hNode = interactionRef.current.hoveredNodeId;
        const hComp = interactionRef.current.hoveredCompId;
        if (hNode !== null && compiled) {
          const v = engine.store.nodeVoltages[hNode] ?? 0;
          setHoverText(`Node ${compiled.nodeNames[hNode] ?? 'GND'}: ${formatSiValue(v, 'V', 4)}`);
        } else if (hComp) {
          const c = doc.components.find((x) => x.id === hComp);
          const i = engine.store.componentCurrents.get(hComp) ?? 0;
          const p = engine.store.componentPowers.get(hComp) ?? 0;
          if (c) {
            setHoverText(`${c.refDes}: I = ${formatSiValue(i, 'A', 3)} · P = ${formatSiValue(p, 'W', 3)}`);
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [doc, compiled, engine, selectedIds, tool, showVoltages, showCurrentDots, showPowerHeatmap, showOpOverlays, colorblindSafe, onStopTriggered]);

  // ResizeObserver for crisp HiDPI grid redraw
  useEffect(() => {
    const el = activeCanvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      interactionRef.current.gridDirty = true;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Theme change listener -> redraw grid
  useEffect(() => {
    const markDirty = () => {
      interactionRef.current.gridDirty = true;
    };
    const obs = new MutationObserver(markDirty);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) obs.observe(meta, { attributes: true, attributeFilter: ['content'] });
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener('change', markDirty);
    return () => {
      obs.disconnect();
      mq?.removeEventListener('change', markDirty);
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === '/') {
        e.preventDefault();
        setCmdOpen((o) => !o);
        setCmdQuery('');
        return;
      }
      if (e.key === ' ') {
        interactionRef.current.spaceHeld = true;
        if (interactionRef.current.wireStart) {
          e.preventDefault();
          interactionRef.current.wireFlip = !interactionRef.current.wireFlip;
        }
        return;
      }
      if (e.key === 'Escape') {
        interactionRef.current.wireStart = null;
        interactionRef.current.wirePreview = undefined;
        setCmdOpen(false);
        setContextMenu(null);
        onToolChange('select');
        onSelectIds(new Set());
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const sources = doc.components.filter((c) => selectedIds.has(c.id));
        if (sources.length > 0) {
          const stamp = Date.now().toString(36);
          const tempDoc: CircuitDocument = { ...doc, components: [...doc.components] };
          const copies: ComponentInstance[] = sources.map((src, idx) => {
            const copy: ComponentInstance = {
              ...structuredClone(src),
              id: `c_${stamp}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
              refDes: nextUniqueRefDes(tempDoc, src.type),
              x: src.x + 32,
              y: src.y + 32
            };
            tempDoc.components.push(copy);
            return copy;
          });
          onChangeDoc(tempDoc, true);
          onSelectIds(new Set(copies.map((c) => c.id)));
        }
        return;
      }

      const k = e.key.toLowerCase();
      const isPlacingComp =
        (typeof tool === 'object' && 'place' in tool) ||
        draggingItemRef.current?.kind === 'component';
      const activeDrag = interactionRef.current.dragState;
      const isDraggingSingleComp =
        activeDrag?.kind === 'components' && activeDrag.compIds.size === 1;

      if (k === 'r' && (isPlacingComp || isDraggingSingleComp || (!e.ctrlKey && !e.metaKey))) {
        if (e.ctrlKey || e.metaKey) e.preventDefault();
        if (isPlacingComp) {
          placeGhostRotRef.current = ((placeGhostRotRef.current + 90) % 360) as 0 | 90 | 180 | 270;
        } else if (isDraggingSingleComp && activeDrag.kind === 'components') {
          const dragId = Array.from(activeDrag.compIds)[0];
          const rotatedOrig: CircuitDocument = {
            ...activeDrag.origDoc,
            components: activeDrag.origDoc.components.map((c) =>
              c.id === dragId ? { ...c, rotation: (((c.rotation + 90) % 360) as 0 | 90 | 180 | 270) } : c
            )
          };
          activeDrag.origDoc = rotatedOrig;
          activeDrag.moved = true;
          const cw = interactionRef.current.cursorWorld;
          if (cw) {
            const dx = cw.x - activeDrag.startWorld.x;
            const dy = cw.y - activeDrag.startWorld.y;
            const next = moveSelectionPreservingWires(rotatedOrig, activeDrag.compIds, dx, dy, {
              detach: activeDrag.detach || e.altKey,
              extraWireIds: activeDrag.wireIds
            });
            onChangeDoc(next, false);
          } else {
            onChangeDoc(rotatedOrig, false);
          }
        } else if (selectedIds.size >= 1 && doc.components.some((c) => selectedIds.has(c.id))) {
          const next = {
            ...doc,
            components: doc.components.map((c) =>
              selectedIds.has(c.id) ? { ...c, rotation: (((c.rotation + 90) % 360) as 0 | 90 | 180 | 270) } : c
            )
          };
          onChangeDoc(next, true);
        } else if (!e.ctrlKey && !e.metaKey) {
          onToolChange({ place: 'resistor' });
        }
        return;
      }

      if (k === 'e') {
        const hasSelectedComp = selectedIds.size >= 1 && doc.components.some((c) => selectedIds.has(c.id));
        if (isPlacingComp || (e.ctrlKey || e.metaKey) || hasSelectedComp) {
          e.preventDefault();
          if (isPlacingComp) {
            placeGhostMirrorXRef.current = !placeGhostMirrorXRef.current;
          } else if (hasSelectedComp) {
            const next = {
              ...doc,
              components: doc.components.map((c) =>
                selectedIds.has(c.id) ? { ...c, mirrorX: !c.mirrorX } : c
              )
            };
            onChangeDoc(next, true);
          }
          return;
        }
      }

      if (k === 'v') onToolChange('select');
      else if (k === 'h') onToolChange('pan');
      else if (k === 'w') onToolChange('wire');
      else if (k === 'p') onToolChange('probe');
      else if (k === 'x') onToolChange('delete');
      else if (k === 'm') setDetachMoveMode((d) => !d);
      else if (k === 'f') fitView();
      else if (k === 'b' && !e.ctrlKey && !e.metaKey) onToolChange({ place: 'dcVoltage' });
      else if (k === 'c' && !e.ctrlKey && !e.metaKey) onToolChange({ place: 'capacitor' });
      else if (k === 'l') onToolChange({ place: 'inductor' });
      else if (k === 'g') onToolChange({ place: 'ground' });
      else if (k === 'd' && !e.ctrlKey && !e.metaKey) onToolChange({ place: 'diode' });
      else if (k === 'q') onToolChange({ place: 'npn' });
      else if (k === 'a' && !e.ctrlKey && !e.metaKey) onToolChange({ place: 'opamp' });
      else if (k === 'n') onToolChange('netLabel');
      else if (k === 's' && !e.ctrlKey && !e.metaKey) onToolChange({ place: 'spst' });
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.size > 0) {
          onChangeDoc(pruneSelectionFromDoc(doc, selectedIds), true);
          onSelectIds(new Set());
        }
      }

      // Momentary pushbutton key bindings ('1'..'4')
      if (['1', '2', '3', '4'].includes(e.key)) {
        for (const c of doc.components) {
          if (c.type === 'pushbutton' && String(c.params.keyBind ?? '') === e.key) {
            onSetLiveParam(c.id, 'pressed', 1);
          }
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') interactionRef.current.spaceHeld = false;
      if (['1', '2', '3', '4'].includes(e.key)) {
        for (const c of doc.components) {
          if (c.type === 'pushbutton' && String(c.params.keyBind ?? '') === e.key) {
            onSetLiveParam(c.id, 'pressed', 0);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [doc, selectedIds, tool, onToolChange, onSelectIds, onChangeDoc, fitView, onSetLiveParam]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Multi-touch pinch-to-zoom & pan on mobile/tablet touchscreens
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const mid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      pinchZoomRef.current = { dist, mid };
      interactionRef.current.dragState = null;
      interactionRef.current.marqueeStart = null;
      interactionRef.current.marqueeRect = null;
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy, vpRef.current);
    const snapped = snapPoint(world);

    setContextMenu(null);

    // Middle-mouse / Right-drag / Space / Pan tool
    if (e.button === 1 || e.button === 2 || tool === 'pan' || interactionRef.current.spaceHeld) {
      interactionRef.current.panning = true;
      interactionRef.current.panStart = { x: e.clientX, y: e.clientY };
      interactionRef.current.panTotalDist = 0;
      return;
    }

    if (typeof tool === 'object' && 'place' in tool) {
      const newComp = createPlacedComponent(
        doc,
        tool.place,
        snapped,
        placeGhostRotRef.current,
        placeGhostMirrorXRef.current
      );
      onChangeDoc(insertComponentIntoWires(doc, newComp), true);
      onSelectIds(new Set([newComp.id]));
      return;
    }

    if (tool === 'netLabel') {
      const name = window.prompt('Net label name (e.g. VIN, VOUT, CLK):', 'NET1');
      if (name && name.trim()) {
        onChangeDoc({
          ...doc,
          netLabels: [...doc.netLabels, { id: `nl_${Date.now().toString(36)}`, name: name.trim(), x: snapped.x, y: snapped.y }]
        }, true);
      }
      onToolChange('select');
      return;
    }

    const hit = hitTestSchematic(world.x, world.y, doc, compiled);

    if (tool === 'wire') {
      if (hit?.kind === 'wireVertex') {
        interactionRef.current.dragState = {
          kind: 'wireVertex',
          wireId: hit.wireId,
          vertexIdx: hit.vertexIdx,
          startWorld: world,
          origDoc: structuredClone(doc),
          moved: false
        };
        return;
      }
      const startPt = hit?.kind === 'pin' ? hit.pos : snapped;
      if (!interactionRef.current.wireStart) {
        interactionRef.current.wireStart = startPt;
        interactionRef.current.wirePreview = [startPt, startPt];
      } else {
        const pts = buildManhattanPoints(interactionRef.current.wireStart, startPt, interactionRef.current.wireFlip);
        if (pts.length >= 2 && (pts[0].x !== pts[pts.length - 1].x || pts[0].y !== pts[pts.length - 1].y)) {
          onChangeDoc({
            ...doc,
            wires: [...doc.wires, { id: `w_${Date.now().toString(36)}`, points: pts }]
          }, true);
        }
        interactionRef.current.wireStart = null;
        interactionRef.current.wirePreview = undefined;
      }
      return;
    }

    if (tool === 'delete') {
      if (hit?.kind === 'component' || hit?.kind === 'netLabel') {
        onChangeDoc(pruneSelectionFromDoc(doc, new Set([hit.id])), true);
      } else if (hit?.kind === 'wire') {
        onChangeDoc(pruneSelectionFromDoc(doc, new Set([hit.id])), true);
      }
      return;
    }

    if (tool === 'probe') {
      if (hit?.kind === 'wire' && compiled) {
        const nName = compiled.nodeNames[hit.nodeId] ?? 'GND';
        interactionRef.current.probeDragStartNode = nName;
      } else if (hit?.kind === 'pin' && compiled) {
        const nid = compiled.pinNodeMap.get(`${hit.compId}:${hit.pinId}`);
        if (nid !== undefined) {
          interactionRef.current.probeDragStartNode = compiled.nodeNames[nid] ?? 'GND';
        }
      } else if (hit?.kind === 'component') {
        onAddProbe(e.altKey ? 'power' : 'current', hit.id);
      }
      return;
    }

    // Select / Interact mode
    if (hit?.kind === 'wireVertex') {
      onSelectIds(new Set([hit.wireId]));
      interactionRef.current.dragState = {
        kind: 'wireVertex',
        wireId: hit.wireId,
        vertexIdx: hit.vertexIdx,
        startWorld: world,
        origDoc: structuredClone(doc),
        moved: false
      };
      return;
    }

    if (hit?.kind === 'netLabel') {
      onSelectIds(new Set([hit.id]));
      interactionRef.current.dragState = {
        kind: 'netLabel',
        id: hit.id,
        startWorld: world,
        origDoc: structuredClone(doc),
        moved: false
      };
      return;
    }

    if (hit?.kind === 'component') {
      const comp = doc.components.find((c) => c.id === hit.id);
      if (comp) {
        if (e.shiftKey) {
          const nextSel = new Set(selectedIds);
          if (nextSel.has(comp.id)) nextSel.delete(comp.id);
          else nextSel.add(comp.id);
          onSelectIds(nextSel);
          return;
        }

        const alreadySelected = selectedIds.has(comp.id);
        const dragSet = alreadySelected && selectedIds.size > 0 ? selectedIds : new Set([comp.id]);
        if (!alreadySelected) onSelectIds(dragSet);

        const dragComps = new Set<string>();
        const dragWires = new Set<string>();
        for (const id of dragSet) {
          if (doc.components.some((c) => c.id === id)) dragComps.add(id);
          else if (doc.wires.some((w) => w.id === id)) dragWires.add(id);
        }

        const isSwitch =
          comp.type === 'spst' ||
          comp.type === 'spdt' ||
          comp.type === 'dpdt' ||
          comp.type === 'crossSwitch' ||
          comp.type === 'mbbSwitch' ||
          comp.type === 'logicInput';
        if (comp.type === 'pushbutton') onSetLiveParam(comp.id, 'pressed', 1);

        interactionRef.current.dragState = {
          kind: 'components',
          startWorld: world,
          origDoc: structuredClone(doc),
          compIds: dragComps,
          wireIds: dragWires,
          detach: e.altKey || detachMoveMode,
          moved: false,
          toggleOnReleaseCompId: isSwitch && dragComps.size === 1 && !e.altKey ? comp.id : null
        };
      }
    } else if (hit?.kind === 'wire') {
      onSelectIds(new Set([hit.id]));
      interactionRef.current.dragState = {
        kind: 'wireSegment',
        wireId: hit.id,
        segIdx: hit.segIdx,
        startWorld: world,
        origDoc: structuredClone(doc),
        moved: false
      };
    } else if (hit?.kind === 'pin') {
      interactionRef.current.wireStart = hit.pos;
      interactionRef.current.wirePreview = [hit.pos, hit.pos];
    } else {
      if (!e.shiftKey) onSelectIds(new Set());
      interactionRef.current.marqueeStart = world;
      interactionRef.current.marqueeRect = { x: world.x, y: world.y, w: 0, h: 0 };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size === 2 && pinchZoomRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const newDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const newMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      const rect = canvas.getBoundingClientRect();
      const factor = newDist / pinchZoomRef.current.dist;
      const oldZoom = vpRef.current.zoom;
      const newZoom = Math.max(0.32, Math.min(2.8, oldZoom * factor));
      const sx = newMid.x - rect.left;
      const sy = newMid.y - rect.top;
      vpRef.current.panX = sx - ((sx - vpRef.current.panX) / oldZoom) * newZoom + (newMid.x - pinchZoomRef.current.mid.x);
      vpRef.current.panY = sy - ((sy - vpRef.current.panY) / oldZoom) * newZoom + (newMid.y - pinchZoomRef.current.mid.y);
      vpRef.current.zoom = newZoom;
      pinchZoomRef.current = { dist: newDist, mid: newMid };
      setZoomPct(Math.round(newZoom * 100));
      interactionRef.current.gridDirty = true;
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy, vpRef.current);
    interactionRef.current.cursorWorld = snapPoint(world);

    if (interactionRef.current.panning) {
      const dx = e.clientX - interactionRef.current.panStart.x;
      const dy = e.clientY - interactionRef.current.panStart.y;
      interactionRef.current.panTotalDist += Math.hypot(dx, dy);
      vpRef.current.panX += dx;
      vpRef.current.panY += dy;
      interactionRef.current.panStart = { x: e.clientX, y: e.clientY };
      interactionRef.current.gridDirty = true;
      return;
    }

    if (interactionRef.current.wireStart) {
      const hit = hitTestSchematic(world.x, world.y, doc, compiled);
      const endPt = hit?.kind === 'pin' ? hit.pos : snapPoint(world);
      interactionRef.current.wirePreview = buildManhattanPoints(
        interactionRef.current.wireStart,
        endPt,
        interactionRef.current.wireFlip
      );
      return;
    }

    const ds = interactionRef.current.dragState;
    if (ds) {
      if (ds.kind === 'components') {
        const dx = world.x - ds.startWorld.x;
        const dy = world.y - ds.startWorld.y;
        if (Math.hypot(dx, dy) >= 5) ds.moved = true;
        if (ds.moved) {
          const next = moveSelectionPreservingWires(ds.origDoc, ds.compIds, dx, dy, {
            detach: ds.detach || e.altKey,
            extraWireIds: ds.wireIds
          });
          if (next !== ds.origDoc) onChangeDoc(next, false);
        }
      } else if (ds.kind === 'netLabel') {
        if (!ds.moved && Math.hypot(world.x - ds.startWorld.x, world.y - ds.startWorld.y) < 5) return;
        ds.moved = true;
        const sn = snapPoint(world);
        onChangeDoc({
          ...ds.origDoc,
          netLabels: ds.origDoc.netLabels.map((nl) => (nl.id === ds.id ? { ...nl, x: sn.x, y: sn.y } : nl))
        }, false);
      } else if (ds.kind === 'wireVertex') {
        if (!ds.moved && Math.hypot(world.x - ds.startWorld.x, world.y - ds.startWorld.y) < 5) return;
        ds.moved = true;
        const origWire = ds.origDoc.wires.find((w) => w.id === ds.wireId);
        if (origWire) {
          const { doc: next } = dragWirePinchFromSnapshot(ds.origDoc, origWire, ds.vertexIdx, world);
          onChangeDoc(next, false);
        }
      } else if (ds.kind === 'wireSegment') {
        if (!ds.moved && Math.hypot(world.x - ds.startWorld.x, world.y - ds.startWorld.y) < 5) return;
        ds.moved = true;
        const origWire = ds.origDoc.wires.find((w) => w.id === ds.wireId);
        if (origWire) {
          const next = dragWireSegmentFromSnapshot(ds.origDoc, origWire, ds.segIdx, world);
          onChangeDoc(next, false);
        }
      }
      return;
    }

    if (interactionRef.current.marqueeStart) {
      const s = interactionRef.current.marqueeStart;
      interactionRef.current.marqueeRect = {
        x: Math.min(s.x, world.x),
        y: Math.min(s.y, world.y),
        w: Math.abs(world.x - s.x),
        h: Math.abs(world.y - s.y)
      };
      return;
    }

    const hit = hitTestSchematic(world.x, world.y, doc, compiled);
    interactionRef.current.hoveredCompId = hit?.kind === 'component' ? hit.id : null;
    interactionRef.current.hoveredNodeId = hit?.kind === 'wire' ? hit.nodeId : null;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = activeCanvasRef.current;
    if (canvas?.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) pinchZoomRef.current = null;

    // Release momentary pushbuttons
    for (const c of doc.components) {
      if (c.type === 'pushbutton' && Number(c.params.pressed ?? 0) === 1) {
        onSetLiveParam(c.id, 'pressed', 0);
      }
    }

    if (interactionRef.current.panning) {
      interactionRef.current.panning = false;
      return;
    }

    const ds = interactionRef.current.dragState;
    if (ds) {
      interactionRef.current.dragState = null;
      if (ds.moved) {
        onChangeDoc(doc, true);
        return;
      }
      if (ds.kind === 'components' && ds.toggleOnReleaseCompId) {
        onToggleLiveSwitch(ds.toggleOnReleaseCompId);
        return;
      }
    }

    // Complete pin-started wire drag
    if (tool === 'select' && interactionRef.current.wireStart && interactionRef.current.wirePreview) {
      const pts = interactionRef.current.wirePreview;
      if (pts.length >= 2 && (pts[0].x !== pts[pts.length - 1].x || pts[0].y !== pts[pts.length - 1].y)) {
        onChangeDoc({
          ...doc,
          wires: [...doc.wires, { id: `w_${Date.now().toString(36)}`, points: pts }]
        }, true);
      }
      interactionRef.current.wireStart = null;
      interactionRef.current.wirePreview = undefined;
      return;
    }

    // Complete LTspice probe click/drag
    if (interactionRef.current.probeDragStartNode && canvas) {
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, vpRef.current);
      const hit = hitTestSchematic(world.x, world.y, doc, compiled);
      const startName = interactionRef.current.probeDragStartNode;
      interactionRef.current.probeDragStartNode = null;
      if (hit?.kind === 'wire' && compiled) {
        const endName = compiled.nodeNames[hit.nodeId] ?? 'GND';
        if (endName !== startName) onAddProbe('diff', startName, endName);
        else if (tool === 'probe') onAddProbe('voltage', startName);
      } else if (tool === 'probe') {
        onAddProbe('voltage', startName);
      }
      return;
    }

    if (interactionRef.current.marqueeRect) {
      const r = interactionRef.current.marqueeRect;
      if (r.w > 4 || r.h > 4) {
        const sel = new Set<string>(e.shiftKey ? selectedIds : []);
        for (const c of doc.components) {
          if (c.x >= r.x && c.x <= r.x + r.w && c.y >= r.y && c.y <= r.y + r.h) sel.add(c.id);
        }
        for (const w of doc.wires) {
          if (w.points.some((p) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h)) sel.add(w.id);
        }
        onSelectIds(sel);
      }
      interactionRef.current.marqueeStart = null;
      interactionRef.current.marqueeRect = null;
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, vpRef.current);
    const hit = hitTestSchematic(world.x, world.y, doc, compiled);
    if (hit?.kind === 'netLabel') {
      const existing = doc.netLabels.find((nl) => nl.id === hit.id);
      if (!existing) return;
      const name = window.prompt('Rename net label:', existing.name);
      if (name && name.trim() && name.trim() !== existing.name) {
        onChangeDoc({
          ...doc,
          netLabels: doc.netLabels.map((nl) => (nl.id === hit.id ? { ...nl, name: name.trim() } : nl))
        }, true);
      }
    } else if (hit?.kind === 'wireVertex') {
      const { doc: next } = pinchWireAtPoint(doc, hit.wireId, hit.vertexIdx - 1, hit.pos);
      onChangeDoc(next, true);
      onSelectIds(new Set([hit.wireId]));
    } else if (hit?.kind === 'wire') {
      const { doc: next } = pinchWireAtPoint(doc, hit.id, hit.segIdx, world);
      onChangeDoc(next, true);
      onSelectIds(new Set([hit.id]));
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = activeCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const oldZoom = vpRef.current.zoom;
    const newZoom = Math.max(0.32, Math.min(2.8, oldZoom * factor));
    vpRef.current.panX = sx - ((sx - vpRef.current.panX) / oldZoom) * newZoom;
    vpRef.current.panY = sy - ((sy - vpRef.current.panY) / oldZoom) * newZoom;
    vpRef.current.zoom = newZoom;
    setZoomPct(Math.round(newZoom * 100));
    interactionRef.current.gridDirty = true;
  };

  const interactiveComps = doc.components.filter((c) => COMPONENT_CATALOG[c.type].interactiveControl);
  const cmdMatches = Object.values(COMPONENT_CATALOG).filter((e) => {
    const q = cmdQuery.trim().toLowerCase();
    return !q || e.name.toLowerCase().includes(q) || e.shortName.toLowerCase().includes(q);
  });

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const hasItem =
      Boolean(draggingItemRef.current) ||
      Array.from(e.dataTransfer.types).some((t) => t === 'application/x-circlab-item' || t === 'text/plain');
    if (!hasItem) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const canvas = activeCanvasRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, vpRef.current);
      interactionRef.current.cursorWorld = snapPoint(world);
    }
    if (!isDropOverCanvas) setIsDropOverCanvas(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDropOverCanvas(false);
      interactionRef.current.cursorWorld = null;
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDropOverCanvas(false);

    let item: PaletteDragItem | null = draggingItemRef.current;
    if (!item) {
      const rawJson = e.dataTransfer.getData('application/x-circlab-item');
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson);
          if (parsed?.kind === 'netLabel') item = { kind: 'netLabel' };
          else if (parsed?.kind === 'component' && typeof parsed.type === 'string' && parsed.type in COMPONENT_CATALOG) {
            item = { kind: 'component', type: parsed.type as ComponentType };
          }
        } catch {
          // ignore malformed drag payload
        }
      }
    }
    if (!item) {
      const rawText = e.dataTransfer.getData('text/plain').trim();
      if (rawText === 'netLabel') item = { kind: 'netLabel' };
      else if (rawText in COMPONENT_CATALOG) item = { kind: 'component', type: rawText as ComponentType };
    }

    const canvas = activeCanvasRef.current;
    if (item && canvas) {
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, vpRef.current);
      const snapped = snapPoint(world);
      if (item.kind === 'component' && COMPONENT_CATALOG[item.type]) {
        const newComp = createPlacedComponent(
          doc,
          item.type,
          snapped,
          placeGhostRotRef.current,
          placeGhostMirrorXRef.current
        );
        onChangeDoc(insertComponentIntoWires(doc, newComp), true);
        onSelectIds(new Set([newComp.id]));
        onToolChange('select');
      } else if (item.kind === 'netLabel') {
        const name = window.prompt('Net label name (e.g. VIN, VOUT, CLK):', 'NET1');
        if (name && name.trim()) {
          onChangeDoc({
            ...doc,
            netLabels: [...doc.netLabels, { id: `nl_${Date.now().toString(36)}`, name: name.trim(), x: snapped.x, y: snapped.y }]
          }, true);
        }
        onToolChange('select');
      }
    }

    interactionRef.current.cursorWorld = null;
    onClearDraggingPaletteItem?.();
  };

  const activePlaceEntry =
    draggingPaletteItem?.kind === 'component'
      ? COMPONENT_CATALOG[draggingPaletteItem.type]
      : typeof tool === 'object' && 'place' in tool
        ? COMPONENT_CATALOG[tool.place]
        : null;

  return (
    <div
      className={`canvas-pane${isDropOverCanvas ? ' drop-active' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <canvas ref={gridCanvasRef} className="canvas-layer" aria-hidden="true" />
      <canvas
        ref={activeCanvasRef}
        className="canvas-layer"
        style={{ cursor: tool === 'pan' ? 'grab' : tool === 'wire' || tool === 'probe' ? 'crosshair' : 'default' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          interactionRef.current.cursorWorld = null;
        }}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
        onContextMenu={(e) => {
          e.preventDefault();
          if (interactionRef.current.panTotalDist >= 6) return;
          if (interactionRef.current.wireStart) {
            interactionRef.current.wireStart = null;
            interactionRef.current.wirePreview = undefined;
            return;
          }
          if ((typeof tool === 'object' && 'place' in tool) || tool === 'wire' || tool === 'netLabel') {
            onToolChange('select');
            return;
          }
          const canvas = activeCanvasRef.current;
          if (!canvas) return;
          const rect = canvas.getBoundingClientRect();
          const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, vpRef.current);
          const hit = hitTestSchematic(world.x, world.y, doc, compiled);
          if (hit?.kind === 'component') {
            onSelectIds(new Set([hit.id]));
            setContextMenu({ sx: e.clientX, sy: e.clientY, world, compId: hit.id });
          } else if (hit?.kind === 'netLabel') {
            onSelectIds(new Set([hit.id]));
            setContextMenu({ sx: e.clientX, sy: e.clientY, world, netLabelId: hit.id });
          } else if (hit?.kind === 'wire') {
            onSelectIds(new Set([hit.id]));
            setContextMenu({ sx: e.clientX, sy: e.clientY, world, wireId: hit.id, segIdx: hit.segIdx, nodeId: hit.nodeId });
          } else if (hit?.kind === 'wireVertex') {
            onSelectIds(new Set([hit.wireId]));
            setContextMenu({ sx: e.clientX, sy: e.clientY, world, wireId: hit.wireId, segIdx: Math.max(0, hit.vertexIdx - 1) });
          } else {
            setContextMenu({ sx: e.clientX, sy: e.clientY, world });
          }
        }}
      />

      {activePlaceEntry && (
        <div className="place-mode-pill" role="status">
          <strong>{activePlaceEntry.name}</strong>
          <span>·</span>
          <span>
            {draggingPaletteItem
              ? 'Drop to place (auto-splices wires)'
              : 'Click to place · R rotate · E mirror · Right-click/Esc done'}
          </span>
        </div>
      )}

      {/* Top HUD */}
      <div className="canvas-hud-top">
        <div className="canvas-hud-banner">
          <button type="button" className="btn" aria-pressed={showVoltages} onClick={() => setShowVoltages((v) => !v)}>
            Volts
          </button>
          <button type="button" className="btn" aria-pressed={showCurrentDots} onClick={() => setShowCurrentDots((v) => !v)}>
            Current Dots
          </button>
          <button type="button" className="btn" aria-pressed={showPowerHeatmap} onClick={() => setShowPowerHeatmap((v) => !v)}>
            Power
          </button>
          <button type="button" className="btn" aria-pressed={showOpOverlays} onClick={onToggleOpOverlays}>
            .op Labels
          </button>
          <button type="button" className="btn" aria-pressed={colorblindSafe} onClick={() => setColorblindSafe((v) => !v)} title="Blue/Orange colorblind LUT">
            CB
          </button>
          <button type="button" className="btn" aria-pressed={detachMoveMode} onClick={() => setDetachMoveMode((d) => !d)} title="Detach & Move without rubber-banding wires (M or Alt+Drag)">
            Detach (M)
          </button>
        </div>

        <div className="canvas-hud-banner">
          <span className="canvas-hover-readout">{hoverText}</span>
          <span className="badge badge-accent mono" title="Elapsed simulation time and current solver step size">{simTimeText}</span>
        </div>
      </div>

      {/* Bottom HUD */}
      <div className="canvas-hud-bottom">
        <div className="quick-controls-strip" aria-label="Pinned Live Bench Controls">
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11 }} title="Adjust simulation time speed relative to real time">
            <span className="mono">Speed</span>
            <input
              type="range"
              min={-5}
              max={0}
              step={0.1}
              style={{ width: 68 }}
              value={Math.log10(Math.max(1e-5, simRate))}
              onChange={(e) => onSimRateChange(Math.pow(10, Number(e.target.value)))}
            />
            <span className="mono">{formatSiValue(simRate, 's/s', 2)}</span>
          </label>

          {hasSpeaker && (
            <button type="button" className="btn" aria-pressed={speakerAudioOn} onClick={onToggleSpeakerAudio}>
              Audio: {speakerAudioOn ? 'On' : 'Off'}
            </button>
          )}

          {interactiveComps.slice(0, 6).map((c) => {
              if (c.type === 'spst' || c.type === 'spdt' || c.type === 'logicInput') {
                const active = Number(c.params.closed ?? c.params.position ?? c.params.state ?? 0) === 1;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className="btn"
                    aria-pressed={active}
                    onClick={() => onToggleLiveSwitch(c.id)}
                  >
                    {c.refDes}: {active ? 'ON' : 'OFF'}
                  </button>
                );
              }
              if (c.type === 'dipSwitch4') {
                const mask = Number(c.params.mask ?? 0) | 0;
                return (
                  <div key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <span className="mono" style={{ fontSize: 11 }}>{c.refDes}:</span>
                    {[3, 2, 1, 0].map((bit) => {
                      const on = ((mask >> bit) & 1) === 1;
                      return (
                        <button
                          key={bit}
                          type="button"
                          className="btn"
                          style={{ minInlineSize: 24, minBlockSize: 24, padding: '0 4px', fontSize: 11 }}
                          aria-pressed={on}
                          onClick={() => onSetLiveParam(c.id, 'mask', mask ^ (1 << bit))}
                        >
                          {on ? '1' : '0'}
                        </button>
                      );
                    })}
                  </div>
                );
              }
              if (c.type === 'potentiometer') {
                return (
                  <label key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                    <span className="mono">{c.refDes}</span>
                    <input
                      type="range"
                      min={0.01}
                      max={0.99}
                      step={0.01}
                      style={{ width: 68 }}
                      value={Number(c.params.position ?? 0.5)}
                      onChange={(e) => onSetLiveParam(c.id, 'position', Number(e.target.value))}
                    />
                  </label>
                );
              }
              if (c.type === 'benchPsu') {
                return (
                  <label key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                    <span className="mono">{c.refDes} V</span>
                    <input
                      type="range"
                      min={0}
                      max={24}
                      step={0.25}
                      style={{ width: 72 }}
                      value={Number(c.params.voltage ?? 5)}
                      onChange={(e) => onSetLiveParam(c.id, 'voltage', Number(e.target.value))}
                    />
                    <span className="mono">{c.params.voltage}V</span>
                  </label>
                );
              }
              return null;
            })}
        </div>

        <div className="zoom-cluster">
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => {
              vpRef.current.zoom = Math.max(0.32, vpRef.current.zoom / 1.2);
              setZoomPct(Math.round(vpRef.current.zoom * 100));
              interactionRef.current.gridDirty = true;
            }}
          >
            −
          </button>
          <span className="zoom-pct">{zoomPct}%</span>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => {
              vpRef.current.zoom = Math.min(2.8, vpRef.current.zoom * 1.2);
              setZoomPct(Math.round(vpRef.current.zoom * 100));
              interactionRef.current.gridDirty = true;
            }}
          >
            +
          </button>
          <button type="button" className="btn" onClick={fitView}>Fit</button>
        </div>
      </div>

      {/* Right-Click Context Menu (Falstad / KiCad style) */}
      {contextMenu && (
        <div
          className="cmd-palette"
          role="menu"
          style={{
            position: 'fixed',
            left: Math.min(contextMenu.sx, window.innerWidth - 220),
            top: Math.min(contextMenu.sy, window.innerHeight - 250),
            width: 210,
            zIndex: 45,
            padding: 6,
            boxShadow: 'var(--shadow-float)'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.compId && (
            <>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  onChangeDoc({
                    ...doc,
                    components: doc.components.map((c) =>
                      c.id === contextMenu.compId
                        ? { ...c, rotation: (((c.rotation + 90) % 360) as 0 | 90 | 180 | 270) }
                        : c
                    )
                  }, true);
                  setContextMenu(null);
                }}
              >
                <span>Rotate 90° CW</span><span className="rail-hotkey">R</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  onChangeDoc({
                    ...doc,
                    components: doc.components.map((c) =>
                      c.id === contextMenu.compId ? { ...c, mirrorY: !c.mirrorY } : c
                    )
                  }, true);
                  setContextMenu(null);
                }}
              >
                <span>Flip Vertical</span><span className="rail-hotkey">↕</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  onChangeDoc({
                    ...doc,
                    components: doc.components.map((c) =>
                      c.id === contextMenu.compId ? { ...c, mirrorX: !c.mirrorX } : c
                    )
                  }, true);
                  setContextMenu(null);
                }}
              >
                <span>Flip Horizontal</span><span className="rail-hotkey">↔</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  onAddProbe('current', contextMenu.compId!);
                  setContextMenu(null);
                }}
              >
                <span>View Current in Scope</span><span className="rail-hotkey">I</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  const src = doc.components.find((c) => c.id === contextMenu.compId);
                  if (src) {
                    const copy: ComponentInstance = {
                      ...structuredClone(src),
                      id: `c_${Date.now().toString(36)}`,
                      refDes: nextUniqueRefDes(doc, src.type),
                      x: src.x + 32,
                      y: src.y + 32
                    };
                    onChangeDoc({ ...doc, components: [...doc.components, copy] }, true);
                    onSelectIds(new Set([copy.id]));
                  }
                  setContextMenu(null);
                }}
              >
                <span>Duplicate</span><span className="rail-hotkey">Ctrl+D</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                style={{ color: 'var(--color-danger)' }}
                onClick={() => {
                  onChangeDoc(pruneSelectionFromDoc(doc, new Set([contextMenu.compId!])), true);
                  onSelectIds(new Set());
                  setContextMenu(null);
                }}
              >
                <span>Delete Component</span><span className="rail-hotkey">Del</span>
              </button>
            </>
          )}

          {contextMenu.netLabelId && (
            <>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  const existing = doc.netLabels.find((nl) => nl.id === contextMenu.netLabelId);
                  if (existing) {
                    const name = window.prompt('Rename net label:', existing.name);
                    if (name && name.trim() && name.trim() !== existing.name) {
                      onChangeDoc({
                        ...doc,
                        netLabels: doc.netLabels.map((nl) => (nl.id === existing.id ? { ...nl, name: name.trim() } : nl))
                      }, true);
                    }
                  }
                  setContextMenu(null);
                }}
              >
                <span>Rename Net Label</span><span className="rail-hotkey">2×Click</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                style={{ color: 'var(--color-danger)' }}
                onClick={() => {
                  onChangeDoc(pruneSelectionFromDoc(doc, new Set([contextMenu.netLabelId!])), true);
                  onSelectIds(new Set());
                  setContextMenu(null);
                }}
              >
                <span>Delete Net Label</span><span className="rail-hotkey">Del</span>
              </button>
            </>
          )}

          {contextMenu.wireId && (
            <>
              {contextMenu.nodeId !== undefined && compiled && (
                <button
                  type="button"
                  className="cmd-palette-item"
                  onClick={() => {
                    onAddProbe('voltage', compiled.nodeNames[contextMenu.nodeId!] ?? 'GND');
                    setContextMenu(null);
                  }}
                >
                  <span>Probe Node Voltage</span><span className="rail-hotkey">P</span>
                </button>
              )}
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  const { doc: next } = pinchWireAtPoint(doc, contextMenu.wireId!, contextMenu.segIdx ?? 0, contextMenu.world);
                  onChangeDoc(next, true);
                  setContextMenu(null);
                }}
              >
                <span>Pinch / Insert Bend</span><span className="rail-hotkey">2×Click</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                style={{ color: 'var(--color-danger)' }}
                onClick={() => {
                  onChangeDoc({
                    ...doc,
                    wires: doc.wires.filter((w) => w.id !== contextMenu.wireId)
                  }, true);
                  onSelectIds(new Set());
                  setContextMenu(null);
                }}
              >
                <span>Delete Wire</span><span className="rail-hotkey">Del</span>
              </button>
            </>
          )}

          {!contextMenu.compId && !contextMenu.wireId && !contextMenu.netLabelId && (
            <>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  onToolChange('wire');
                  setContextMenu(null);
                }}
              >
                <span>Draw Wire</span><span className="rail-hotkey">W</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  onToolChange('netLabel');
                  setContextMenu(null);
                }}
              >
                <span>Add Net Label</span><span className="rail-hotkey">N</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  setCmdOpen(true);
                  setCmdQuery('');
                  setContextMenu(null);
                }}
              >
                <span>Add Component...</span><span className="rail-hotkey">/</span>
              </button>
              <button
                type="button"
                className="cmd-palette-item"
                onClick={() => {
                  fitView();
                  setContextMenu(null);
                }}
              >
                <span>Fit Schematic</span><span className="rail-hotkey">F</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Fuzzy Command Palette (/) */}
      {cmdOpen && (
        <div className="cmd-palette-backdrop" onClick={() => setCmdOpen(false)}>
          <div className="cmd-palette" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              type="text"
              className="cmd-palette-input"
              placeholder="Search component to place (e.g. 7447, TL072, RF Port, Resistor)..."
              value={cmdQuery}
              onChange={(e) => setCmdQuery(e.target.value)}
            />
            <div className="cmd-palette-list">
              {cmdMatches.slice(0, 14).map((m) => (
                <button
                  key={m.type}
                  type="button"
                  className="cmd-palette-item"
                  onClick={() => {
                    onToolChange({ place: m.type });
                    setCmdOpen(false);
                  }}
                >
                  <span>{m.name}</span>
                  <span className="rail-hotkey">{m.shortName}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
