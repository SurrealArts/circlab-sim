import { getComponentBounds } from '../../canvas/symbols';
import { compileTopology } from '../compiler/topology';
import { getComponentPins, getPinWorldPos } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance, NetLabel, Point, ProbeDef, TuneSliderDef, WireSegment } from '../model/types';

function snap16(v: number): number {
  return Math.round(v / 16) * 16;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function nearestLedColor(r: number, g: number, b: number): 'red' | 'green' | 'yellow' | 'blue' | 'white' {
  if (r > 0.7 && g > 0.7 && b > 0.7) return 'white';
  if (b > r && b > g) return 'blue';
  if (r > 0.7 && g > 0.5 && b < 0.4) return 'yellow';
  if (g >= r && g >= b) return 'green';
  return 'red';
}

function mapFalstadWaveform(wf: number): 'sine' | 'square' | 'triangle' | 'saw' | 'pulse' | 'noise' {
  switch (wf) {
    case 2: return 'square';
    case 3: return 'triangle';
    case 4: return 'saw';
    case 5: return 'pulse';
    case 6: return 'noise';
    default: return 'sine';
  }
}

interface ParsedXmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: ParsedXmlNode[];
}

function parseAttrs(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1]] = unescapeXml(unescapeXml(m[2] ?? m[3] ?? ''));
  }
  return attrs;
}

/** Lightweight zero-dependency XML tree parser working identically in Node and Browser. */
function parseSimpleXml(xml: string): ParsedXmlNode | null {
  const stripped = xml.replace(/<!--[\s\S]*?-->/g, '').trim();
  const tagRe = /<\s*(\/?)\s*([A-Za-z_][\w:-]*)([^>]*?)\s*(\/?)\s*>/g;
  const stack: ParsedXmlNode[] = [];
  let root: ParsedXmlNode | null = null;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(stripped)) !== null) {
    const isClose = m[1] === '/';
    const tag = m[2];
    const attrStr = m[3] ?? '';
    const isSelfClose = m[4] === '/';

    if (isClose) {
      if (stack.length > 0 && stack[stack.length - 1].tag === tag) {
        stack.pop();
      }
      continue;
    }

    const node: ParsedXmlNode = { tag, attrs: parseAttrs(attrStr), children: [] };
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else if (!root) {
      root = node;
    }
    if (!isSelfClose) {
      stack.push(node);
    }
  }

  return root;
}

interface ElmRecord {
  compId?: string;
  netName?: string;
  pos?: Point;
}

interface ImportBuilder {
  comps: ComponentInstance[];
  wires: WireSegment[];
  netLabels: NetLabel[];
  probes: ProbeDef[];
  sliders: TuneSliderDef[];
  elmRecords: ElmRecord[];
  nextRef: (prefix: string) => string;
  nextId: (prefix: string) => string;
  outLabelIdx: number;
  srcNetIdx: number;
}

function createImportBuilder(): ImportBuilder {
  const refCounts = new Map<string, number>();
  let idSeq = 1;
  return {
    comps: [],
    wires: [],
    netLabels: [],
    probes: [],
    sliders: [],
    elmRecords: [],
    outLabelIdx: 1,
    srcNetIdx: 1,
    nextRef(prefix: string) {
      const n = (refCounts.get(prefix) ?? 0) + 1;
      refCounts.set(prefix, n);
      return `${prefix}${n}`;
    },
    nextId(prefix: string) {
      return `${prefix}_${idSeq++}`;
    }
  };
}

function bridgePinToCoord(b: ImportBuilder, comp: ComponentInstance, pinIdx: number, target: Point): void {
  const pins = getComponentPins(comp);
  const pin = pins[pinIdx];
  if (!pin) return;
  const wp = getPinWorldPos(comp, pin);
  if (wp.x !== target.x && wp.y !== target.y) {
    // Orthogonal L-bend keeps scaled Pin->Node bridges clean with zero diagonal clutter
    b.wires.push({ id: b.nextId('w'), points: [{ x: target.x, y: target.y }, { x: target.x, y: wp.y }, wp] });
  } else if (wp.x !== target.x || wp.y !== target.y) {
    b.wires.push({ id: b.nextId('w'), points: [{ x: target.x, y: target.y }, wp] });
  }
}

function addTwoPinAligned(
  b: ImportBuilder,
  comp: ComponentInstance,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): ComponentInstance {
  comp.x = snap16((x1 + x2) * 0.5);
  comp.y = snap16((y1 + y2) * 0.5);
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dx) >= Math.abs(dy)) comp.rotation = dx >= 0 ? 0 : 180;
  else comp.rotation = dy >= 0 ? 90 : 270;
  b.comps.push(comp);
  bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
  bridgePinToCoord(b, comp, 1, { x: x2, y: y2 });
  return comp;
}

function addThreePinBasis(
  _b: ImportBuilder,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  offset: number,
  swapTopBottom: boolean
): { pMinus: Point; pPlus: Point; pOut: Point; rot: 0 | 90 | 180 | 270; mirrorY: boolean; flipX: boolean } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dn = Math.max(1, Math.hypot(dx, dy));
  const dsign = dy === 0 ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
  // Upward perpendicular normal matching CircuitJS1 `calcLeads` / `interpPoint2`
  const nx = dy / dn;
  const ny = -dx / dn;
  const hs = (swapTopBottom ? -1 : 1) * offset * dsign;
  const pMinus = { x: snap16(x1 + hs * nx), y: snap16(y1 + hs * ny) };
  const pPlus = { x: snap16(x1 - hs * nx), y: snap16(y1 - hs * ny) };
  const pOut = { x: x2, y: y2 };

  let rot: 0 | 90 | 180 | 270 = 0;
  if (Math.abs(dx) >= Math.abs(dy)) rot = dx >= 0 ? 0 : 180;
  else rot = dy >= 0 ? 90 : 270;

  // In circlab unmirrored opamp (rot=0): vp (+) is top (dy=-16), vn (-) is bottom (dy=+16)
  // In Falstad right-facing without FLAG_SWAP: (-) is top, (+) is bottom -> mirrorY=true!
  const mirrorY = !swapTopBottom && rot === 0 ? true : (swapTopBottom && rot === 180 ? true : false);
  return { pMinus, pPlus, pOut, rot, mirrorY, flipX: false };
}

interface RawElement {
  code: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  flags: number;
  attrs: Record<string, string>;
  tokens: string[];
}

function hasComponentBodyOverlap(comps: ComponentInstance[]): boolean {
  const nonGnd = comps.filter((c) => c.type !== 'ground' && c.type !== 'noConnect' && c.type !== 'textNote');
  const boxes = nonGnd.map((c) => {
    const raw = getComponentBounds(c);
    const rot90 = c.rotation === 90 || c.rotation === 270;
    const w = (rot90 ? raw.h : raw.w) + 6;
    const h = (rot90 ? raw.w : raw.h) + 6;
    return { x1: c.x - w * 0.5, y1: c.y - h * 0.5, x2: c.x + w * 0.5, y2: c.y + h * 0.5 };
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1) {
        return true;
      }
    }
  }
  return false;
}

function ingestElement(b: ImportBuilder, el: RawElement, coordScale = 1): void {
  const { code, x1, y1, x2, y2, flags, attrs, tokens } = el;
  const getNum = (attrName: string, tokIdx: number, fallback: number): number => {
    if (attrs[attrName] !== undefined) {
      const v = Number(attrs[attrName]);
      if (Number.isFinite(v)) return v;
    }
    if (tokens[tokIdx] !== undefined) {
      const v = Number(tokens[tokIdx]);
      if (Number.isFinite(v)) return v;
    }
    return fallback;
  };
  const getStr = (attrName: string, tokIdx: number, fallback = ''): string => {
    if (attrs[attrName] !== undefined) return attrs[attrName];
    if (tokens[tokIdx] !== undefined) return tokens[tokIdx];
    return fallback;
  };

  let rec: ElmRecord = {};

  switch (code) {
    case 'w': {
      if (x1 !== x2 || y1 !== y2) {
        b.wires.push({ id: b.nextId('w'), points: [{ x: x1, y: y1 }, { x: x2, y: y2 }] });
      }
      rec = { pos: { x: x1, y: y1 } };
      break;
    }

    case 'g': {
      const comp: ComponentInstance = {
        id: b.nextId('gnd'),
        refDes: b.nextRef('GND'),
        type: 'ground',
        x: x1,
        y: y1 + 16,
        rotation: 0,
        params: {}
      };
      b.comps.push(comp);
      rec = { compId: comp.id, netName: 'GND', pos: { x: x1, y: y1 } };
      break;
    }

    case 'r': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('r'), refDes: b.nextRef('R'), type: 'resistor', x: 0, y: 0, rotation: 0, params: { resistance: getNum('r', 0, 1000) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'c': {
      const c = addTwoPinAligned(
        b,
        {
          id: b.nextId('c'),
          refDes: b.nextRef('C'),
          type: 'capacitor',
          x: 0,
          y: 0,
          rotation: 0,
          params: {
            capacitance: getNum('c', 0, 1e-6),
            initialV: getNum('iv', 2, 0),
            esr: getNum('sr', 3, 0)
          }
        },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '209':
    case 'pc': {
      const c = addTwoPinAligned(
        b,
        {
          id: b.nextId('pc'),
          refDes: b.nextRef('C'),
          type: 'polCapacitor',
          x: 0,
          y: 0,
          rotation: 0,
          params: { capacitance: getNum('c', 0, 100e-6), esr: getNum('sr', 2, 0.1), initialV: getNum('iv', 1, 0) }
        },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'l': {
      const c = addTwoPinAligned(
        b,
        {
          id: b.nextId('l'),
          refDes: b.nextRef('L'),
          type: 'inductor',
          x: 0,
          y: 0,
          rotation: 0,
          params: { inductance: getNum('l', 0, 1), rSeries: getNum('sr', 3, 0.01) }
        },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'T':
    case 'Transformer': {
      // CircuitJS1 TransformerElm: 4-post coupled inductor; f&4=REVERSE, f&8=VERTICAL, f&16=FLIP
      const isVert = (flags & 8) !== 0;
      const flip = (flags & 16) ? -1 : 1;
      const polarity = (flags & 4) ? -1 : 1;
      const p2 = isVert ? { x: x1, y: y2 } : { x: x2, y: y1 };
      const defaultW = isVert ? -Math.max(32, Math.abs(x2 - x1) / coordScale) : Math.max(32, Math.abs(y2 - y1) / coordScale);
      const wiAttr = attrs.wi !== undefined ? Number(attrs.wi) : NaN;
      const width = (Number.isFinite(wiAttr) && wiAttr !== 0 ? wiAttr : defaultW) * coordScale;

      const dx = p2.x - x1;
      const dy = p2.y - y1;
      const dn = Math.max(1, Math.hypot(dx, dy));
      const dsign = dy === 0 ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
      const g = -dsign * width * flip;
      const pt0 = { x: x1, y: y1 };
      const pt1 = { x: p2.x, y: p2.y };
      const pt2 = { x: snap16(x1 + (dy * g) / dn), y: snap16(y1 - (dx * g) / dn) };
      const pt3 = { x: snap16(p2.x + (dy * g) / dn), y: snap16(p2.y - (dx * g) / dn) };

      const l1 = Math.max(1e-9, getNum('in', 0, 4));
      const ratio = Math.max(0.01, getNum('ra', 1, 1));
      const l2 = l1 * ratio * ratio;
      const kAbs = Math.min(0.9999, Math.max(0.01, Math.abs(getNum('co', 4, 0.999))));
      const comp: ComponentInstance = {
        id: b.nextId('tx'),
        refDes: b.nextRef('T'),
        type: 'transformer',
        x: snap16((pt0.x + pt3.x) * 0.5),
        y: snap16((pt0.y + pt3.y) * 0.5),
        rotation: isVert ? 90 : 0,
        params: { l1, l2, coupling: polarity * kAbs }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, pt0);
      bridgePinToCoord(b, comp, 1, pt2);
      bridgePinToCoord(b, comp, 2, pt1);
      bridgePinToCoord(b, comp, 3, pt3);
      rec = { compId: comp.id, pos: pt0 };
      break;
    }

    case 'd': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('d'), refDes: b.nextRef('D'), type: 'diode', x: 0, y: 0, rotation: 0, params: { is: 2.52e-9, n: 1.752, rs: 0.568 } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'z': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('z'), refDes: b.nextRef('DZ'), type: 'zener', x: 0, y: 0, rotation: 0, params: { bv: getNum('zvoltage', 0, 5.1) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '162':
    case 'LED': {
      const r = getNum('cr', 0, 1);
      const g = getNum('cg', 1, 0);
      const bl = getNum('cb', 2, 0);
      const color = nearestLedColor(r, g, bl);
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('led'), refDes: b.nextRef('D'), type: 'led', x: 0, y: 0, rotation: 0, params: { color, maxCurrent: Math.max(0.02, getNum('mbc', 3, 0.035)) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 's': {
      const pRaw = getStr('p', 0, '0').toLowerCase();
      const isOpen = pRaw === 'true' || pRaw === '1';
      const closed = isOpen ? 0 : 1;
      const mom = getStr('mm', 1, 'false').toLowerCase() === 'true';
      const comp: ComponentInstance = mom
        ? { id: b.nextId('pb'), refDes: b.nextRef('PB'), type: 'pushbutton', x: 0, y: 0, rotation: 0, params: { pressed: closed } }
        : { id: b.nextId('sw'), refDes: b.nextRef('SW'), type: 'spst', x: 0, y: 0, rotation: 0, params: { closed } };
      const c = addTwoPinAligned(b, comp, x1, y1, x2, y2);
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'S': {
      const pRaw = getStr('p', 0, '0').toLowerCase();
      const pos = pRaw === 'true' || pRaw === '1' ? 1 : 0;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dn = Math.max(1, Math.hypot(dx, dy));
      const dsign = dy === 0 ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
      const nx = dy / dn;
      const ny = -dx / dn;
      const hs = 16 * coordScale * dsign * ((flags & 8) ? -1 : 1);
      const pT0 = { x: snap16(x2 + hs * nx), y: snap16(y2 + hs * ny) };
      const pT1 = { x: snap16(x2 - hs * nx), y: snap16(y2 - hs * ny) };
      const rot: 0 | 90 | 180 | 270 = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 0 : 180) : (dy >= 0 ? 90 : 270);
      const comp: ComponentInstance = {
        id: b.nextId('spdt'),
        refDes: b.nextRef('SW'),
        type: 'spdt',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: rot,
        params: { position: pos }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      bridgePinToCoord(b, comp, 1, pT0);
      bridgePinToCoord(b, comp, 2, pT1);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'v': {
      // 2-post source: (-)=(x1,y1), (+)=(x2,y2)
      const wf = getNum('wf', 0, 0);
      const freq = getNum('fr', 1, 40);
      const maxv = getNum('maxv', 2, 5);
      const bias = getNum('bias', 3, 0);
      const phaseDeg = (getNum('phaseShift', 4, 0) * 180) / Math.PI + ((flags & 2) ? 90 : 0);
      const duty = getNum('dutyCycle', 5, 0.5);
      const isAc = wf !== 0;

      const comp: ComponentInstance = isAc
        ? {
            id: b.nextId('v'),
            refDes: b.nextRef('V'),
            type: 'acSource',
            x: snap16((x1 + x2) * 0.5),
            y: snap16((y1 + y2) * 0.5),
            rotation: 0,
            params: { waveform: mapFalstadWaveform(wf), amplitude: maxv, freq, dcOffset: bias, phaseDeg, duty, acMag: 1 }
          }
        : {
            id: b.nextId('v'),
            refDes: b.nextRef('V'),
            type: 'dcVoltage',
            x: snap16((x1 + x2) * 0.5),
            y: snap16((y1 + y2) * 0.5),
            rotation: 0,
            params: { voltage: maxv + bias }
          };

      if (Math.abs(y2 - y1) >= Math.abs(x2 - x1)) comp.rotation = y2 < y1 ? 0 : 180;
      else comp.rotation = x2 > x1 ? 90 : 270;

      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x2, y: y2 }); // '+'
      bridgePinToCoord(b, comp, 1, { x: x1, y: y1 }); // '-'

      const netName = `VIN${b.srcNetIdx++}`;
      rec = { compId: comp.id, netName, pos: { x: x2, y: y2 } };
      break;
    }

    case 'R': {
      // 1-post ONLY at (x1, y1)! Never wire (x2, y2).
      const wf = getNum('wf', 0, 0);
      const freq = getNum('fr', 1, 40);
      const maxv = getNum('maxv', 2, 5);
      const bias = getNum('bias', 3, 0);
      const duty = getNum('dutyCycle', 5, 0.5);

      if (wf === 0) {
        const vTotal = maxv + bias;
        const railName = Math.abs(vTotal - 5) < 1e-6 ? 'VCC' : `${vTotal}V`;
        const comp: ComponentInstance = {
          id: b.nextId('pwr'),
          refDes: b.nextRef('PWR'),
          type: 'powerRail',
          x: x1,
          y: y1 - 16, // pin is at (0, +16)
          rotation: 0,
          params: { voltage: vTotal, name: railName }
        };
        b.comps.push(comp);
        rec = { compId: comp.id, netName: railName, pos: { x: x1, y: y1 } };
      } else if (wf === 2 && (flags & 1)) {
        const comp: ComponentInstance = {
          id: b.nextId('clk'),
          refDes: b.nextRef('CLK'),
          type: 'clock',
          x: x1 - 16,
          y: y1, // pin at (+16, 0)
          rotation: 0,
          params: { freq, vHigh: maxv + bias, vLow: bias - maxv, duty }
        };
        b.comps.push(comp);
        const netName = `CLK_${comp.refDes}`;
        rec = { compId: comp.id, netName, pos: { x: x1, y: y1 } };
      } else {
        const comp: ComponentInstance = {
          id: b.nextId('vac'),
          refDes: b.nextRef('V'),
          type: 'acSource',
          x: x1,
          y: y1 + 32,
          rotation: 0,
          params: { waveform: mapFalstadWaveform(wf), amplitude: maxv, freq, dcOffset: bias, duty, acMag: 1 }
        };
        const gnd: ComponentInstance = {
          id: b.nextId('gnd'),
          refDes: b.nextRef('GND'),
          type: 'ground',
          x: x1,
          y: y1 + 80,
          rotation: 0,
          params: {}
        };
        b.comps.push(comp, gnd);
        const netName = `VIN${b.srcNetIdx++}`;
        rec = { compId: comp.id, netName, pos: { x: x1, y: y1 } };
      }
      break;
    }

    case 'i': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('i'), refDes: b.nextRef('I'), type: 'currentSource', x: 0, y: 0, rotation: 0, params: { current: getNum('c', 0, 0.01) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'a': {
      // CircuitJS1 Op-Amp: f&1=FLAG_SWAP, f&2=FLAG_SMALL (8px vs 16px)
      const opH = ((flags & 2) ? 8 : 16) * coordScale;
      const swap = (flags & 1) !== 0;
      const geom = addThreePinBasis(b, x1, y1, x2, y2, opH, swap);
      const ma = getNum('ma', 0, 15);
      const mi = getNum('mi', 1, -15);
      const ga = getNum('ga', 2, 100000);
      const gbw = getNum('gbw', 3, 1e10);
      const comp: ComponentInstance = {
        id: b.nextId('opamp'),
        refDes: b.nextRef('U'),
        type: 'opamp',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: geom.rot,
        mirrorY: geom.mirrorY,
        params: {
          ideal: gbw >= 1e9 ? 1 : 0,
          aol: ga,
          gbw: gbw >= 1e9 ? 3e6 : gbw,
          slewRate: 13e6,
          vPlus: ma,
          vMinus: mi
        }
      };
      b.comps.push(comp);
      // circlab pins: 0=vp (+), 1=vn (-), 2=out
      bridgePinToCoord(b, comp, 0, geom.pPlus);
      bridgePinToCoord(b, comp, 1, geom.pMinus);
      bridgePinToCoord(b, comp, 2, geom.pOut);
      rec = { compId: comp.id, pos: geom.pOut };
      break;
    }

    case 't': {
      const pn = getNum('pn', 0, 1);
      const isPnp = pn < 0;
      const bf = Math.max(10, getNum('be', 3, 100));
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dn = Math.max(1, Math.hypot(dx, dy));
      const dsign = dy === 0 ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
      const hs2 = 16 * coordScale * dsign * ((flags & 1) ? -1 : 1) * (isPnp ? -1 : 1);
      const nx = dy / dn;
      const ny = -dx / dn;
      const pC = { x: snap16(x2 + hs2 * nx), y: snap16(y2 + hs2 * ny) };
      const pE = { x: snap16(x2 - hs2 * nx), y: snap16(y2 - hs2 * ny) };
      const rot: 0 | 90 | 180 | 270 = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 0 : 180) : (dy >= 0 ? 90 : 270);
      const comp: ComponentInstance = {
        id: b.nextId('q'),
        refDes: b.nextRef('Q'),
        type: isPnp ? 'pnp' : 'npn',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: rot,
        params: { bf }
      };
      b.comps.push(comp);
      // npn pins: [B, C, E]; pnp pins: [B, E, C]
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      bridgePinToCoord(b, comp, isPnp ? 2 : 1, pC);
      bridgePinToCoord(b, comp, isPnp ? 1 : 2, pE);
      rec = { compId: comp.id, pos: pC };
      break;
    }

    case 'f':
    case 'j': {
      const isP = (flags & 1) !== 0;
      const type = code === 'j' ? (isP ? 'pjfet' : 'njfet') : isP ? 'pmos' : 'nmos';
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dn = Math.max(1, Math.hypot(dx, dy));
      const dsign = dy === 0 ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
      const hs2 = 16 * coordScale * dsign * ((flags & 8) ? -1 : 1);
      const nx = dy / dn;
      const ny = -dx / dn;
      const pTop = { x: snap16(x2 + hs2 * nx), y: snap16(y2 + hs2 * ny) };
      const pBot = { x: snap16(x2 - hs2 * nx), y: snap16(y2 - hs2 * ny) };
      const rot: 0 | 90 | 180 | 270 = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 0 : 180) : (dy >= 0 ? 90 : 270);
      const vt = getNum('vt', 0, code === 'j' ? -1.8 : isP ? -2.2 : 2.1);
      const beta = getNum('be', 1, code === 'j' ? 1.3e-3 : 0.35);
      const comp: ComponentInstance = {
        id: b.nextId('m'),
        refDes: b.nextRef(code === 'j' ? 'J' : 'M'),
        type,
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: rot,
        params: code === 'j' ? { vto: vt, beta } : { vth: vt, kp: beta }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      bridgePinToCoord(b, comp, 1, pTop);
      bridgePinToCoord(b, comp, 2, pBot);
      rec = { compId: comp.id, pos: pTop };
      break;
    }

    case 'O': {
      // 1-post voltage output marker at (x1, y1)
      const netName = b.outLabelIdx === 1 ? 'OUT' : `OUT${b.outLabelIdx}`;
      b.outLabelIdx++;
      b.netLabels.push({ id: b.nextId('nl'), name: netName, x: x1, y: y1 });
      rec = { netName, pos: { x: x1, y: y1 } };
      break;
    }

    case '207':
    case 'ln': {
      const name = (getStr('te', 0, 'NET') || 'NET').trim();
      b.netLabels.push({ id: b.nextId('nl'), name, x: x1, y: y1 });
      rec = { netName: name, pos: { x: x1, y: y1 } };
      break;
    }

    case 'p': {
      const nA = `PRB_${b.outLabelIdx}P`;
      const nB = `PRB_${b.outLabelIdx}N`;
      b.outLabelIdx++;
      b.netLabels.push(
        { id: b.nextId('nl'), name: nA, x: x1, y: y1 },
        { id: b.nextId('nl'), name: nB, x: x2, y: y2 }
      );
      if (b.probes.length < 4) {
        const ch = (b.probes.length + 1) as 1 | 2 | 3 | 4;
        b.probes.push({ id: b.nextId('pr'), channel: ch, kind: 'diff', targetA: nA, targetB: nB, label: getStr('lb', 3, `V(${nA},${nB})`) });
      }
      rec = { netName: nA, pos: { x: x1, y: y1 } };
      break;
    }

    case '174':
    case 'pt': {
      const ma = getNum('ma', 0, 10000);
      const po = getNum('po', 1, 0.5);
      const comp: ComponentInstance = {
        id: b.nextId('pot'),
        refDes: b.nextRef('RV'),
        type: 'potentiometer',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: Math.abs(x2 - x1) >= Math.abs(y2 - y1) ? 0 : 90,
        params: { resistance: ma, position: po }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      bridgePinToCoord(b, comp, 1, { x: x2, y: y2 });
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '181':
    case 'Lamp': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('la'), refDes: b.nextRef('LA'), type: 'lamp', x: 0, y: 0, rotation: 0, params: { nomPower: getNum('np', 1, 1.2), nomVoltage: getNum('nv', 2, 12) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '404':
    case 'Fuse': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('f'), refDes: b.nextRef('F'), type: 'fuse', x: 0, y: 0, rotation: 0, params: { ratingA: getNum('ma', 0, 0.5), resistance: getNum('r', 1, 0.05) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '374':
    case 'LDR': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('ldr'), refDes: b.nextRef('LDR'), type: 'ldr', x: 0, y: 0, rotation: 0, params: { lux: 300 } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '350':
    case 'ThermistorNTC': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('ntc'), refDes: b.nextRef('TH'), type: 'ntc', x: 0, y: 0, rotation: 0, params: { tempC: 25 } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '412':
    case 'cr': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('xtal'), refDes: b.nextRef('Y'), type: 'crystal', x: 0, y: 0, rotation: 0, params: { freq: getNum('fr', 0, 4e6) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'L': {
      const pRaw = getStr('p', 0, 'false').toLowerCase();
      const state = pRaw === 'true' || pRaw === '1' ? 1 : 0;
      const comp: ComponentInstance = {
        id: b.nextId('in'),
        refDes: b.nextRef('IN'),
        type: 'logicInput',
        x: x1 - 16,
        y: y1,
        rotation: 0,
        params: { state, vHigh: getNum('hi', 2, 5), vLow: getNum('lo', 3, 0) }
      };
      b.comps.push(comp);
      const netName = `IN_${comp.refDes}`;
      b.netLabels.push({ id: b.nextId('nl'), name: netName, x: x1, y: y1 });
      rec = { compId: comp.id, netName, pos: { x: x1, y: y1 } };
      break;
    }

    case 'M': {
      const comp: ComponentInstance = {
        id: b.nextId('out'),
        refDes: b.nextRef('OUT'),
        type: 'logicOutput',
        x: x1 + 16,
        y: y1,
        rotation: 0,
        params: { vThresh: getNum('th', 0, 2.5) }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'I': {
      const comp: ComponentInstance = {
        id: b.nextId('not'),
        refDes: b.nextRef('U'),
        type: 'gateNot',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: Math.abs(x2 - x1) >= Math.abs(y2 - y1) ? (x2 >= x1 ? 0 : 180) : (y2 >= y1 ? 90 : 270),
        params: { family: '74HC', tpd: 10e-9 }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      bridgePinToCoord(b, comp, 1, { x: x2, y: y2 });
      rec = { compId: comp.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '183':
    case 'InvertingSchmitt': {
      const comp: ComponentInstance = {
        id: b.nextId('sch'),
        refDes: b.nextRef('U'),
        type: 'schmittInv',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { family: '74HC', vtPlus: getNum('ut', 0, 2.9), vtMinus: getNum('lt', 1, 1.9) }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      bridgePinToCoord(b, comp, 1, { x: x2, y: y2 });
      rec = { compId: comp.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '150': case 'And':
    case '151': case 'Nand':
    case '152': case 'Or':
    case '153': case 'Nor':
    case '154': case 'Xor':
    case '431': case 'Xnor': {
      const gMap: Record<string, ComponentInstance['type']> = {
        '150': 'gateAnd', And: 'gateAnd',
        '151': 'gateNand', Nand: 'gateNand',
        '152': 'gateOr', Or: 'gateOr',
        '153': 'gateNor', Nor: 'gateNor',
        '154': 'gateXor', Xor: 'gateXor',
        '431': 'gateXnor', Xnor: 'gateXnor'
      };
      const comp: ComponentInstance = {
        id: b.nextId('g'),
        refDes: b.nextRef('U'),
        type: gMap[code],
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { family: '74HC', tpd: 10e-9 }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 2, { x: x2, y: y2 });
      rec = { compId: comp.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '211':
    case 'aout': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('spk'), refDes: b.nextRef('LS'), type: 'speaker', x: 0, y: 0, rotation: 0, params: { impedance: 8 } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '401':
    case 'Comparator': {
      const opH = (flags & 2) ? 8 : 16;
      const geom = addThreePinBasis(b, x1, y1, x2, y2, opH, (flags & 1) !== 0);
      const comp: ComponentInstance = {
        id: b.nextId('cmp'),
        refDes: b.nextRef('U'),
        type: 'comparator',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: geom.rot,
        mirrorY: geom.mirrorY,
        params: { vHigh: 5, vLow: 0, gain: 2e5, openCollector: 1 }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, geom.pPlus);
      bridgePinToCoord(b, comp, 1, geom.pMinus);
      bridgePinToCoord(b, comp, 2, geom.pOut);
      rec = { compId: comp.id, pos: geom.pOut };
      break;
    }

    case '165':
    case 'Timer': {
      const comp: ComponentInstance = {
        id: b.nextId('u555'),
        refDes: b.nextRef('U'),
        type: 'ne555',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { rOut: 25 }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '400':
    case 'dar':
    case 'Darlington': {
      const isPnp = getNum('pn', 0, 1) < 0;
      const comp: ComponentInstance = {
        id: b.nextId('dq'),
        refDes: b.nextRef('Q'),
        type: isPnp ? 'darlingtonPnp' : 'darlingtonNpn',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { bf: Math.max(100, getNum('be', 3, 10000)) }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      rec = { compId: comp.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '177':
    case 'SCR': {
      const comp: ComponentInstance = {
        id: b.nextId('scr'),
        refDes: b.nextRef('D'),
        type: 'scr',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { iTrigger: getNum('tr', 0, 1e-3), iHold: getNum('ih', 1, 5e-3) }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      bridgePinToCoord(b, comp, 1, { x: x2, y: y2 });
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '203':
    case 'Diac': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('diac'), refDes: b.nextRef('D'), type: 'diac', x: 0, y: 0, rotation: 0, params: { vbo: getNum('vb', 0, 32) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '206':
    case 'Triac': {
      const comp: ComponentInstance = {
        id: b.nextId('tri'),
        refDes: b.nextRef('Q'),
        type: 'triac',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { iTrigger: getNum('tr', 0, 5e-3), iHold: getNum('ih', 1, 10e-3) }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x1, y: y1 });
      bridgePinToCoord(b, comp, 1, { x: x2, y: y2 });
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '176':
    case 'Varactor': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('vcap'), refDes: b.nextRef('D'), type: 'varactor', x: 0, y: 0, rotation: 0, params: { cjo: getNum('cj', 0, 50e-12) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '175':
    case 'TunnelDiode': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('td'), refDes: b.nextRef('D'), type: 'tunnelDiode', x: 0, y: 0, rotation: 0, params: { ip: getNum('ip', 0, 5e-3) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '173':
    case 'Triode': {
      const comp: ComponentInstance = {
        id: b.nextId('triode'),
        refDes: b.nextRef('V'),
        type: 'triode',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { mu: getNum('mu', 0, 100), kg: getNum('kg', 1, 2e-4) }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 1, { x: x1, y: y1 });
      rec = { compId: comp.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '407':
    case 'Optocoupler': {
      const comp: ComponentInstance = {
        id: b.nextId('opto'),
        refDes: b.nextRef('U'),
        type: 'optocoupler',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { ctr: getNum('ctr', 0, 0.8) }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '158':
    case 'VCO': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('vco'), refDes: b.nextRef('U'), type: 'vco', x: 0, y: 0, rotation: 0, params: { f0: getNum('f0', 0, 1000), kv: getNum('kv', 1, 500) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '182':
    case 'Schmitt': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('schn'), refDes: b.nextRef('U'), type: 'schmittNonInv', x: 0, y: 0, rotation: 0, params: { vtPlus: getNum('ut', 0, 2.9), vtMinus: getNum('lt', 1, 1.9) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '180':
    case 'TriState': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('3st'), refDes: b.nextRef('U'), type: 'tristate', x: 0, y: 0, rotation: 0, params: { vHigh: 5, vThresh: 2 } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '402':
    case 'OTA': {
      const comp: ComponentInstance = {
        id: b.nextId('ota'),
        refDes: b.nextRef('U'),
        type: 'ota',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { iBias: getNum('ib', 0, 200e-6), rOut: 1e6 }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 3, { x: x2, y: y2 });
      rec = { compId: comp.id, pos: { x: x2, y: y2 } };
      break;
    }

    case 'Gyrator': {
      const comp: ComponentInstance = {
        id: b.nextId('gyr'),
        refDes: b.nextRef('G'),
        type: 'gyrator',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { resistance: getNum('r', 0, 1000) }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'm':
    case 'mr':
    case 'Memristor': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('mem'), refDes: b.nextRef('M'), type: 'memristor', x: 0, y: 0, rotation: 0, params: { rOn: getNum('rn', 0, 100), rOff: getNum('rf', 1, 16000) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '187':
    case 'SparkGap': {
      const rOn = getNum('on', 0, getNum('rn', 0, 10));
      const rOff = getNum('of', 1, 1e9);
      const vBreak = getNum('br', 2, getNum('vb', 2, 1000));
      const iHold = getNum('ho', 3, 10e-3);
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('sg'), refDes: b.nextRef('SG'), type: 'sparkGap', x: 0, y: 0, rotation: 0, params: { vBreak, rOn, rOff, iHold } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '169':
    case 'tt':
    case 'TappedTransformer': {
      const flip = (flags & 1) ? -1 : 1;
      const hs = 32 * coordScale * flip;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dn = Math.max(1, Math.hypot(dx, dy));
      const dsign = dy === 0 ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
      const ox = (g: number) => snap16((dy * g) / dn * dsign);
      const oy = (g: number) => snap16(-(dx * g) / dn * dsign);
      const p0 = { x: x1, y: y1 };
      const p1 = { x: x1 + ox(-hs * 2), y: y1 + oy(-hs * 2) };
      const p2 = { x: x2, y: y2 };
      const p3 = { x: x2 + ox(-hs), y: y2 + oy(-hs) };
      const p4 = { x: x2 + ox(-hs * 2), y: y2 + oy(-hs * 2) };
      const l1 = Math.max(1e-9, getNum('in', 0, getNum('l', 0, 4)));
      const turnsRatio = Math.max(0.05, getNum('ra', 1, 1));
      const coupling = Math.min(0.9999, Math.max(0.01, getNum('co', 5, getNum('k', 2, 0.99))));
      const comp: ComponentInstance = {
        id: b.nextId('txct'),
        refDes: b.nextRef('T'),
        type: 'tappedTransformer',
        x: snap16((p0.x + p4.x) * 0.5),
        y: snap16((p0.y + p4.y) * 0.5),
        rotation: 0,
        params: { l1, turnsRatio, coupling }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, p0);
      bridgePinToCoord(b, comp, 1, p1);
      bridgePinToCoord(b, comp, 2, p2);
      bridgePinToCoord(b, comp, 3, p3);
      bridgePinToCoord(b, comp, 4, p4);
      rec = { compId: comp.id, pos: p0 };
      break;
    }

    case '406':
    case 'CustomTransformer': {
      const l1 = Math.max(1e-9, getNum('in', 0, getNum('l', 0, 0.1)));
      const comp: ComponentInstance = {
        id: b.nextId('tx3w'),
        refDes: b.nextRef('T'),
        type: 'customTransformer',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { l1, ratio1: getNum('r1', 1, 1), ratio2: getNum('r2', 2, 0.5), coupling: getNum('co', 3, 0.999) }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '200':
    case 'AM':
    case 'AMSource':
    case '201':
    case 'FM':
    case 'FMSource': {
      const isFm = code === '201' || code === 'FM' || code === 'FMSource';
      const comp: ComponentInstance = {
        id: b.nextId('modv'),
        refDes: b.nextRef('V'),
        type: isFm ? 'fmSource' : 'amSource',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: { amplitude: getNum('maxv', 2, 5), carrierFreq: getNum('fc', 0, 10000), modFreq: getNum('fm', 1, 1000) }
      };
      b.comps.push(comp);
      bridgePinToCoord(b, comp, 0, { x: x2, y: y2 });
      bridgePinToCoord(b, comp, 1, { x: x1, y: y1 });
      rec = { compId: comp.id, pos: { x: x2, y: y2 } };
      break;
    }

    case '170':
    case 'sw':
    case 'Sweep': {
      const c = addTwoPinAligned(
        b,
        {
          id: b.nextId('swp'),
          refDes: b.nextRef('V'),
          type: 'sweepSource',
          x: 0,
          y: 0,
          rotation: 0,
          params: {
            fStart: getNum('min', 0, 100),
            fStop: getNum('max', 1, 10000),
            sweepTime: Math.max(1e-4, getNum('sw', 2, 0.02)),
            amplitude: getNum('v', 3, 5),
            logSweep: (flags & 1) ? 1 : 0,
            acMag: 1
          }
        },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x2, y: y2 } };
      break;
    }

    case 'Noise': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('noi'), refDes: b.nextRef('VN'), type: 'noiseSource', x: 0, y: 0, rotation: 0, params: { amplitude: getNum('maxv', 0, 1), dcOffset: getNum('bias', 1, 0) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x2, y: y2 } };
      break;
    }

    case 'A':
    case 'Antenna': {
      const comp: ComponentInstance = {
        id: b.nextId('ant'),
        refDes: b.nextRef('ANT'),
        type: 'antenna',
        x: x1,
        y: y1 - 16,
        rotation: 0,
        params: { amplitude: getNum('maxv', 2, 2), carrierFreq: getNum('fr', 1, 10000), modFreq: 400, modDepth: 0.7 }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '172':
    case 'VarRail': {
      const mn = getNum('mn', 0, 0);
      const mx = getNum('mx', 1, 5);
      const cur = (mn + mx) * 0.5;
      const comp: ComponentInstance = {
        id: b.nextId('pwr'),
        refDes: b.nextRef('PWR'),
        type: 'powerRail',
        x: x1,
        y: y1 - 16,
        rotation: 0,
        params: { voltage: cur, name: getStr('lb', 2, 'VVAR') || 'VVAR' }
      };
      b.comps.push(comp);
      b.sliders.push({
        id: b.nextId('sl'),
        componentId: comp.id,
        paramKey: 'voltage',
        label: String(comp.params.name),
        min: mn,
        max: mx > mn ? mx : mn + 5
      });
      rec = { compId: comp.id, netName: String(comp.params.name), pos: { x: x1, y: y1 } };
      break;
    }

    case '408':
    case 'StopTrigger': {
      const comp: ComponentInstance = {
        id: b.nextId('trig'),
        refDes: b.nextRef('TRIG'),
        type: 'stopTrigger',
        x: x1 + 16,
        y: y1,
        rotation: 0,
        params: { threshold: getNum('tv', 0, 2.5), edge: 'rising' }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '368':
    case 'TestPoint': {
      const comp: ComponentInstance = {
        id: b.nextId('tp'),
        refDes: b.nextRef('TP'),
        type: 'testPoint',
        x: x1,
        y: y1 - 16,
        rotation: 0,
        params: { label: getStr('lb', 0, 'TP') || 'TP' }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '415':
    case 'DCMotor': {
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('mot'), refDes: b.nextRef('M'), type: 'dcMotor', x: 0, y: 0, rotation: 0, params: { rArm: getNum('r', 0, 2), ke: getNum('ke', 1, 0.05) } },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '409':
    case 'Voltmeter':
    case '370':
    case 'Ammeter':
    case '216':
    case 'OhmMeter': {
      const mType =
        code === '370' || code === 'Ammeter' ? 'ammeter' :
        code === '216' || code === 'OhmMeter' ? 'ohmmeter' : 'voltmeter';
      const c = addTwoPinAligned(
        b,
        { id: b.nextId('mtr'), refDes: b.nextRef(mType === 'ammeter' ? 'AM' : mType === 'ohmmeter' ? 'OM' : 'VM'), type: mType, x: 0, y: 0, rotation: 0, params: {} },
        x1, y1, x2, y2
      );
      rec = { compId: c.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '420':
    case 'Wattmeter': {
      const comp: ComponentInstance = {
        id: b.nextId('wm'),
        refDes: b.nextRef('WM'),
        type: 'wattmeter',
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: {}
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case 'x':
    case 'Text': {
      const comp: ComponentInstance = {
        id: b.nextId('txt'),
        refDes: b.nextRef('TXT'),
        type: 'textNote',
        x: x1,
        y: y1,
        rotation: 0,
        params: { text: getStr('te', 1, 'Note'), fontSize: getNum('si', 0, 13) }
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    case '166': case 'DAC':
    case '167': case 'ADC':
    case '161': case 'PhaseComp':
    case '194': case 'Monostable':
    case '184': case 'mux': case 'Multiplexer':
    case '185': case 'dmux': case 'DeMultiplexer':
    case '432': case 'AnalogMux':
    case '155': case 'DFlipFlop':
    case '156': case 'JKFlipFlop':
    case '157': case 'ssd': case 'SevenSeg':
    case '159': case 'as': case 'AnalogSwitch':
    case '160': case 'as2': case 'AnalogSwitch2':
    case '171': case 'tl': case 'TransLine':
    case '178': case 'rl': case 'Relay':
    case '414': case 'TimeDelayRelay':
    case '429': case 'dpdt': case 'DPDTSwitch':
    case '430': case 'CrossSwitch':
    case '416': case 'MBBSwitch':
    case '427': case 'ThreePhaseMotor':
    case '417': case 'Unijunction':
    case '179': case 'CC2':
    case 'nor': case 'NortonAmp':
    case '422': case 'DelayBuffer':
    case '188': case 'SeqGen':
    case '189': case 'SipoShift':
    case '164': case 'ctr': case '421': case 'ctr2': case 'Counter': case 'Counter2':
    case '197': case 'SevenSegDecoder':
    case '419': case 'dd': case 'DecimalDisplay':
    case '212': case 'VCVS':
    case '213': case 'VCCS':
    case '214': case 'CCVS':
    case '215': case 'CCCS':
    case '193': case 'TFlipFlop':
    case '168': case 'Latch':
    case '195': case 'HalfAdder':
    case '196': case 'FullAdder':
    case '163': case 'DecadeElm': case 'RingCounter':
    case '186': case 'PisoShift':
    case '405': case '410': case 'LEDArray':
    case '413': case 'SRAM':
    case '436': case 'ROM':
    case '208': case 'cl': case '403': case 'CustomLogic': {
      const icMap: Record<string, ComponentInstance['type']> = {
        '166': 'dac', DAC: 'dac',
        '167': 'adc', ADC: 'adc',
        '161': 'phaseComp', PhaseComp: 'phaseComp',
        '194': 'monostable', Monostable: 'monostable',
        '184': 'mux4', mux: 'mux4', Multiplexer: 'mux4',
        '185': 'demux4', dmux: 'demux4', DeMultiplexer: 'demux4',
        '432': 'analogMux', AnalogMux: 'analogMux',
        '155': 'dff', DFlipFlop: 'dff',
        '156': 'jkff', JKFlipFlop: 'jkff',
        '157': 'sevenSeg', ssd: 'sevenSeg', SevenSeg: 'sevenSeg',
        '159': 'analogSwitch', as: 'analogSwitch', AnalogSwitch: 'analogSwitch',
        '160': 'analogSwitch2', as2: 'analogSwitch2', AnalogSwitch2: 'analogSwitch2',
        '171': 'tline', tl: 'tline', TransLine: 'tline',
        '178': 'relay', rl: 'relay', Relay: 'relay',
        '414': 'timeDelayRelay', TimeDelayRelay: 'timeDelayRelay',
        '429': 'dpdt', dpdt: 'dpdt', DPDTSwitch: 'dpdt',
        '430': 'crossSwitch', CrossSwitch: 'crossSwitch',
        '416': 'mbbSwitch', MBBSwitch: 'mbbSwitch',
        '427': 'threePhaseMotor', ThreePhaseMotor: 'threePhaseMotor',
        '417': 'ujt', Unijunction: 'ujt',
        '179': 'cc2', CC2: 'cc2',
        nor: 'nortonAmp', NortonAmp: 'nortonAmp',
        '422': 'delayBuffer', DelayBuffer: 'delayBuffer',
        '188': 'seqGen', SeqGen: 'seqGen',
        '189': 'sipoShift', SipoShift: 'sipoShift',
        '164': 'binCounter', ctr: 'binCounter', '421': 'binCounter', ctr2: 'binCounter', Counter: 'binCounter', Counter2: 'binCounter',
        '197': 'sevenSegDecoder', SevenSegDecoder: 'sevenSegDecoder',
        '419': 'decimalDisplay', dd: 'decimalDisplay', DecimalDisplay: 'decimalDisplay',
        '212': 'vcvs', VCVS: 'vcvs',
        '213': 'vccs', VCCS: 'vccs',
        '214': 'ccvs', CCVS: 'ccvs',
        '215': 'cccs', CCCS: 'cccs',
        '193': 'tff', TFlipFlop: 'tff',
        '168': 'srLatch', Latch: 'srLatch',
        '195': 'halfAdder', HalfAdder: 'halfAdder',
        '196': 'fullAdder', FullAdder: 'fullAdder',
        '163': 'counter4017', DecadeElm: 'counter4017', RingCounter: 'counter4017',
        '186': 'pisoShift', PisoShift: 'pisoShift',
        '405': 'ledMatrix', '410': 'ledMatrix', LEDArray: 'ledMatrix',
        '413': 'sram16x4', SRAM: 'sram16x4',
        '436': 'rom16x4', ROM: 'rom16x4',
        '208': 'customLogic', cl: 'customLogic', '403': 'customLogic', CustomLogic: 'customLogic'
      };
      const tType = icMap[code];
      const extraParams: Record<string, number | string> =
        tType === 'delayBuffer' ? { delay: getNum('dt', 0, 50e-6), vThresh: 2.5, vHigh: 5 } :
        tType === 'tline' ? { z0: getNum('im', 1, 50), delay: getNum('de', 0, 5e-9) } :
        { family: '74HC' };
      const comp: ComponentInstance = {
        id: b.nextId('ic'),
        refDes: b.nextRef('U'),
        type: tType,
        x: snap16((x1 + x2) * 0.5),
        y: snap16((y1 + y2) * 0.5),
        rotation: 0,
        params: extraParams
      };
      b.comps.push(comp);
      rec = { compId: comp.id, pos: { x: x1, y: y1 } };
      break;
    }

    default:
      rec = { pos: { x: x1, y: y1 } };
      break;
  }

  b.elmRecords.push(rec);
}

function addScopeFromIndex(b: ImportBuilder, elmIdx: number, isCurrent: boolean, customLabel?: string): void {
  if (b.probes.length >= 4) return;
  const rec = b.elmRecords[elmIdx];
  if (!rec) return;
  const ch = (b.probes.length + 1) as 1 | 2 | 3 | 4;

  if (isCurrent && rec.compId) {
    if (b.probes.some((p) => p.kind === 'current' && p.targetA === rec.compId)) return;
    b.probes.push({
      id: b.nextId('pr'),
      channel: ch,
      kind: 'current',
      targetA: rec.compId,
      label: customLabel || `I(${rec.compId})`
    });
    return;
  }

  if (rec.netName) {
    if (b.probes.some((p) => p.kind === 'voltage' && p.targetA === rec.netName)) return;
    if (rec.pos && !b.netLabels.some((nl) => nl.name === rec.netName)) {
      b.netLabels.push({ id: b.nextId('nl'), name: rec.netName, x: rec.pos.x, y: rec.pos.y });
    }
    b.probes.push({
      id: b.nextId('pr'),
      channel: ch,
      kind: 'voltage',
      targetA: rec.netName,
      label: customLabel || `V(${rec.netName})`
    });
    return;
  }

  if (rec.pos) {
    const netName = `SCOPE${ch}`;
    b.netLabels.push({ id: b.nextId('nl'), name: netName, x: rec.pos.x, y: rec.pos.y });
    rec.netName = netName;
    b.probes.push({
      id: b.nextId('pr'),
      channel: ch,
      kind: 'voltage',
      targetA: netName,
      label: customLabel || `V(${netName})`
    });
  }
}

const SKIP_XML_TAGS = new Set(['dm', 'tm', 'mm', 'rlm', 'clm', 'plm', 'ccm', 'o', 'adj', 'h']);

function importFalstadXmlPass(root: ParsedXmlNode, coordScale: 1 | 2): CircuitDocument {
  const b = createImportBuilder();
  const ts = Number(root.attrs.ts);
  const metaScopes: ParsedXmlNode[] = [];
  const metaAdjs: ParsedXmlNode[] = [];

  for (const child of root.children) {
    if (child.tag === 'o') {
      metaScopes.push(child);
      continue;
    }
    if (child.tag === 'adj') {
      metaAdjs.push(child);
      continue;
    }
    if (SKIP_XML_TAGS.has(child.tag)) continue;

    const coords = (child.attrs.x ?? '0 0 0 0').trim().split(/\s+/).map((v) => snap16((Number(v) || 0) * coordScale));
    const [x1 = 0, y1 = 0, x2 = x1, y2 = y1] = coords;
    const flags = Number(child.attrs.f ?? 0) || 0;
    ingestElement(b, {
      code: child.tag,
      x1,
      y1,
      x2,
      y2,
      flags,
      attrs: child.attrs,
      tokens: []
    }, coordScale);
  }

  for (const sc of metaScopes) {
    const en = Number(sc.attrs.en ?? sc.attrs.e);
    if (!Number.isFinite(en)) continue;
    const plotNode = sc.children.find((ch) => ch.tag === 'p');
    const isCurrent = Number(plotNode?.attrs.v ?? 0) === 3;
    const overrideElm = plotNode?.attrs.e !== undefined ? Number(plotNode.attrs.e) : en;
    addScopeFromIndex(b, overrideElm, isCurrent, sc.attrs.lb);
  }

  for (const adj of metaAdjs) {
    const elmIdx = Number(adj.attrs.e);
    const rec = b.elmRecords[elmIdx];
    const comp = rec?.compId ? b.comps.find((c) => c.id === rec.compId) : undefined;
    if (!comp) continue;
    const key =
      comp.type === 'resistor' ? 'resistance' :
      comp.type === 'capacitor' || comp.type === 'polCapacitor' ? 'capacitance' :
      comp.type === 'inductor' ? 'inductance' : null;
    if (!key) continue;
    const mn = Number(adj.attrs.mn);
    const mx = Number(adj.attrs.mx);
    if (Number.isFinite(mn) && Number.isFinite(mx) && mx > mn) {
      b.sliders.push({
        id: b.nextId('sl'),
        componentId: comp.id,
        paramKey: key,
        label: adj.attrs.st || `${comp.refDes}.${key}`,
        min: mn,
        max: mx
      });
    }
  }

  return {
    version: 1,
    title: 'Imported Falstad XML Circuit',
    components: b.comps,
    wires: b.wires,
    netLabels: b.netLabels,
    probes: b.probes,
    sliders: b.sliders,
    params: {},
    directives: [],
    subcircuits: [],
    analysis: Number.isFinite(ts) && ts > 0 ? { tranMaxStep: ts } : undefined
  };
}

function importFalstadXml(xmlText: string): CircuitDocument {
  const root = parseSimpleXml(xmlText);
  if (!root || root.tag !== 'cir') {
    throw new Error('Invalid Falstad XML: missing <cir> root element.');
  }
  const pass1 = importFalstadXmlPass(root, 1);
  if (hasComponentBodyOverlap(pass1.components)) {
    return importFalstadXmlPass(root, 2);
  }
  return pass1;
}

function importFalstadTextPass(lines: string[], coordScale: 1 | 2): CircuitDocument {
  const b = createImportBuilder();
  const pendingScopes: Array<{ elmIdx: number; isCurrent: boolean }> = [];

  for (const line of lines) {
    if (line.startsWith('$') || line.startsWith('h ') || line.startsWith('34 ') || line.startsWith('32 ')) continue;
    if (line.startsWith('o ')) {
      const tok = line.split(/\s+/);
      const elmIdx = Number(tok[1]);
      const val = Number(tok[3] ?? 0);
      if (Number.isFinite(elmIdx)) pendingScopes.push({ elmIdx, isCurrent: val === 3 });
      continue;
    }

    const tok = line.split(/\s+/);
    if (tok.length < 6) continue;
    const code = tok[0];
    const x1 = snap16((Number(tok[1]) || 0) * coordScale);
    const y1 = snap16((Number(tok[2]) || 0) * coordScale);
    const x2 = snap16((Number(tok[3]) || 0) * coordScale);
    const y2 = snap16((Number(tok[4]) || 0) * coordScale);
    const flags = Number(tok[5]) || 0;
    ingestElement(b, {
      code,
      x1,
      y1,
      x2,
      y2,
      flags,
      attrs: {},
      tokens: tok.slice(6)
    }, coordScale);
  }

  for (const s of pendingScopes) {
    addScopeFromIndex(b, s.elmIdx, s.isCurrent);
  }

  return {
    version: 1,
    title: 'Imported Falstad Circuit',
    components: b.comps,
    wires: b.wires,
    netLabels: b.netLabels,
    probes: b.probes,
    sliders: b.sliders,
    params: {},
    directives: [],
    subcircuits: []
  };
}

/**
 * Unified Falstad importer supporting both modern XML/HTML `<cir>...</cir>` exports
 * and classic `$ 1 ...` text circuit dumps.
 */
export function importFalstad(text: string): CircuitDocument {
  const trimmed = text.trim();
  if (trimmed.startsWith('<')) {
    return importFalstadXml(trimmed);
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const pass1 = importFalstadTextPass(lines, 1);
  if (hasComponentBodyOverlap(pass1.components)) {
    return importFalstadTextPass(lines, 2);
  }
  return pass1;
}

export const importFalstadText = importFalstad;

interface SerializedElm {
  xml: string;
  txt: string;
  compId?: string;
}

function serializeDocumentElements(doc: CircuitDocument): SerializedElm[] {
  const out: SerializedElm[] = [];

  for (const w of doc.wires) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i];
      const b = w.points[i + 1];
      if (a.x === b.x && a.y === b.y) continue;
      out.push({
        xml: `  <w x="${a.x} ${a.y} ${b.x} ${b.y}" f="0"/>`,
        txt: `w ${a.x} ${a.y} ${b.x} ${b.y} 0`
      });
    }
  }

  for (const c of doc.components) {
    const pins = getComponentPins(c, doc);
    const wp = pins.map((p) => getPinWorldPos(c, p));
    const p0 = wp[0] ?? { x: c.x, y: c.y };
    const p1 = wp[1] ?? { x: c.x + 32, y: c.y };

    switch (c.type) {
      case 'ground':
        out.push({ xml: `  <g x="${p0.x} ${p0.y} ${p0.x} ${p0.y + 32}" f="0"/>`, txt: `g ${p0.x} ${p0.y} ${p0.x} ${p0.y + 32} 0`, compId: c.id });
        break;
      case 'resistor': {
        const r = Number(c.params.resistance ?? 1000);
        out.push({ xml: `  <r x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" r="${r}"/>`, txt: `r ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${r}`, compId: c.id });
        break;
      }
      case 'capacitor': {
        const cap = Number(c.params.capacitance ?? 1e-6);
        const iv = Number(c.params.initialV ?? 0);
        out.push({ xml: `  <c x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" c="${cap}" iv="${iv}"/>`, txt: `c ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${cap} ${iv}`, compId: c.id });
        break;
      }
      case 'inductor': {
        const ind = Number(c.params.inductance ?? 1e-3);
        out.push({ xml: `  <l x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" l="${ind}" ic="0"/>`, txt: `l ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${ind} 0`, compId: c.id });
        break;
      }
      case 'transformer': {
        const p2 = wp[2] ?? { x: c.x + 32, y: c.y - 16 };
        const l1 = Math.max(1e-9, Number(c.params.l1 ?? 0.1));
        const l2 = Math.max(1e-9, Number(c.params.l2 ?? 0.1));
        const ratio = Math.sqrt(l2 / l1);
        const k = Number(c.params.coupling ?? 0.999);
        const fl = k < 0 ? 4 : 0;
        const wi = Math.max(32, Math.abs(p1.y - p0.y));
        out.push({
          xml: `  <T x="${p0.x} ${p0.y} ${p2.x} ${p2.y}" f="${fl}" in="${l1}" ra="${ratio}" co="${Math.abs(k)}" wi="${wi}"/>`,
          txt: `T ${p0.x} ${p0.y} ${p2.x} ${p2.y} ${fl} ${l1} ${ratio} 0 0 ${Math.abs(k)}`,
          compId: c.id
        });
        break;
      }
      case 'diode':
        out.push({ xml: `  <d x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="2" mo="default"/>`, txt: `d ${p0.x} ${p0.y} ${p1.x} ${p1.y} 2 default`, compId: c.id });
        break;
      case 'dcVoltage':
      case 'battery': {
        const v = Number(c.params.voltage ?? 5);
        // CircuitJS puts (-) at x1,y1 and (+) at x2,y2!
        out.push({ xml: `  <v x="${p1.x} ${p1.y} ${p0.x} ${p0.y}" f="0" wf="0" maxv="${v}"/>`, txt: `v ${p1.x} ${p1.y} ${p0.x} ${p0.y} 0 0 40 ${v} 0 0 0.5`, compId: c.id });
        break;
      }
      case 'acSource': {
        const amp = Number(c.params.amplitude ?? 5);
        const fr = Number(c.params.freq ?? 1000);
        const bias = Number(c.params.dcOffset ?? 0);
        const wfStr = String(c.params.waveform ?? 'sine');
        const wf = wfStr === 'square' ? 2 : wfStr === 'triangle' ? 3 : wfStr === 'saw' ? 4 : wfStr === 'pulse' ? 5 : wfStr === 'noise' ? 6 : 1;
        out.push({
          xml: `  <v x="${p1.x} ${p1.y} ${p0.x} ${p0.y}" f="0" wf="${wf}" fr="${fr}" maxv="${amp}" bias="${bias}"/>`,
          txt: `v ${p1.x} ${p1.y} ${p0.x} ${p0.y} 0 ${wf} ${fr} ${amp} ${bias} 0 0.5`,
          compId: c.id
        });
        break;
      }
      case 'powerRail': {
        const v = Number(c.params.voltage ?? 5);
        out.push({ xml: `  <R x="${p0.x} ${p0.y} ${p0.x} ${p0.y - 32}" f="0" wf="0" maxv="${v}"/>`, txt: `R ${p0.x} ${p0.y} ${p0.x} ${p0.y - 32} 0 0 40 ${v} 0 0 0.5`, compId: c.id });
        break;
      }
      case 'spst': {
        const pos = Number(c.params.closed ?? 1) === 1 ? 0 : 1;
        out.push({ xml: `  <s x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" p="${pos}"/>`, txt: `s ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${pos} false`, compId: c.id });
        break;
      }
      case 'pushbutton': {
        const pos = Number(c.params.pressed ?? 0) === 1 ? 0 : 1;
        out.push({ xml: `  <s x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" p="${pos}" mm="true"/>`, txt: `s ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${pos} true`, compId: c.id });
        break;
      }
      case 'spdt': {
        const p2 = wp[2] ?? { x: c.x + 32, y: c.y + 16 };
        const midX = Math.round((p1.x + p2.x) * 0.5);
        const midY = Math.round((p1.y + p2.y) * 0.5);
        const pos = Number(c.params.position ?? 0) === 1 ? 1 : 0;
        out.push({ xml: `  <S x="${p0.x} ${p0.y} ${midX} ${midY}" f="0" p="${pos}"/>`, txt: `S ${p0.x} ${p0.y} ${midX} ${midY} 0 ${pos} false`, compId: c.id });
        break;
      }
      case 'led': {
        const col = String(c.params.color ?? 'red');
        const rgb =
          col === 'green' ? [0, 1, 0] :
          col === 'blue' ? [0, 0, 1] :
          col === 'yellow' ? [1, 1, 0] :
          col === 'white' ? [1, 1, 1] : [1, 0, 0];
        const mbc = Number(c.params.maxCurrent ?? 0.035);
        out.push({
          xml: `  <LED x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" cr="${rgb[0]}" cg="${rgb[1]}" cb="${rgb[2]}" mbc="${mbc}"/>`,
          txt: `162 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 2 ${rgb[0]} ${rgb[1]} ${rgb[2]} ${mbc}`,
          compId: c.id
        });
        break;
      }
      case 'zener': {
        const bv = Number(c.params.bv ?? 5.1);
        out.push({
          xml: `  <z x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" zvoltage="${bv}"/>`,
          txt: `z ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${bv}`,
          compId: c.id
        });
        break;
      }
      case 'potentiometer': {
        const ma = Number(c.params.resistance ?? 10000);
        const po = Number(c.params.position ?? 0.5);
        out.push({
          xml: `  <pt x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" ma="${ma}" po="${po}"/>`,
          txt: `174 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${ma} ${po}`,
          compId: c.id
        });
        break;
      }
      case 'speaker': {
        out.push({
          xml: `  <aout x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`,
          txt: `211 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`,
          compId: c.id
        });
        break;
      }
      case 'clock': {
        const fr = Number(c.params.freq ?? 1000);
        const vh = Number(c.params.vHigh ?? 5);
        const vl = Number(c.params.vLow ?? 0);
        const maxv = (vh - vl) * 0.5;
        const bias = (vh + vl) * 0.5;
        out.push({
          xml: `  <R x="${p0.x} ${p0.y} ${p0.x} ${p0.y - 32}" f="0" wf="2" fr="${fr}" maxv="${maxv}" bias="${bias}"/>`,
          txt: `R ${p0.x} ${p0.y} ${p0.x} ${p0.y - 32} 0 2 ${fr} ${maxv} ${bias} 0 0.5`,
          compId: c.id
        });
        break;
      }
      case 'logicInput': {
        const st = Number(c.params.state ?? 0) === 1;
        out.push({
          xml: `  <L x="${p0.x} ${p0.y} ${p0.x - 32} ${p0.y}" f="0" p="${st ? 'true' : 'false'}"/>`,
          txt: `L ${p0.x} ${p0.y} ${p0.x - 32} ${p0.y} 0 ${st ? 'true' : 'false'} false 5 0`,
          compId: c.id
        });
        break;
      }
      case 'logicOutput': {
        const th = Number(c.params.vThresh ?? 2.5);
        out.push({
          xml: `  <M x="${p0.x} ${p0.y} ${p0.x + 32} ${p0.y}" f="0" th="${th}"/>`,
          txt: `M ${p0.x} ${p0.y} ${p0.x + 32} ${p0.y} 0 ${th}`,
          compId: c.id
        });
        break;
      }
      case 'npn':
      case 'pnp': {
        const isPnp = c.type === 'pnp';
        const p2 = wp[2] ?? { x: c.x + 16, y: c.y + 32 };
        const midX = Math.round((p1.x + p2.x) * 0.5);
        const midY = Math.round((p1.y + p2.y) * 0.5);
        const pn = isPnp ? -1 : 1;
        const be = Number(c.params.bf ?? 100);
        out.push({
          xml: `  <t x="${p0.x} ${p0.y} ${midX} ${midY}" f="0" pn="${pn}" be="${be}"/>`,
          txt: `t ${p0.x} ${p0.y} ${midX} ${midY} 0 ${pn} 0 0 ${be}`,
          compId: c.id
        });
        break;
      }
      case 'nmos':
      case 'pmos':
      case 'njfet':
      case 'pjfet': {
        const p2 = wp[2] ?? { x: c.x + 16, y: c.y + 32 };
        const midX = Math.round((p1.x + p2.x) * 0.5);
        const midY = Math.round((p1.y + p2.y) * 0.5);
        const tag = c.type === 'njfet' || c.type === 'pjfet' ? 'j' : 'f';
        const fl = c.type === 'pmos' || c.type === 'pjfet' ? 1 : 0;
        const vt = Number(c.params.vth ?? c.params.vto ?? 2);
        const be = Number(c.params.kp ?? c.params.beta ?? 0.35);
        out.push({
          xml: `  <${tag} x="${p0.x} ${p0.y} ${midX} ${midY}" f="${fl}" vt="${vt}" be="${be}"/>`,
          txt: `${tag} ${p0.x} ${p0.y} ${midX} ${midY} ${fl} ${vt} ${be}`,
          compId: c.id
        });
        break;
      }
      case 'darlingtonNpn':
      case 'darlingtonPnp':
        out.push({ xml: `  <Darlington x="${c.x - 32} ${c.y} ${c.x + 16} ${c.y}" f="0" pn="${c.type === 'darlingtonPnp' ? -1 : 1}"/>`, txt: `400 ${c.x - 32} ${c.y} ${c.x + 16} ${c.y} 0 ${c.type === 'darlingtonPnp' ? -1 : 1}`, compId: c.id });
        break;
      case 'scr':
        out.push({ xml: `  <SCR x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `177 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'diac':
        out.push({ xml: `  <Diac x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" vb="${c.params.vbo ?? 32}"/>`, txt: `203 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${c.params.vbo ?? 32}`, compId: c.id });
        break;
      case 'triac':
        out.push({ xml: `  <Triac x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `206 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'varactor':
        out.push({ xml: `  <Varactor x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" cj="${c.params.cjo ?? 50e-12}"/>`, txt: `176 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${c.params.cjo ?? 50e-12}`, compId: c.id });
        break;
      case 'tunnelDiode':
        out.push({ xml: `  <TunnelDiode x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `175 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'triode':
        out.push({ xml: `  <Triode x="${p1.x} ${p1.y} ${c.x + 16} ${c.y}" f="0" mu="${c.params.mu ?? 100}"/>`, txt: `173 ${p1.x} ${p1.y} ${c.x + 16} ${c.y} 0 ${c.params.mu ?? 100}`, compId: c.id });
        break;
      case 'optocoupler':
        out.push({ xml: `  <Optocoupler x="${c.x - 32} ${c.y} ${c.x + 32} ${c.y}" f="0" ctr="${c.params.ctr ?? 0.8}"/>`, txt: `407 ${c.x - 32} ${c.y} ${c.x + 32} ${c.y} 0 ${c.params.ctr ?? 0.8}`, compId: c.id });
        break;
      case 'vco':
        out.push({ xml: `  <VCO x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" f0="${c.params.f0 ?? 1000}" kv="${c.params.kv ?? 500}"/>`, txt: `158 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${c.params.f0 ?? 1000}`, compId: c.id });
        break;
      case 'schmittNonInv':
        out.push({ xml: `  <Schmitt x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `182 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'tristate':
        out.push({ xml: `  <TriState x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `180 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'ota':
        out.push({ xml: `  <OTA x="${c.x - 32} ${c.y} ${c.x + 32} ${c.y}" f="0"/>`, txt: `402 ${c.x - 32} ${c.y} ${c.x + 32} ${c.y} 0`, compId: c.id });
        break;
      case 'gyrator':
        out.push({ xml: `  <Gyrator x="${c.x - 32} ${c.y} ${c.x + 32} ${c.y}" f="0" r="${c.params.resistance ?? 1000}"/>`, txt: `169 ${c.x - 32} ${c.y} ${c.x + 32} ${c.y} 0 ${c.params.resistance ?? 1000}`, compId: c.id });
        break;
      case 'memristor':
        out.push({ xml: `  <Memristor x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" rn="${c.params.rOn ?? 100}" rf="${c.params.rOff ?? 16000}"/>`, txt: `mr ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${c.params.rOn ?? 100} ${c.params.rOff ?? 16000}`, compId: c.id });
        break;
      case 'sparkGap': {
        const on = Number(c.params.rOn ?? 10);
        const off = Number(c.params.rOff ?? 1e9);
        const br = Number(c.params.vBreak ?? 1000);
        const ho = Number(c.params.iHold ?? 10e-3);
        out.push({ xml: `  <SparkGap x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" on="${on}" of="${off}" br="${br}" ho="${ho}"/>`, txt: `187 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${on} ${off} ${br} ${ho}`, compId: c.id });
        break;
      }
      case 'tappedTransformer':
        out.push({ xml: `  <tt x="${c.x - 32} ${c.y} ${c.x + 32} ${c.y}" f="0" in="${c.params.l1 ?? 0.1}" ra="${c.params.turnsRatio ?? 1}" co="${c.params.coupling ?? 0.999}"/>`, txt: `169 ${c.x - 32} ${c.y} ${c.x + 32} ${c.y} 0 ${c.params.l1 ?? 0.1} ${c.params.turnsRatio ?? 1} 0 0 0 ${c.params.coupling ?? 0.999}`, compId: c.id });
        break;
      case 'customTransformer':
        out.push({ xml: `  <CustomTransformer x="${c.x - 32} ${c.y} ${c.x + 32} ${c.y}" f="0" in="${c.params.l1 ?? 0.1}"/>`, txt: `406 ${c.x - 32} ${c.y} ${c.x + 32} ${c.y} 0 ${c.params.l1 ?? 0.1}`, compId: c.id });
        break;
      case 'amSource':
        out.push({ xml: `  <AMSource x="${p1.x} ${p1.y} ${p0.x} ${p0.y}" f="0" maxv="${c.params.amplitude ?? 5}" fc="${c.params.carrierFreq ?? 10000}" fm="${c.params.modFreq ?? 1000}"/>`, txt: `200 ${p1.x} ${p1.y} ${p0.x} ${p0.y} 0 ${c.params.carrierFreq ?? 10000} ${c.params.modFreq ?? 1000} ${c.params.amplitude ?? 5}`, compId: c.id });
        break;
      case 'fmSource':
        out.push({ xml: `  <FMSource x="${p1.x} ${p1.y} ${p0.x} ${p0.y}" f="0" maxv="${c.params.amplitude ?? 5}" fc="${c.params.carrierFreq ?? 10000}" fm="${c.params.modFreq ?? 1000}"/>`, txt: `201 ${p1.x} ${p1.y} ${p0.x} ${p0.y} 0 ${c.params.carrierFreq ?? 10000} ${c.params.modFreq ?? 1000} ${c.params.amplitude ?? 5}`, compId: c.id });
        break;
      case 'sweepSource':
        out.push({ xml: `  <sw x="${p1.x} ${p1.y} ${p0.x} ${p0.y}" f="1" min="${c.params.fStart ?? 100}" max="${c.params.fStop ?? 10000}" sw="${c.params.sweepTime ?? 0.02}" v="${c.params.amplitude ?? 5}"/>`, txt: `170 ${p1.x} ${p1.y} ${p0.x} ${p0.y} 1 ${c.params.fStart ?? 100} ${c.params.fStop ?? 10000} ${c.params.sweepTime ?? 0.02} ${c.params.amplitude ?? 5}`, compId: c.id });
        break;
      case 'noiseSource':
        out.push({ xml: `  <Noise x="${p1.x} ${p1.y} ${p0.x} ${p0.y}" f="0" maxv="${c.params.amplitude ?? 1}" bias="${c.params.dcOffset ?? 0}"/>`, txt: `Noise ${p1.x} ${p1.y} ${p0.x} ${p0.y} 0 ${c.params.amplitude ?? 1}`, compId: c.id });
        break;
      case 'antenna':
        out.push({ xml: `  <A x="${p0.x} ${p0.y} ${p0.x} ${p0.y - 32}" f="0" fr="${c.params.carrierFreq ?? 10000}" maxv="${c.params.amplitude ?? 2}"/>`, txt: `A ${p0.x} ${p0.y} ${p0.x} ${p0.y - 32} 0`, compId: c.id });
        break;
      case 'stopTrigger':
        out.push({ xml: `  <StopTrigger x="${p0.x} ${p0.y} ${p0.x + 32} ${p0.y}" f="0" tv="${c.params.threshold ?? 2.5}"/>`, txt: `408 ${p0.x} ${p0.y} ${p0.x + 32} ${p0.y} 0 ${c.params.threshold ?? 2.5}`, compId: c.id });
        break;
      case 'testPoint':
        out.push({ xml: `  <TestPoint x="${p0.x} ${p0.y} ${p0.x} ${p0.y - 32}" f="0" lb="${escapeXml(String(c.params.label ?? 'TP'))}"/>`, txt: `368 ${p0.x} ${p0.y} ${p0.x} ${p0.y - 32} 0`, compId: c.id });
        break;
      case 'dcMotor':
        out.push({ xml: `  <DCMotor x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0" r="${c.params.rArm ?? 2}"/>`, txt: `415 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0 ${c.params.rArm ?? 2}`, compId: c.id });
        break;
      case 'voltmeter':
        out.push({ xml: `  <Voltmeter x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `409 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'ammeter':
        out.push({ xml: `  <Ammeter x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `370 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'ohmmeter':
        out.push({ xml: `  <OhmMeter x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `216 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'wattmeter':
        out.push({ xml: `  <Wattmeter x="${c.x - 32} ${c.y} ${c.x + 32} ${c.y}" f="0"/>`, txt: `420 ${c.x - 32} ${c.y} ${c.x + 32} ${c.y} 0`, compId: c.id });
        break;
      case 'textNote':
        out.push({ xml: `  <Text x="${c.x} ${c.y} ${c.x + 32} ${c.y}" f="0" te="${escapeXml(String(c.params.text ?? 'Note'))}"/>`, txt: `x ${c.x} ${c.y} ${c.x + 32} ${c.y} 0 ${c.params.fontSize ?? 13} ${c.params.text ?? 'Note'}`, compId: c.id });
        break;
      case 'dac':
      case 'adc':
      case 'phaseComp':
      case 'monostable':
      case 'analogMux':
      case 'tff':
      case 'srLatch':
      case 'halfAdder':
      case 'fullAdder':
      case 'counter4017':
      case 'pisoShift':
      case 'ledMatrix':
      case 'sram16x4':
      case 'rom16x4':
      case 'customLogic':
      case 'dff':
      case 'jkff':
      case 'sevenSeg':
      case 'analogSwitch':
      case 'analogSwitch2':
      case 'tline':
      case 'relay':
      case 'timeDelayRelay':
      case 'dpdt':
      case 'crossSwitch':
      case 'mbbSwitch':
      case 'threePhaseMotor':
      case 'ujt':
      case 'cc2':
      case 'nortonAmp':
      case 'delayBuffer':
      case 'seqGen':
      case 'mux4':
      case 'demux4':
      case 'sipoShift':
      case 'binCounter':
      case 'sevenSegDecoder':
      case 'decimalDisplay':
      case 'vcvs':
      case 'vccs':
      case 'ccvs':
      case 'cccs': {
        const map4: Record<string, [string, string]> = {
          dac: ['DAC', '166'], adc: ['ADC', '167'], phaseComp: ['PhaseComp', '161'],
          monostable: ['Monostable', '194'], analogMux: ['AnalogMux', '432'],
          tff: ['TFlipFlop', '193'], srLatch: ['Latch', '168'],
          halfAdder: ['HalfAdder', '195'], fullAdder: ['FullAdder', '196'],
          counter4017: ['DecadeElm', '163'], pisoShift: ['PisoShift', '186'],
          ledMatrix: ['LEDArray', '405'], sram16x4: ['SRAM', '413'],
          rom16x4: ['ROM', '436'], customLogic: ['cl', '208'],
          dff: ['DFlipFlop', '155'], jkff: ['JKFlipFlop', '156'],
          sevenSeg: ['ssd', '157'], analogSwitch: ['as', '159'],
          analogSwitch2: ['as2', '160'], tline: ['tl', '171'],
          relay: ['rl', '178'], timeDelayRelay: ['TimeDelayRelay', '414'],
          dpdt: ['dpdt', '429'], crossSwitch: ['CrossSwitch', '430'],
          mbbSwitch: ['MBBSwitch', '416'], threePhaseMotor: ['ThreePhaseMotor', '427'],
          ujt: ['Unijunction', '417'], cc2: ['CC2', '179'],
          nortonAmp: ['nor', 'nor'], delayBuffer: ['DelayBuffer', '422'],
          seqGen: ['SeqGen', '188'], mux4: ['mux', '184'],
          demux4: ['dmux', '185'], sipoShift: ['SipoShift', '189'],
          binCounter: ['ctr', '164'], sevenSegDecoder: ['SevenSegDecoder', '197'],
          decimalDisplay: ['dd', '419'], vcvs: ['VCVS', '212'],
          vccs: ['VCCS', '213'], ccvs: ['CCVS', '214'], cccs: ['CCCS', '215']
        };
        const [xTag, tNum] = map4[c.type];
        out.push({ xml: `  <${xTag} x="${c.x - 32} ${c.y} ${c.x + 32} ${c.y}" f="0"/>`, txt: `${tNum} ${c.x - 32} ${c.y} ${c.x + 32} ${c.y} 0`, compId: c.id });
        break;
      }
      case 'opamp':
      case 'comparator': {
        const p2 = wp[2] ?? { x: c.x + 32, y: c.y };
        const midX = Math.round((p0.x + p1.x) * 0.5);
        const midY = Math.round((p0.y + p1.y) * 0.5);
        const ma = Number(c.params.vPlus ?? 15);
        const mi = Number(c.params.vMinus ?? -15);
        const ga = Number(c.params.aol ?? c.params.gain ?? 100000);
        const f = c.mirrorY ? 0 : 1;
        if (c.type === 'comparator') {
          out.push({
            xml: `  <Comparator x="${midX} ${midY} ${p2.x} ${p2.y}" f="${f}"/>`,
            txt: `401 ${midX} ${midY} ${p2.x} ${p2.y} ${f}`,
            compId: c.id
          });
        } else {
          out.push({
            xml: `  <a x="${midX} ${midY} ${p2.x} ${p2.y}" f="${f}" ma="${ma}" mi="${mi}" ga="${ga}"/>`,
            txt: `a ${midX} ${midY} ${p2.x} ${p2.y} ${f} ${ma} ${mi} ${ga}`,
            compId: c.id
          });
        }
        break;
      }
      case 'gateNot':
        out.push({ xml: `  <I x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `I ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'schmittInv':
        out.push({ xml: `  <InvertingSchmitt x="${p0.x} ${p0.y} ${p1.x} ${p1.y}" f="0"/>`, txt: `183 ${p0.x} ${p0.y} ${p1.x} ${p1.y} 0`, compId: c.id });
        break;
      case 'gateAnd':
      case 'gateNand':
      case 'gateOr':
      case 'gateNor':
      case 'gateXor':
      case 'gateXnor': {
        const tagMap: Record<string, [string, string]> = {
          gateAnd: ['And', '150'],
          gateNand: ['Nand', '151'],
          gateOr: ['Or', '152'],
          gateNor: ['Nor', '153'],
          gateXor: ['Xor', '154'],
          gateXnor: ['Xnor', '431']
        };
        const p2 = wp[2] ?? { x: c.x + 32, y: c.y };
        const midX = Math.round((p0.x + p1.x) * 0.5);
        const midY = Math.round((p0.y + p1.y) * 0.5);
        const [xTag, tNum] = tagMap[c.type];
        out.push({ xml: `  <${xTag} x="${midX} ${midY} ${p2.x} ${p2.y}" f="0"/>`, txt: `${tNum} ${midX} ${midY} ${p2.x} ${p2.y} 0`, compId: c.id });
        break;
      }
      default:
        break;
    }
  }

  // Emit labeled nodes
  const compiled = compileTopology(doc);
  void compiled;
  for (const nl of doc.netLabels) {
    out.push({
      xml: `  <ln x="${nl.x} ${nl.y} ${nl.x + 16} ${nl.y}" f="0" te="${escapeXml(nl.name)}"/>`,
      txt: `207 ${nl.x} ${nl.y} ${nl.x + 16} ${nl.y} 0 ${nl.name}`
    });
  }

  return out;
}

export function exportFalstadXml(doc: CircuitDocument): string {
  const elms = serializeDocumentElements(doc);
  const lines = [`<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">`];
  for (const e of elms) lines.push(e.xml);

  doc.probes.slice(0, 4).forEach((pr, idx) => {
    const elmIdx = elms.findIndex((e) => e.compId === pr.targetA);
    if (elmIdx >= 0) {
      lines.push(`  <o en="${elmIdx}" sp="64" f="x2" p="${idx}">`);
      lines.push(`    <p v="${pr.kind === 'current' ? 3 : 0}" sc="5"/>`);
      lines.push(`  </o>`);
    }
  });

  for (const sl of doc.sliders) {
    const elmIdx = elms.findIndex((e) => e.compId === sl.componentId);
    if (elmIdx >= 0) {
      lines.push(`  <adj e="${elmIdx}" mn="${sl.min}" mx="${sl.max}" st="${escapeXml(sl.label)}"/>`);
    }
  }

  lines.push('</cir>');
  return lines.join('\n');
}

export function exportFalstadText(doc: CircuitDocument): string {
  const elms = serializeDocumentElements(doc);
  const lines = [`$ 1 0.000005 10.20027730826997 50 5 50 5e-11`];
  for (const e of elms) lines.push(e.txt);
  return lines.join('\n');
}
