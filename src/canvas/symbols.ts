import type { DeviceVisualState } from '../engine/devices/interface';
import { COMPONENT_CATALOG } from '../engine/model/catalog';
import { getComponentPins } from '../engine/model/subcircuit';
import type { CircuitDocument, ComponentInstance } from '../engine/model/types';
import { formatSiValue, parseSiValue } from '../engine/utils/si';
import { voltageToColor, type CanvasTheme } from './colors';

const SEG_RECTS: Array<[number, number, number, number]> = [
  [-12, -28, 24, 5],  // a
  [10, -24, 5, 22],   // b
  [10, 2, 5, 22],     // c
  [-12, 23, 24, 5],   // d
  [-15, 2, 5, 22],    // e
  [-15, -24, 5, 22],  // f
  [-12, -2.5, 24, 5]  // g
];

const LED_HEX: Record<string, string> = {
  red: '#ef4444',
  green: '#22c55e',
  yellow: '#eab308',
  amber: '#f59e0b',
  blue: '#38bdf8',
  white: '#f8fafc'
};

export function getComponentBounds(comp: ComponentInstance, doc?: CircuitDocument): { w: number; h: number } {
  const pins = getComponentPins(comp, doc);
  let maxX = 24;
  let maxY = 20;
  for (const p of pins) {
    maxX = Math.max(maxX, Math.abs(p.dx));
    maxY = Math.max(maxY, Math.abs(p.dy));
  }
  return { w: maxX * 2 + 8, h: maxY * 2 + 8 };
}

export function drawComponentSymbol(
  ctx: CanvasRenderingContext2D,
  comp: ComponentInstance,
  visual: DeviceVisualState | undefined,
  theme: CanvasTheme,
  doc?: CircuitDocument,
  strokeOverride?: string,
  pinVoltages?: number[],
  showVoltages = true,
  colorblindSafe = false
): void {
  const stroke = strokeOverride ?? theme.textPrimary;
  ctx.save();
  ctx.translate(comp.x, comp.y);
  ctx.rotate((comp.rotation * Math.PI) / 180);
  if (comp.mirrorX) ctx.scale(-1, 1);
  if (comp.mirrorY) ctx.scale(1, -1);

  ctx.strokeStyle = stroke;
  ctx.fillStyle = stroke;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const pins = getComponentPins(comp, doc);

  const getLeadColor = (pinIdx: number): string => {
    if (strokeOverride || !showVoltages || !pinVoltages || pinVoltages[pinIdx] === undefined) {
      return stroke;
    }
    return voltageToColor(pinVoltages[pinIdx], 5, theme.isDark, colorblindSafe);
  };

  const getBodyStroke = (): string | CanvasGradient => {
    if (strokeOverride || !showVoltages || !pinVoltages || pinVoltages.length < 2) {
      return stroke;
    }
    const c0 = voltageToColor(pinVoltages[0] ?? 0, 5, theme.isDark, colorblindSafe);
    const c1 = voltageToColor(pinVoltages[1] ?? 0, 5, theme.isDark, colorblindSafe);
    if (c0 === c1) return c0;
    const g = ctx.createLinearGradient(-18, 0, 18, 0);
    g.addColorStop(0, c0);
    g.addColorStop(1, c1);
    return g;
  };

  switch (comp.type) {
    case 'ground': {
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(0, 0);
      ctx.moveTo(-12, 0);
      ctx.lineTo(12, 0);
      ctx.moveTo(-8, 5);
      ctx.lineTo(8, 5);
      ctx.moveTo(-4, 10);
      ctx.lineTo(4, 10);
      ctx.stroke();
      break;
    }

    case 'powerRail': {
      ctx.beginPath();
      ctx.moveTo(0, 16);
      ctx.lineTo(0, -2);
      ctx.moveTo(-10, -2);
      ctx.lineTo(10, -2);
      ctx.stroke();
      ctx.font = '700 10.5px var(--font-mono), monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = theme.accent;
      ctx.fillText(String(comp.params.railName ?? 'VCC'), 0, -7);
      break;
    }

    case 'noConnect': {
      ctx.strokeStyle = theme.warn;
      ctx.beginPath();
      ctx.moveTo(-5, -5);
      ctx.lineTo(5, 5);
      ctx.moveTo(5, -5);
      ctx.lineTo(-5, 5);
      ctx.stroke();
      break;
    }

    case 'resistor':
    case 'ldr':
    case 'ntc': {
      // Lead 1
      ctx.strokeStyle = getLeadColor(0);
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-18, 0);
      ctx.stroke();
      // Gradient body
      ctx.strokeStyle = getBodyStroke();
      ctx.beginPath();
      ctx.moveTo(-18, 0);
      ctx.lineTo(-15, -6);
      ctx.lineTo(-9, 6);
      ctx.lineTo(-3, -6);
      ctx.lineTo(3, 6);
      ctx.lineTo(9, -6);
      ctx.lineTo(15, 6);
      ctx.lineTo(18, 0);
      ctx.stroke();
      // Lead 2
      ctx.strokeStyle = getLeadColor(1);
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(32, 0);
      ctx.stroke();
      ctx.strokeStyle = stroke;
      if (comp.type === 'ldr') {
        ctx.beginPath();
        ctx.moveTo(-12, -16);
        ctx.lineTo(-5, -9);
        ctx.moveTo(-4, -16);
        ctx.lineTo(3, -9);
        ctx.stroke();
      } else if (comp.type === 'ntc') {
        ctx.beginPath();
        ctx.moveTo(-14, 10);
        ctx.lineTo(14, -10);
        ctx.stroke();
      }
      break;
    }

    case 'potentiometer': {
      ctx.strokeStyle = getLeadColor(0);
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-18, 0);
      ctx.stroke();
      ctx.strokeStyle = getBodyStroke();
      ctx.beginPath();
      ctx.moveTo(-18, 0);
      ctx.lineTo(-15, -6);
      ctx.lineTo(-9, 6);
      ctx.lineTo(-3, -6);
      ctx.lineTo(3, 6);
      ctx.lineTo(9, -6);
      ctx.lineTo(15, 6);
      ctx.lineTo(18, 0);
      ctx.stroke();
      ctx.strokeStyle = getLeadColor(1);
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(32, 0);
      ctx.stroke();
      const pos = Number(comp.params.position ?? 0.5);
      const wx = -14 + pos * 28;
      ctx.strokeStyle = strokeOverride ? stroke : getLeadColor(2) !== stroke ? getLeadColor(2) : theme.accent;
      ctx.beginPath();
      ctx.moveTo(0, 32);
      ctx.lineTo(0, 14);
      ctx.lineTo(wx, 14);
      ctx.lineTo(wx, 6);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(wx - 4, 10);
      ctx.lineTo(wx, 5);
      ctx.lineTo(wx + 4, 10);
      ctx.stroke();
      ctx.strokeStyle = stroke;
      break;
    }

    case 'capacitor':
    case 'polCapacitor': {
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-4, 0);
      ctx.moveTo(-4, -12);
      ctx.lineTo(-4, 12);
      if (comp.type === 'polCapacitor') {
        ctx.moveTo(4, -12);
        ctx.quadraticCurveTo(9, 0, 4, 12);
        ctx.font = '700 10px monospace';
        ctx.fillText('+', -14, -8);
      } else {
        ctx.moveTo(4, -12);
        ctx.lineTo(4, 12);
      }
      ctx.moveTo(4, 0);
      ctx.lineTo(32, 0);
      ctx.stroke();
      break;
    }

    case 'inductor': {
      ctx.strokeStyle = getLeadColor(0);
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-16, 0);
      ctx.stroke();
      ctx.strokeStyle = getBodyStroke();
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        ctx.arc(-12 + i * 8, 0, 4, Math.PI, 0, false);
      }
      ctx.stroke();
      ctx.strokeStyle = getLeadColor(1);
      ctx.beginPath();
      ctx.moveTo(16, 0);
      ctx.lineTo(32, 0);
      ctx.stroke();
      ctx.strokeStyle = stroke;
      break;
    }

    case 'fuse': {
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-14, 0);
      ctx.moveTo(14, 0);
      ctx.lineTo(32, 0);
      ctx.strokeRect(-14, -7, 28, 14);
      if (!visual?.blown) {
        ctx.bezierCurveTo(-6, -5, 6, 5, 14, 0);
      } else {
        ctx.strokeStyle = theme.danger;
        ctx.moveTo(-6, -4);
        ctx.lineTo(6, 4);
      }
      ctx.stroke();
      break;
    }

    case 'crystal': {
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-8, 0);
      ctx.moveTo(-8, -11);
      ctx.lineTo(-8, 11);
      ctx.moveTo(8, -11);
      ctx.lineTo(8, 11);
      ctx.moveTo(8, 0);
      ctx.lineTo(32, 0);
      ctx.stroke();
      ctx.strokeRect(-4, -12, 8, 24);
      break;
    }

    case 'dcVoltage':
    case 'battery': {
      ctx.beginPath();
      ctx.moveTo(0, -32);
      ctx.lineTo(0, -14);
      ctx.moveTo(0, 14);
      ctx.lineTo(0, 32);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fillStyle = theme.surface;
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = theme.wirePos;
      ctx.font = '700 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('+', 0, -2);
      ctx.fillStyle = theme.textMuted;
      ctx.fillText('−', 0, 11);
      break;
    }

    case 'acSource': {
      ctx.beginPath();
      ctx.moveTo(0, -32);
      ctx.lineTo(0, -14);
      ctx.moveTo(0, 14);
      ctx.lineTo(0, 32);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fillStyle = theme.surface;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-8, 0);
      ctx.bezierCurveTo(-4, -9, 0, -9, 0, 0);
      ctx.bezierCurveTo(0, 9, 4, 9, 8, 0);
      ctx.stroke();
      break;
    }

    case 'currentSource': {
      ctx.beginPath();
      ctx.moveTo(0, -32);
      ctx.lineTo(0, -14);
      ctx.moveTo(0, 14);
      ctx.lineTo(0, 32);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fillStyle = theme.surface;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 8);
      ctx.lineTo(0, -8);
      ctx.moveTo(-4, -3);
      ctx.lineTo(0, -8);
      ctx.lineTo(4, -3);
      ctx.stroke();
      break;
    }

    case 'benchPsu':
    case 'rfPort': {
      ctx.fillStyle = theme.surface;
      ctx.fillRect(-24, -22, 48, 44);
      ctx.strokeRect(-24, -22, 48, 44);
      ctx.beginPath();
      for (const p of pins) {
        ctx.moveTo(p.dx, p.dy);
        ctx.lineTo(Math.sign(p.dx) * 24 || 0, Math.sign(p.dy) * 22 || p.dy);
      }
      ctx.stroke();
      ctx.fillStyle = theme.accent;
      ctx.font = '700 10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(comp.type === 'rfPort' ? `P${comp.params.portNum ?? 1} ${comp.params.z0 ?? 50}Ω` : 'PSU', 0, -4);
      if (comp.type === 'benchPsu') {
        const mode = visual?.psuMode ?? 'CV';
        ctx.fillStyle = mode === 'CC' ? theme.warn : theme.wirePos;
        ctx.fillText(`${comp.params.voltage ?? 5}V ${mode}`, 0, 10);
      }
      break;
    }

    case 'spst':
    case 'pushbutton': {
      const closed = comp.type === 'spst'
        ? Number(comp.params.closed ?? 0) === 1
        : (Number(comp.params.normallyClosed ?? 0) === 1) !== (Number(comp.params.pressed ?? 0) === 1);
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-14, 0);
      ctx.moveTo(14, 0);
      ctx.lineTo(32, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-14, 0, 3, 0, Math.PI * 2);
      ctx.arc(14, 0, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = closed ? theme.wirePos : theme.warn;
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(14, closed ? 0 : -11);
      ctx.stroke();
      break;
    }

    case 'spdt': {
      const pos = Number(comp.params.position ?? 0) === 1;
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-14, 0);
      ctx.moveTo(14, -16);
      ctx.lineTo(32, -16);
      ctx.moveTo(14, 16);
      ctx.lineTo(32, 16);
      ctx.stroke();
      ctx.strokeStyle = theme.accent;
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(14, pos ? 16 : -16);
      ctx.stroke();
      break;
    }

    case 'diode':
    case 'zener':
    case 'led': {
      const isLed = comp.type === 'led';
      const ledColor = LED_HEX[String(comp.params.color ?? 'red')] ?? LED_HEX.red;
      const bright = visual?.brightness ?? 0;

      if (isLed && bright > 0.02 && !visual?.blown) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.65, bright * 0.45);
        ctx.fillStyle = ledColor;
        ctx.beginPath();
        ctx.arc(0, 0, 18 + bright * 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-9, 0);
      ctx.moveTo(9, 0);
      ctx.lineTo(32, 0);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-9, -10);
      ctx.lineTo(9, 0);
      ctx.lineTo(-9, 10);
      ctx.closePath();
      ctx.fillStyle = isLed ? (visual?.blown ? '#475569' : bright > 0.05 ? ledColor : theme.surface) : theme.surface;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      if (comp.type === 'zener') {
        ctx.moveTo(5, -11);
        ctx.lineTo(9, -10);
        ctx.lineTo(9, 10);
        ctx.lineTo(13, 11);
      } else {
        ctx.moveTo(9, -10);
        ctx.lineTo(9, 10);
      }
      ctx.stroke();

      if (isLed && visual?.blown) {
        ctx.strokeStyle = theme.danger;
        ctx.beginPath();
        ctx.moveTo(-7, -7);
        ctx.lineTo(7, 7);
        ctx.moveTo(7, -7);
        ctx.lineTo(-7, 7);
        ctx.stroke();
      }
      break;
    }

    case 'npn':
    case 'pnp':
    case 'nmos':
    case 'pmos':
    case 'njfet': {
      // Circle body
      ctx.beginPath();
      ctx.arc(4, 0, 18, 0, Math.PI * 2);
      ctx.fillStyle = theme.surface;
      ctx.fill();
      ctx.stroke();
      // Base / Gate
      ctx.beginPath();
      ctx.moveTo(-32, 0);
      ctx.lineTo(-4, 0);
      ctx.moveTo(-4, -10);
      ctx.lineTo(-4, 10);
      // C/D and E/S leads
      ctx.moveTo(16, -32);
      ctx.lineTo(16, -13);
      ctx.lineTo(-4, -5);
      ctx.moveTo(16, 32);
      ctx.lineTo(16, 13);
      ctx.lineTo(-4, 5);
      ctx.stroke();
      // Emitter/Source arrow
      ctx.fillStyle = stroke;
      ctx.font = '700 9px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(comp.type.toUpperCase(), 4, 3);
      break;
    }

    case 'opamp':
    case 'comparator': {
      ctx.beginPath();
      ctx.moveTo(-22, -24);
      ctx.lineTo(22, 0);
      ctx.lineTo(-22, 24);
      ctx.closePath();
      ctx.fillStyle = theme.surface;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.stroke();

      ctx.strokeStyle = getLeadColor(0);
      ctx.beginPath();
      ctx.moveTo(-32, -16);
      ctx.lineTo(-22, -16);
      ctx.stroke();

      ctx.strokeStyle = getLeadColor(1);
      ctx.beginPath();
      ctx.moveTo(-32, 16);
      ctx.lineTo(-22, 16);
      ctx.stroke();

      ctx.strokeStyle = getLeadColor(2);
      ctx.beginPath();
      ctx.moveTo(22, 0);
      ctx.lineTo(32, 0);
      ctx.stroke();

      ctx.fillStyle = stroke;
      ctx.font = '700 12px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const [sym, py] of [
        ['+', -16],
        ['−', 16]
      ] as const) {
        ctx.save();
        ctx.translate(-14, py);
        if (comp.mirrorX) ctx.scale(-1, 1);
        if (comp.mirrorY) ctx.scale(1, -1);
        ctx.fillText(sym, 0, 0);
        ctx.restore();
      }
      ctx.textBaseline = 'alphabetic';
      ctx.strokeStyle = stroke;
      break;
    }

    case 'sevenSeg': {
      ctx.fillStyle = theme.isDark ? '#090d16' : '#1e293b';
      ctx.fillRect(-32, -52, 64, 104);
      ctx.strokeStyle = theme.borderStrong;
      ctx.strokeRect(-32, -52, 64, 104);
      // Draw pins
      ctx.strokeStyle = stroke;
      ctx.beginPath();
      for (const p of pins) {
        ctx.moveTo(p.dx, p.dy);
        ctx.lineTo(p.dx < 0 ? -32 : 32, p.dy);
      }
      ctx.stroke();
      // Draw 7 segments + dp illuminated by per-segment current
      const segs = visual?.segCurrents ?? [];
      const ledCol = LED_HEX[String(comp.params.color ?? 'red')] ?? LED_HEX.red;
      for (let s = 0; s < 7; s++) {
        const cur = segs[s] ?? 0;
        const on = cur > 0.001;
        ctx.fillStyle = on ? ledCol : 'rgba(148,163,184,0.14)';
        const [rx, ry, rw, rh] = SEG_RECTS[s];
        ctx.fillRect(rx, ry, rw, rh);
      }
      const dpOn = (segs[7] ?? 0) > 0.001;
      ctx.fillStyle = dpOn ? ledCol : 'rgba(148,163,184,0.14)';
      ctx.beginPath();
      ctx.arc(20, 26, 3, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'logicInput': {
      const st = Number(comp.params.state ?? 0) === 1;
      ctx.fillStyle = st ? theme.wirePos : theme.surface;
      ctx.fillRect(-14, -12, 24, 24);
      ctx.strokeRect(-14, -12, 24, 24);
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(16, 0);
      ctx.stroke();
      ctx.fillStyle = st ? '#04131e' : theme.textPrimary;
      ctx.font = '700 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(st ? '1' : '0', -2, 4);
      break;
    }

    case 'clock': {
      ctx.fillStyle = theme.surface;
      ctx.fillRect(-14, -12, 24, 24);
      ctx.strokeRect(-14, -12, 24, 24);
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(16, 0);
      ctx.moveTo(-10, 5);
      ctx.lineTo(-6, 5);
      ctx.lineTo(-6, -5);
      ctx.lineTo(0, -5);
      ctx.lineTo(0, 5);
      ctx.lineTo(5, 5);
      ctx.stroke();
      break;
    }

    default: {
      // Generic IC / Gate / Switch / Subcircuit Box with auto-sized bounding box & pin labels
      let minY = -20;
      let maxY = 20;
      let halfW = 32;
      for (const p of pins) {
        minY = Math.min(minY, p.dy - 10);
        maxY = Math.max(maxY, p.dy + 10);
        if (Math.abs(p.dx) >= 48) halfW = 36;
        else if (Math.abs(p.dx) >= 32) halfW = 22;
      }
      ctx.fillStyle = theme.surface;
      ctx.fillRect(-halfW, minY, halfW * 2, maxY - minY);
      ctx.strokeRect(-halfW, minY, halfW * 2, maxY - minY);

      ctx.font = '600 9.5px monospace';
      for (const p of pins) {
        ctx.beginPath();
        ctx.strokeStyle = stroke;
        if (p.side === 'top') {
          ctx.moveTo(p.dx, p.dy);
          ctx.lineTo(p.dx, minY);
        } else if (p.side === 'bottom') {
          ctx.moveTo(p.dx, p.dy);
          ctx.lineTo(p.dx, maxY);
        } else {
          ctx.moveTo(p.dx, p.dy);
          ctx.lineTo(p.dx < 0 ? -halfW : halfW, p.dy);
        }
        ctx.stroke();

        ctx.fillStyle = theme.textSecondary;
        if (p.dx < 0) {
          ctx.textAlign = 'left';
          const lbl = p.pinNumber ? `${p.pinNumber}:${p.name}` : p.name;
          ctx.fillText(lbl, -halfW + 4, p.dy + 3);
        } else if (p.dx > 0) {
          ctx.textAlign = 'right';
          const lbl = p.pinNumber ? `${p.name}:${p.pinNumber}` : p.name;
          ctx.fillText(lbl, halfW - 4, p.dy + 3);
        }
      }

      ctx.fillStyle = theme.accent;
      ctx.font = '700 10.5px sans-serif';
      ctx.textAlign = 'center';
      const title = comp.type === 'subckt' ? (comp.subcircuitId ?? 'SUB') : COMPONENT_CATALOG[comp.type].shortName;
      ctx.fillText(title, 0, minY + 13);

      if (comp.type === 'dipSwitch4') {
        const mask = Number(comp.params.mask ?? 0) | 0;
        for (let b = 0; b < 4; b++) {
          const on = ((mask >> b) & 1) === 1;
          ctx.fillStyle = on ? theme.wirePos : theme.textMuted;
          ctx.fillRect(-10, -27 + b * 16, 20, 7);
        }
      } else if (comp.type === 'hexDisplay') {
        ctx.fillStyle = theme.wirePos;
        ctx.font = '700 18px monospace';
        ctx.fillText((visual?.hexValue ?? 0).toString(16).toUpperCase(), 0, 10);
      } else if (comp.type === 'logicProbe') {
        const st = visual?.logicState ?? 'LO';
        ctx.fillStyle = st === 'HI' ? theme.danger : st === 'LO' ? theme.accent : theme.warn;
        ctx.font = '700 11px monospace';
        ctx.fillText(st, 0, 6);
      }
      break;
    }
  }

  ctx.restore();
}

export function formatComponentSubtitle(comp: ComponentInstance, params: Record<string, number> = {}): string {
  const cat = COMPONENT_CATALOG[comp.type];
  if (comp.type === 'resistor') return formatSiValue(parseSiValue(comp.params.resistance, params) ?? 1000, 'Ω');
  if (comp.type === 'capacitor' || comp.type === 'polCapacitor') return formatSiValue(parseSiValue(comp.params.capacitance, params) ?? 1e-6, 'F');
  if (comp.type === 'inductor') return formatSiValue(parseSiValue(comp.params.inductance, params) ?? 10e-3, 'H');
  if (comp.type === 'dcVoltage' || comp.type === 'battery') return formatSiValue(parseSiValue(comp.params.voltage, params) ?? 5, 'V');
  if (comp.type === 'acSource') {
    const amp = formatSiValue(parseSiValue(comp.params.amplitude, params) ?? 5, 'V');
    const f = formatSiValue(parseSiValue(comp.params.freq, params) ?? 1000, 'Hz');
    return `${amp} @ ${f}`;
  }
  if (comp.type === 'clock') return `${formatSiValue(parseSiValue(comp.params.freq, params) ?? 2, 'Hz')}`;
  if (comp.modelPreset) return comp.modelPreset;
  return cat.shortName === comp.refDes ? '' : cat.shortName;
}
