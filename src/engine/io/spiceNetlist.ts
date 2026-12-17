import { compileTopology } from '../compiler/topology';
import { getComponentPins, getPinWorldPos } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance, NetLabel, WireSegment } from '../model/types';
import { formatSiValue, parseSiValue } from '../utils/si';

function nodeToken(name: string): string {
  return name.toUpperCase() === 'GND' || name === '0' ? '0' : name.replace(/\s+/g, '_');
}

export function exportSpiceNetlist(doc: CircuitDocument): string {
  const compiled = compileTopology(doc);
  const lines: string[] = [`* CircLab Sim Export: ${doc.title || 'Untitled Circuit'}`];

  for (const [k, v] of Object.entries(doc.params ?? {})) {
    lines.push(`.param ${k}=${v}`);
  }

  for (const comp of doc.components) {
    if (comp.type === 'ground' || comp.type === 'noConnect' || comp.type === 'powerRail') continue;
    const pins = getComponentPins(comp, doc);
    const nNames = pins.map((p) => {
      const nid = compiled.pinNodeMap.get(`${comp.id}:${p.id}`) ?? 0;
      return nodeToken(compiled.nodeNames[nid] ?? '0');
    });

    const ref = comp.refDes.replace(/\s+/g, '_');
    const p = comp.params;
    switch (comp.type) {
      case 'resistor':
        lines.push(`${ref.startsWith('R') ? ref : `R_${ref}`} ${nNames[0]} ${nNames[1]} ${p.resistance ?? 1000}`);
        break;
      case 'capacitor':
      case 'polCapacitor':
        lines.push(`${ref.startsWith('C') ? ref : `C_${ref}`} ${nNames[0]} ${nNames[1]} ${p.capacitance ?? 1e-6}`);
        break;
      case 'inductor':
        lines.push(`${ref.startsWith('L') ? ref : `L_${ref}`} ${nNames[0]} ${nNames[1]} ${p.inductance ?? 1e-3}`);
        break;
      case 'dcVoltage':
      case 'battery':
        lines.push(`${ref.startsWith('V') ? ref : `V_${ref}`} ${nNames[0]} ${nNames[1]} DC ${p.voltage ?? 5}`);
        break;
      case 'acSource': {
        const wf = String(p.waveform ?? 'sine');
        const amp = p.amplitude ?? 5;
        const freq = p.freq ?? 1000;
        const acMag = p.acMag ?? 1;
        lines.push(
          `${ref.startsWith('V') ? ref : `V_${ref}`} ${nNames[0]} ${nNames[1]} DC ${p.dcOffset ?? 0} AC ${acMag} SIN(${p.dcOffset ?? 0} ${amp} ${freq}) ; waveform=${wf}`
        );
        break;
      }
      case 'currentSource':
        lines.push(`${ref.startsWith('I') ? ref : `I_${ref}`} ${nNames[0]} ${nNames[1]} DC ${p.current ?? 0.01}`);
        break;
      case 'rfPort':
        lines.push(`V_${ref}_SRC ${nNames[0]}_INT ${nNames[1]} DC 0 AC ${p.portNum === 2 ? 0 : 1}`);
        lines.push(`R_${ref}_Z0 ${nNames[0]}_INT ${nNames[0]} ${p.z0 ?? 50}`);
        break;
      case 'diode':
        lines.push(`${ref.startsWith('D') ? ref : `D_${ref}`} ${nNames[0]} ${nNames[1]} ${comp.params.preset || 'D_1N4148'}`);
        break;
      case 'led':
        lines.push(`${ref.startsWith('D') ? ref : `D_${ref}`} ${nNames[0]} ${nNames[1]} LED_${String(p.color ?? 'red').toUpperCase()}`);
        break;
      case 'zener':
        lines.push(`${ref.startsWith('D') ? ref : `D_${ref}`} ${nNames[0]} ${nNames[1]} ZENER_${p.bv ?? 5.1}V`);
        break;
      case 'npn':
      case 'pnp':
        // catalog pins: [B, C, E] (npn) or [B, E, C] (pnp) -> SPICE order C B E
        if (comp.type === 'npn') {
          lines.push(`${ref.startsWith('Q') ? ref : `Q_${ref}`} ${nNames[1]} ${nNames[0]} ${nNames[2]} ${comp.params.preset || '2N2222'}`);
        } else {
          lines.push(`${ref.startsWith('Q') ? ref : `Q_${ref}`} ${nNames[2]} ${nNames[0]} ${nNames[1]} ${comp.params.preset || '2N2907'}`);
        }
        break;
      case 'nmos':
      case 'pmos':
        // catalog pins: [G, D, S] or [G, S, D] -> SPICE order D G S B
        if (comp.type === 'nmos') {
          lines.push(`${ref.startsWith('M') ? ref : `M_${ref}`} ${nNames[1]} ${nNames[0]} ${nNames[2]} ${nNames[2]} ${comp.params.preset || 'NMOS1'}`);
        } else {
          lines.push(`${ref.startsWith('M') ? ref : `M_${ref}`} ${nNames[2]} ${nNames[0]} ${nNames[1]} ${nNames[1]} ${comp.params.preset || 'PMOS1'}`);
        }
        break;
      case 'spst':
        lines.push(`R_${ref}_SW ${nNames[0]} ${nNames[1]} ${Number(p.closed ?? 1) === 1 ? 0.01 : 1e9}`);
        break;
      default:
        lines.push(`* ${comp.type} ${ref} (${nNames.join(' ')}) [behavioral]`);
        break;
    }
  }

  for (const d of doc.directives ?? []) {
    lines.push(d);
  }
  lines.push('.op');
  lines.push('.end');
  return lines.join('\n');
}

function tokenizeSpiceLine(line: string): string[] {
  return line.replace(/[()]/g, ' ').trim().split(/[\s,]+/).filter(Boolean);
}

export function importSpiceNetlist(text: string): CircuitDocument {
  const comps: ComponentInstance[] = [];
  const wires: WireSegment[] = [];
  const netLabels: NetLabel[] = [];
  const params: Record<string, number> = {};
  const directives: string[] = [];

  // Rejoin '+' continuation lines
  const rawLines = text.split(/\r?\n/);
  const logicalLines: string[] = [];
  for (const rl of rawLines) {
    const trimmed = rl.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('+') && logicalLines.length > 0) {
      logicalLines[logicalLines.length - 1] += ` ${trimmed.slice(1)}`;
    } else {
      logicalLines.push(trimmed);
    }
  }

  let title = 'Imported SPICE Netlist';
  if (logicalLines[0] && !logicalLines[0].startsWith('.') && !/^[RCLVIDQMEGHFX]/i.test(logicalLines[0])) {
    title = logicalLines[0].replace(/^\*\s*/, '').trim() || title;
  }

  const gnd: ComponentInstance = { id: 'gnd_imp', refDes: 'GND0', type: 'ground', x: 64, y: 64, rotation: 0, params: {} };
  comps.push(gnd);

  let idx = 0;
  const placeComp = (comp: ComponentInstance, pinNets: string[]) => {
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    comp.x = 160 + col * 192;
    comp.y = 144 + row * 128;
    idx++;
    comps.push(comp);
    const pins = getComponentPins(comp);
    pins.forEach((pin, pIdx) => {
      const net = pinNets[pIdx];
      if (!net) return;
      const pos = getPinWorldPos(comp, pin);
      const norm = net === '0' ? 'GND' : net;
      netLabels.push({ id: `nl_${comp.id}_${pin.id}`, name: norm, x: pos.x, y: pos.y });
    });
  };

  for (let i = 0; i < logicalLines.length; i++) {
    const line = logicalLines[i].replace(/;.*$/, '').trim();
    if (!line || line.startsWith('*')) continue;
    const low = line.toLowerCase();
    if (low === '.end') break;
    if (low.startsWith('.param ')) {
      const rest = line.slice(7);
      for (const m of rest.matchAll(/([A-Za-z_]\w*)\s*=\s*([^\s]+)/g)) {
        const val = parseSiValue(m[2], params);
        if (val !== null) params[m[1]] = val;
      }
      continue;
    }
    if (low.startsWith('.')) {
      directives.push(line);
      continue;
    }

    const tok = tokenizeSpiceLine(line);
    if (tok.length < 3) continue;
    const ref = tok[0];
    const kind = ref[0].toUpperCase();

    if (kind === 'R' && tok.length >= 4) {
      const val = parseSiValue(tok[3], params) ?? 1000;
      placeComp(
        { id: `imp_${idx}`, refDes: ref, type: 'resistor', x: 0, y: 0, rotation: 0, params: { resistance: val } },
        [tok[1], tok[2]]
      );
    } else if (kind === 'C' && tok.length >= 4) {
      const val = parseSiValue(tok[3], params) ?? 1e-6;
      placeComp(
        { id: `imp_${idx}`, refDes: ref, type: 'capacitor', x: 0, y: 0, rotation: 0, params: { capacitance: val } },
        [tok[1], tok[2]]
      );
    } else if (kind === 'L' && tok.length >= 4) {
      const val = parseSiValue(tok[3], params) ?? 1e-3;
      placeComp(
        { id: `imp_${idx}`, refDes: ref, type: 'inductor', x: 0, y: 0, rotation: 0, params: { inductance: val } },
        [tok[1], tok[2]]
      );
    } else if (kind === 'V' && tok.length >= 4) {
      const upper = line.toUpperCase();
      if (upper.includes('SIN') || upper.includes('AC ')) {
        let dcOffset = 0;
        let amp = 5;
        let freq = 1000;
        let acMag = 1;
        const dcIdx = tok.findIndex((t) => t.toUpperCase() === 'DC');
        if (dcIdx >= 0 && tok[dcIdx + 1]) dcOffset = parseSiValue(tok[dcIdx + 1], params) ?? 0;
        const acIdx = tok.findIndex((t) => t.toUpperCase() === 'AC');
        if (acIdx >= 0 && tok[acIdx + 1]) acMag = parseSiValue(tok[acIdx + 1], params) ?? 1;
        const sinIdx = tok.findIndex((t) => t.toUpperCase() === 'SIN');
        if (sinIdx >= 0) {
          dcOffset = parseSiValue(tok[sinIdx + 1], params) ?? dcOffset;
          amp = parseSiValue(tok[sinIdx + 2], params) ?? amp;
          freq = parseSiValue(tok[sinIdx + 3], params) ?? freq;
        }
        placeComp(
          {
            id: `imp_${idx}`,
            refDes: ref,
            type: 'acSource',
            x: 0,
            y: 0,
            rotation: 0,
            params: { waveform: 'sine', amplitude: amp, freq, dcOffset, acMag }
          },
          [tok[1], tok[2]]
        );
      } else {
        const valTok = tok[3].toUpperCase() === 'DC' ? tok[4] : tok[3];
        const v = parseSiValue(valTok, params) ?? 5;
        placeComp(
          { id: `imp_${idx}`, refDes: ref, type: 'dcVoltage', x: 0, y: 0, rotation: 0, params: { voltage: v } },
          [tok[1], tok[2]]
        );
      }
    } else if (kind === 'I' && tok.length >= 4) {
      const valTok = tok[3].toUpperCase() === 'DC' ? tok[4] : tok[3];
      const cur = parseSiValue(valTok, params) ?? 0.01;
      placeComp(
        { id: `imp_${idx}`, refDes: ref, type: 'currentSource', x: 0, y: 0, rotation: 0, params: { current: cur } },
        [tok[1], tok[2]]
      );
    } else if (kind === 'D' && tok.length >= 3) {
      const model = (tok[3] ?? '').toUpperCase();
      if (model.startsWith('LED')) {
        placeComp(
          { id: `imp_${idx}`, refDes: ref, type: 'led', x: 0, y: 0, rotation: 0, params: { color: model.includes('GREEN') ? 'green' : 'red' } },
          [tok[1], tok[2]]
        );
      } else if (model.startsWith('ZENER')) {
        placeComp(
          { id: `imp_${idx}`, refDes: ref, type: 'zener', x: 0, y: 0, rotation: 0, params: { bv: 5.1 } },
          [tok[1], tok[2]]
        );
      } else {
        placeComp(
          { id: `imp_${idx}`, refDes: ref, type: 'diode', x: 0, y: 0, rotation: 0, params: { is: 2.52e-9, n: 1.752, rs: 0.568 } },
          [tok[1], tok[2]]
        );
      }
    } else if (kind === 'Q' && tok.length >= 4) {
      // SPICE: Qname C B E model -> npn pins are [B, C, E]
      const isPnp = (tok[4] ?? '').toUpperCase().includes('PNP') || (tok[4] ?? '').includes('2907') || (tok[4] ?? '').includes('3906');
      placeComp(
        { id: `imp_${idx}`, refDes: ref, type: isPnp ? 'pnp' : 'npn', x: 0, y: 0, rotation: 0, params: { bf: 200 } },
        isPnp ? [tok[2], tok[3], tok[1]] : [tok[2], tok[1], tok[3]]
      );
    } else if (kind === 'M' && tok.length >= 5) {
      // SPICE: Mname D G S B model -> nmos pins [G, D, S]
      const isPmos = (tok[5] ?? '').toUpperCase().includes('PMOS');
      placeComp(
        { id: `imp_${idx}`, refDes: ref, type: isPmos ? 'pmos' : 'nmos', x: 0, y: 0, rotation: 0, params: { vth: isPmos ? -2.2 : 2.1, kp: 0.35 } },
        isPmos ? [tok[2], tok[3], tok[1]] : [tok[2], tok[1], tok[3]]
      );
    }
  }

  return {
    version: 1,
    title,
    components: comps,
    wires,
    netLabels,
    probes: [],
    sliders: [],
    params,
    directives,
    subcircuits: []
  };
}

export function formatSpiceValue(val: number, unit: string): string {
  return formatSiValue(val, unit);
}
