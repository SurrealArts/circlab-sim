import { COMPONENT_CATALOG } from '../model/catalog';
import { flattenSubcircuits, getComponentPins, getPinWorldPos } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance, PinDef, Point } from '../model/types';

export interface ErcDiagnostic {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  componentId?: string;
  x?: number;
  y?: number;
}

export interface FlattenedWireSeg {
  id: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  nodeId: number;
}

export interface CompiledIsland {
  id: number;
  /** Global 1-based node IDs in this island */
  globalNodeIds: number[];
  /** Map from global 1-based node ID -> island-local 1-based node ID (0 stays 0) */
  localNodeMap: Map<number, number>;
  /** Components belonging to this island */
  components: ComponentInstance[];
}

export interface WireKclStep {
  segIndex: number;
  pointKey: string;
  otherPointKey: string;
  neighborSegIndices: number[];
  pinKeys: string[];
}

export interface CompiledCircuit {
  topologyKey: string;
  flatDoc: CircuitDocument;
  nodeCount: number;
  /** nodeId -> display name */
  nodeNames: string[];
  /** "componentId:pinId" -> integer nodeId (0 = GND) */
  pinNodeMap: Map<string, number>;
  /** "x,y" -> integer nodeId */
  coordNodeMap: Map<string, number>;
  wireSegments: FlattenedWireSeg[];
  wireKclPlan: WireKclStep[];
  /** Nodes lacking a DC path to GND (auto-stabilized with 100MΩ bleed in Live mode) */
  bleedNodeIds: number[];
  islands: CompiledIsland[];
  ercDiagnostics: ErcDiagnostic[];
  hasGround: boolean;
}

function ptKey(x: number, y: number): string {
  return `${Math.round(x)},${Math.round(y)}`;
}

function pointOnOrthogonalSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): boolean {
  const rx = Math.round(px);
  const ry = Math.round(py);
  const x1 = Math.round(ax);
  const y1 = Math.round(ay);
  const x2 = Math.round(bx);
  const y2 = Math.round(by);
  if (x1 === x2 && rx === x1) {
    return ry >= Math.min(y1, y2) && ry <= Math.max(y1, y2);
  }
  if (y1 === y2 && ry === y1) {
    return rx >= Math.min(x1, x2) && rx <= Math.max(x1, x2);
  }
  // Collinear general segment check (tolerance 1px)
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return rx === x1 && ry === y1;
  const cross = Math.abs((rx - x1) * dy - (ry - y1) * dx);
  if (cross > Math.sqrt(lenSq)) return false;
  const dot = (rx - x1) * dx + (ry - y1) * dy;
  return dot >= 0 && dot <= lenSq;
}

class UnionFind {
  private parent: number[] = [];

  make(): number {
    const id = this.parent.length;
    this.parent.push(id);
    return id;
  }

  find(x: number): number {
    let r = x;
    while (this.parent[r] !== r) r = this.parent[r];
    let c = x;
    while (c !== r) {
      const next = this.parent[c];
      this.parent[c] = r;
      c = next;
    }
    return r;
  }

  union(a: number, b: number): number {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return ra;
    // Keep lower index (0 = ground sentinel if present) as root
    if (ra < rb) {
      this.parent[rb] = ra;
      return ra;
    }
    this.parent[ra] = rb;
    return rb;
  }
}

export function compileTopology(doc: CircuitDocument): CompiledCircuit {
  const flatDoc = flattenSubcircuits(doc);
  const uf = new UnionFind();
  const gndSentinel = uf.make(); // id 0 reserved for GND
  const coordUid = new Map<string, number>();

  const ensureCoord = (x: number, y: number): number => {
    const k = ptKey(x, y);
    let id = coordUid.get(k);
    if (id === undefined) {
      id = uf.make();
      coordUid.set(k, id);
    }
    return id;
  };

  // Expand polyline wires into atomic 2-point segments
  const rawSegs: Array<{ id: string; ax: number; ay: number; bx: number; by: number }> = [];
  for (const w of flatDoc.wires) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i];
      const b = w.points[i + 1];
      if (Math.round(a.x) === Math.round(b.x) && Math.round(a.y) === Math.round(b.y)) continue;
      rawSegs.push({
        id: w.points.length === 2 ? w.id : `${w.id}#${i}`,
        ax: Math.round(a.x),
        ay: Math.round(a.y),
        bx: Math.round(b.x),
        by: Math.round(b.y)
      });
    }
  }

  // Register all pin & label coordinates and union wire endpoints
  const compPins = new Map<string, Array<{ pin: PinDef; pos: Point }>>();
  let hasExplicitGround = false;

  for (const comp of flatDoc.components) {
    const pins = getComponentPins(comp, flatDoc);
    const list: Array<{ pin: PinDef; pos: Point }> = [];
    for (const pin of pins) {
      const pos = getPinWorldPos(comp, pin);
      const uid = ensureCoord(pos.x, pos.y);
      if (comp.type === 'ground') {
        uf.union(gndSentinel, uid);
        hasExplicitGround = true;
      }
      list.push({ pin, pos });
    }
    compPins.set(comp.id, list);
  }

  for (const seg of rawSegs) {
    const uA = ensureCoord(seg.ax, seg.ay);
    const uB = ensureCoord(seg.bx, seg.by);
    uf.union(uA, uB);
  }

  // Union T-junctions: any pin, net label, or wire endpoint resting strictly inside a segment
  const allPoints: Array<{ key: string; x: number; y: number; uid: number }> = [];
  for (const [key, uid] of coordUid) {
    const [xs, ys] = key.split(',');
    allPoints.push({ key, x: Number(xs), y: Number(ys), uid });
  }
  for (const nl of flatDoc.netLabels) {
    const uid = ensureCoord(nl.x, nl.y);
    const k = ptKey(nl.x, nl.y);
    if (!allPoints.some((p) => p.key === k)) {
      allPoints.push({ key: k, x: Math.round(nl.x), y: Math.round(nl.y), uid });
    }
  }

  for (const seg of rawSegs) {
    const uA = coordUid.get(ptKey(seg.ax, seg.ay))!;
    for (const pt of allPoints) {
      if ((pt.x === seg.ax && pt.y === seg.ay) || (pt.x === seg.bx && pt.y === seg.by)) continue;
      if (pointOnOrthogonalSegment(pt.x, pt.y, seg.ax, seg.ay, seg.bx, seg.by)) {
        uf.union(uA, pt.uid);
      }
    }
  }

  // Union net labels sharing the same name (and GND/'0' to gndSentinel)
  const labelFirstUid = new Map<string, number>();
  for (const nl of flatDoc.netLabels) {
    const norm = nl.name.trim();
    if (!norm) continue;
    const uid = ensureCoord(nl.x, nl.y);
    if (norm.toUpperCase() === 'GND' || norm === '0') {
      uf.union(gndSentinel, uid);
      hasExplicitGround = true;
      continue;
    }
    const existing = labelFirstUid.get(norm);
    if (existing !== undefined) {
      uf.union(existing, uid);
    } else {
      labelFirstUid.set(norm, uid);
    }
  }

  // Union implicit ground references (powerRail creates an implicit GND-referenced rail,
  // and implicit-ground 74xx in functional mode have an internal GND reference)
  const hasPowerRail = flatDoc.components.some((c) => c.type === 'powerRail');
  const hasFunctional74xx = flatDoc.components.some(
    (c) => COMPONENT_CATALOG[c.type].category === 'digital74xx' && Number(c.params.dipMode ?? 0) !== 1
  );
  const hasGround = hasExplicitGround || hasPowerRail || hasFunctional74xx;

  // Assign dense node IDs (0 = GND)
  const gndRoot = uf.find(gndSentinel);
  const rootToNodeId = new Map<number, number>();
  rootToNodeId.set(gndRoot, 0);
  const nodeNames: string[] = ['GND'];

  const getNodeIdForRoot = (root: number): number => {
    let nid = rootToNodeId.get(root);
    if (nid === undefined) {
      nid = nodeNames.length;
      rootToNodeId.set(root, nid);
      nodeNames.push(`N${nid}`);
    }
    return nid;
  };

  // Name nodes cleanly from net labels first
  for (const nl of flatDoc.netLabels) {
    const norm = nl.name.trim();
    if (!norm || norm.toUpperCase() === 'GND' || norm === '0') continue;
    const uid = coordUid.get(ptKey(nl.x, nl.y))!;
    const nid = getNodeIdForRoot(uf.find(uid));
    if (nid > 0 && nodeNames[nid].startsWith('N')) {
      nodeNames[nid] = norm;
    }
  }

  // Map pins and coords
  const pinNodeMap = new Map<string, number>();
  const coordNodeMap = new Map<string, number>();
  const pinCountsAtCoord = new Map<string, number>();

  for (const [k, uid] of coordUid) {
    coordNodeMap.set(k, getNodeIdForRoot(uf.find(uid)));
  }

  for (const comp of flatDoc.components) {
    const list = compPins.get(comp.id) ?? [];
    for (const { pin, pos } of list) {
      const k = ptKey(pos.x, pos.y);
      const uid = coordUid.get(k)!;
      const nid = getNodeIdForRoot(uf.find(uid));
      pinNodeMap.set(`${comp.id}:${pin.id}`, nid);
      pinCountsAtCoord.set(k, (pinCountsAtCoord.get(k) ?? 0) + 1);
    }
  }

  const wireSegments: FlattenedWireSeg[] = rawSegs.map((s) => ({
    ...s,
    nodeId: coordNodeMap.get(ptKey(s.ax, s.ay)) ?? 0
  }));

  const nodeCount = nodeNames.length - 1;

  // === DC Connectivity & Floating Node Detection ===
  const dcAdj = new Map<number, Set<number>>();
  const addDcEdge = (a: number, b: number) => {
    if (a === b) return;
    if (!dcAdj.has(a)) dcAdj.set(a, new Set());
    if (!dcAdj.has(b)) dcAdj.set(b, new Set());
    dcAdj.get(a)!.add(b);
    dcAdj.get(b)!.add(a);
  };

  for (const comp of flatDoc.components) {
    if (comp.type === 'capacitor' || comp.type === 'polCapacitor' || comp.type === 'noConnect') {
      continue; // open at DC
    }
    const pins = compPins.get(comp.id) ?? [];
    // Power rails and GND-referenced sources tie directly to GND (0) at DC
    if (comp.type === 'powerRail' || comp.type === 'logicInput' || comp.type === 'clock') {
      const n = pinNodeMap.get(`${comp.id}:${pins[0].pin.id}`) ?? 0;
      addDcEdge(0, n);
      continue;
    }
    if (COMPONENT_CATALOG[comp.type].category === 'digital74xx' && Number(comp.params.dipMode ?? 0) !== 1) {
      for (const { pin } of pins) {
        const n = pinNodeMap.get(`${comp.id}:${pin.id}`) ?? 0;
        addDcEdge(0, n);
      }
      continue;
    }
    if (comp.type === 'opamp' || comp.type === 'comparator' || comp.type === 'ne555') {
      for (const { pin } of pins) {
        const n = pinNodeMap.get(`${comp.id}:${pin.id}`) ?? 0;
        addDcEdge(0, n);
      }
      continue;
    }
    if (comp.type === 'transformer' || comp.type === 'tline') {
      // Primary & secondary isolated at DC
      const n0 = pinNodeMap.get(`${comp.id}:${pins[0].pin.id}`) ?? 0;
      const n1 = pinNodeMap.get(`${comp.id}:${pins[1].pin.id}`) ?? 0;
      const n2 = pinNodeMap.get(`${comp.id}:${pins[2].pin.id}`) ?? 0;
      const n3 = pinNodeMap.get(`${comp.id}:${pins[3].pin.id}`) ?? 0;
      addDcEdge(n0, n1);
      addDcEdge(n2, n3);
      continue;
    }
    // General conductive coupling between all pins of the component
    for (let i = 1; i < pins.length; i++) {
      const na = pinNodeMap.get(`${comp.id}:${pins[0].pin.id}`) ?? 0;
      const nb = pinNodeMap.get(`${comp.id}:${pins[i].pin.id}`) ?? 0;
      addDcEdge(na, nb);
    }
  }

  const dcReachable = new Set<number>([0]);
  const q: number[] = [0];
  while (q.length > 0) {
    const cur = q.shift()!;
    const nbrs = dcAdj.get(cur);
    if (!nbrs) continue;
    for (const nxt of nbrs) {
      if (!dcReachable.has(nxt)) {
        dcReachable.add(nxt);
        q.push(nxt);
      }
    }
  }

  const bleedNodeIds: number[] = [];
  for (let nid = 1; nid <= nodeCount; nid++) {
    if (!dcReachable.has(nid)) {
      bleedNodeIds.push(nid);
    }
  }

  // === Connected-Component Island Partitioning ===
  const nodeComps = new Map<number, ComponentInstance[]>();
  for (const comp of flatDoc.components) {
    if (comp.type === 'ground' || comp.type === 'noConnect') continue;
    const pins = compPins.get(comp.id) ?? [];
    for (const { pin } of pins) {
      const nid = pinNodeMap.get(`${comp.id}:${pin.id}`) ?? 0;
      if (nid === 0) continue;
      let list = nodeComps.get(nid);
      if (!list) {
        list = [];
        nodeComps.set(nid, list);
      }
      if (!list.includes(comp)) list.push(comp);
    }
  }

  const visitedComps = new Set<string>();
  const islands: CompiledIsland[] = [];
  for (const comp of flatDoc.components) {
    if (comp.type === 'ground' || comp.type === 'noConnect') continue;
    if (visitedComps.has(comp.id)) continue;

    const compQueue: ComponentInstance[] = [comp];
    visitedComps.add(comp.id);
    const islandComps: ComponentInstance[] = [];
    const islandNodesSet = new Set<number>();

    while (compQueue.length > 0) {
      const cur = compQueue.shift()!;
      islandComps.push(cur);
      const pins = compPins.get(cur.id) ?? [];
      for (const { pin } of pins) {
        const nid = pinNodeMap.get(`${cur.id}:${pin.id}`) ?? 0;
        if (nid === 0) continue;
        islandNodesSet.add(nid);
        for (const nbr of nodeComps.get(nid) ?? []) {
          if (!visitedComps.has(nbr.id)) {
            visitedComps.add(nbr.id);
            compQueue.push(nbr);
          }
        }
      }
    }

    const globalNodeIds = Array.from(islandNodesSet).sort((a, b) => a - b);
    const localNodeMap = new Map<number, number>([[0, 0]]);
    globalNodeIds.forEach((gn, idx) => localNodeMap.set(gn, idx + 1));

    islands.push({
      id: islands.length,
      globalNodeIds,
      localNodeMap,
      components: islandComps
    });
  }

  // === ERC Diagnostics ===
  const ercDiagnostics: ErcDiagnostic[] = [];
  if (!hasExplicitGround && flatDoc.components.length > 0) {
    ercDiagnostics.push({
      severity: hasGround ? 'warning' : 'error',
      code: 'NO_GROUND',
      message: hasGround
        ? 'No explicit Ground (GND) symbol placed; using implicit rail reference.'
        : 'Circuit has no Ground (0V) reference node.'
    });
  }

  // Shorted ideal voltage source detection
  const idealVsEdges = new Map<string, ComponentInstance[]>();
  for (const comp of flatDoc.components) {
    if (comp.type !== 'dcVoltage' && comp.type !== 'acSource') continue;
    if (comp.type === 'acSource' && Number(comp.params.rOut ?? 0) > 0) continue;
    const pins = compPins.get(comp.id) ?? [];
    const na = pinNodeMap.get(`${comp.id}:${pins[0].pin.id}`) ?? 0;
    const nb = pinNodeMap.get(`${comp.id}:${pins[1].pin.id}`) ?? 0;
    if (na === nb) {
      ercDiagnostics.push({
        severity: 'error',
        code: 'SHORTED_SOURCE',
        message: `${comp.refDes} terminals are shorted together.`,
        componentId: comp.id,
        x: comp.x,
        y: comp.y
      });
      continue;
    }
    const edgeKey = na < nb ? `${na}:${nb}` : `${nb}:${na}`;
    const existing = idealVsEdges.get(edgeKey) ?? [];
    if (existing.length > 0) {
      ercDiagnostics.push({
        severity: 'error',
        code: 'SHORTED_SOURCE',
        message: `${comp.refDes} is wired directly in parallel with ${existing[0].refDes} (voltage source loop).`,
        componentId: comp.id,
        x: comp.x,
        y: comp.y
      });
    }
    existing.push(comp);
    idealVsEdges.set(edgeKey, existing);
  }

  // Floating node warnings
  if (bleedNodeIds.length > 0) {
    for (const nid of bleedNodeIds) {
      ercDiagnostics.push({
        severity: 'warning',
        code: 'FLOATING_NODE',
        message: `Node ${nodeNames[nid]} has no DC path to GND (auto-stabilized with 100 MΩ bleed).`
      });
    }
  }

  // Unconnected inputs & power pins
  const nodePinCount = new Map<number, number>();
  for (const nid of pinNodeMap.values()) {
    nodePinCount.set(nid, (nodePinCount.get(nid) ?? 0) + 1);
  }
  const labeledNodes = new Set<number>();
  for (const nl of flatDoc.netLabels) {
    const nid = coordNodeMap.get(ptKey(nl.x, nl.y));
    if (nid !== undefined) labeledNodes.add(nid);
  }

  for (const comp of flatDoc.components) {
    if (comp.type === 'ground' || comp.type === 'powerRail' || comp.type === 'noConnect') continue;
    const pins = compPins.get(comp.id) ?? [];
    for (const { pin, pos } of pins) {
      const nid = pinNodeMap.get(`${comp.id}:${pin.id}`) ?? 0;
      const k = ptKey(pos.x, pos.y);
      const countAtNode = nodePinCount.get(nid) ?? 0;
      const isConnected = countAtNode > 1 || nid === 0 || (pinCountsAtCoord.get(k) ?? 0) > 1 || labeledNodes.has(nid);
      if (!isConnected) {
        if (pin.direction === 'input') {
          ercDiagnostics.push({
            severity: 'warning',
            code: 'UNCONNECTED_INPUT',
            message: `${comp.refDes}.${pin.name} input pin is unconnected.`,
            componentId: comp.id,
            x: pos.x,
            y: pos.y
          });
        } else if (pin.direction === 'power' && Number(comp.params.dipMode ?? 0) === 1) {
          ercDiagnostics.push({
            severity: 'warning',
            code: 'UNCONNECTED_POWER',
            message: `${comp.refDes} DIP power pin ${pin.name} (#${pin.pinNumber}) is unconnected.`,
            componentId: comp.id,
            x: pos.x,
            y: pos.y
          });
        }
      }
    }
  }

  // === Topological KCL Wire Current Plan (Leaf-Peeling Tree) ===
  const wireKclPlan = buildWireKclPlan(wireSegments, flatDoc, compPins);

  const topologyKey = [
    flatDoc.components
      .map((c) => `${c.id}:${c.type}:${c.x}:${c.y}:${c.rotation}:${Number(c.params.dipMode ?? 0)}`)
      .join('|'),
    wireSegments.map((w) => `${w.ax},${w.ay}-${w.bx},${w.by}`).join('|'),
    flatDoc.netLabels.map((n) => `${n.name}@${n.x},${n.y}`).join('|')
  ].join('||');

  return {
    topologyKey,
    flatDoc,
    nodeCount,
    nodeNames,
    pinNodeMap,
    coordNodeMap,
    wireSegments,
    wireKclPlan,
    bleedNodeIds,
    islands,
    ercDiagnostics,
    hasGround
  };
}

function buildWireKclPlan(
  wireSegments: FlattenedWireSeg[],
  flatDoc: CircuitDocument,
  compPins: Map<string, Array<{ pin: PinDef; pos: Point }>>
): WireKclStep[] {
  const segAdj = new Map<string, number[]>();
  const pointPins = new Map<string, string[]>();

  for (let i = 0; i < wireSegments.length; i++) {
    const s = wireSegments[i];
    const ka = ptKey(s.ax, s.ay);
    const kb = ptKey(s.bx, s.by);
    if (!segAdj.has(ka)) segAdj.set(ka, []);
    if (!segAdj.has(kb)) segAdj.set(kb, []);
    segAdj.get(ka)!.push(i);
    segAdj.get(kb)!.push(i);
  }

  for (const comp of flatDoc.components) {
    for (const { pin, pos } of compPins.get(comp.id) ?? []) {
      const k = ptKey(pos.x, pos.y);
      if (!pointPins.has(k)) pointPins.set(k, []);
      pointPins.get(k)!.push(`${comp.id}:${pin.id}`);
    }
  }

  // Peel leaves iteratively so current flows from leaves toward trunk
  const remaining = new Set<number>(wireSegments.map((_, i) => i));
  const degree = new Map<string, number>();
  for (const [k, list] of segAdj) degree.set(k, list.length);

  const plan: WireKclStep[] = [];
  let progress = true;
  while (remaining.size > 0 && progress) {
    progress = false;
    for (const segIdx of Array.from(remaining)) {
      const s = wireSegments[segIdx];
      const ka = ptKey(s.ax, s.ay);
      const kb = ptKey(s.bx, s.by);
      const da = degree.get(ka) ?? 0;
      const db = degree.get(kb) ?? 0;
      if (da === 1 || db === 1) {
        const leafKey = da === 1 ? ka : kb;
        const otherKey = da === 1 ? kb : ka;
        const neighbors = (segAdj.get(leafKey) ?? []).filter((idx) => idx !== segIdx && !remaining.has(idx));
        plan.push({
          segIndex: segIdx,
          pointKey: leafKey,
          otherPointKey: otherKey,
          neighborSegIndices: neighbors,
          pinKeys: pointPins.get(leafKey) ?? []
        });
        remaining.delete(segIdx);
        degree.set(ka, da - 1);
        degree.set(kb, db - 1);
        progress = true;
      }
    }
  }

  // Any cyclic segments get best-effort KCL estimate
  for (const segIdx of remaining) {
    const s = wireSegments[segIdx];
    const ka = ptKey(s.ax, s.ay);
    const kb = ptKey(s.bx, s.by);
    plan.push({
      segIndex: segIdx,
      pointKey: ka,
      otherPointKey: kb,
      neighborSegIndices: [],
      pinKeys: pointPins.get(ka) ?? []
    });
  }

  return plan;
}

/**
 * Computes signed current flowing from (ax,ay) -> (bx,by) on every wire segment
 * via the precomputed leaf-peeling KCL plan.
 * Positive pinCurrent means current entering the component from the node;
 * therefore current leaving the component into the node is `-pinCurrent`.
 */
export function computeWireCurrents(
  compiled: CompiledCircuit,
  pinCurrents: Map<string, number>,
  outWireCurrents: Float64Array
): void {
  outWireCurrents.fill(0);
  const segs = compiled.wireSegments;
  const plan = compiled.wireKclPlan;

  for (let i = 0; i < plan.length; i++) {
    const step = plan[i];
    let currentOutOfLeaf = 0;
    for (const pk of step.pinKeys) {
      currentOutOfLeaf -= pinCurrents.get(pk) ?? 0;
    }
    for (const nIdx of step.neighborSegIndices) {
      const ns = segs[nIdx];
      const nka = ptKey(ns.ax, ns.ay);
      // If neighbor runs nka -> step.pointKey, positive current enters pointKey; else leaves
      const nVal = outWireCurrents[nIdx];
      currentOutOfLeaf += nka === step.pointKey ? -nVal : nVal;
    }

    const s = segs[step.segIndex];
    const ska = ptKey(s.ax, s.ay);
    // outWireCurrents[seg] is positive from ska -> skb
    outWireCurrents[step.segIndex] = ska === step.pointKey ? currentOutOfLeaf : -currentOutOfLeaf;
  }
}
