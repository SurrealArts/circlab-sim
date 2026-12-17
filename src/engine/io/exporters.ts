import { COMPONENT_CATALOG } from '../model/catalog';
import { getComponentPins, getPinWorldPos } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance } from '../model/types';
import type { AcResult } from '../solver/acRfSolver';
import { formatSiValue } from '../utils/si';

function primaryParamDisplay(comp: ComponentInstance): string {
  const p = comp.params;
  switch (comp.type) {
    case 'resistor': return formatSiValue(Number(p.resistance ?? 1000), 'Ω');
    case 'capacitor':
    case 'polCapacitor': return formatSiValue(Number(p.capacitance ?? 1e-6), 'F');
    case 'inductor': return formatSiValue(Number(p.inductance ?? 1e-3), 'H');
    case 'dcVoltage':
    case 'battery': return formatSiValue(Number(p.voltage ?? 5), 'V');
    case 'acSource': return `${formatSiValue(Number(p.amplitude ?? 5), 'V')} @ ${formatSiValue(Number(p.freq ?? 1000), 'Hz')}`;
    case 'currentSource': return formatSiValue(Number(p.current ?? 0.01), 'A');
    case 'potentiometer': return formatSiValue(Number(p.resistance ?? 10000), 'Ω');
    case 'zener': return `${p.bv ?? 5.1} V`;
    case 'opamp': return String(p.preset || (Number(p.ideal) ? 'Ideal' : 'TL072'));
    default: return String(p.preset || COMPONENT_CATALOG[comp.type]?.shortName || comp.type);
  }
}

export function exportBomCsv(doc: CircuitDocument): string {
  const groups = new Map<string, { count: number; type: string; value: string; refs: string[] }>();
  for (const c of doc.components) {
    if (c.type === 'ground' || c.type === 'noConnect' || c.type === 'powerRail') continue;
    const val = primaryParamDisplay(c);
    const key = `${c.type}|${val}`;
    let g = groups.get(key);
    if (!g) {
      g = { count: 0, type: c.type, value: val, refs: [] };
      groups.set(key, g);
    }
    g.count++;
    g.refs.push(c.refDes);
  }

  const rows = ['Count,Type,Value,RefDes'];
  for (const g of groups.values()) {
    rows.push(`${g.count},${g.type},"${g.value.replace(/"/g, '""')}","${g.refs.join(' ')}"`);
  }
  return rows.join('\n');
}

export function exportSchematicSvg(doc: CircuitDocument): string {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const w of doc.wires) {
    for (const pt of w.points) {
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }
  }
  for (const c of doc.components) {
    minX = Math.min(minX, c.x - 56);
    minY = Math.min(minY, c.y - 56);
    maxX = Math.max(maxX, c.x + 56);
    maxY = Math.max(maxY, c.y + 56);
  }
  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 400; maxY = 300;
  }
  minX -= 24; minY -= 24; maxX += 24; maxY += 24;
  const vbW = Math.max(120, maxX - minX);
  const vbH = Math.max(120, maxY - minY);

  const wireEls = doc.wires.map((w) => {
    const pts = w.points.map((p) => `${p.x},${p.y}`).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="#22c55e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />`;
  }).join('\n  ');

  const compEls = doc.components.map((c) => {
    const pins = getComponentPins(c, doc);
    const pinDots = pins.map((p) => {
      const pos = getPinWorldPos(c, p);
      return `<circle cx="${pos.x}" cy="${pos.y}" r="2.5" fill="#94a3b8" /><line x1="${c.x}" y1="${c.y}" x2="${pos.x}" y2="${pos.y}" stroke="#64748b" stroke-width="1.2" />`;
    }).join('');
    const short = COMPONENT_CATALOG[c.type]?.shortName ?? c.type;
    const val = c.type === 'ground' ? '' : primaryParamDisplay(c);
    return `<g>
      ${pinDots}
      <rect x="${c.x - 16}" y="${c.y - 12}" width="32" height="24" rx="4" fill="#0f172a" stroke="#e2e8f0" stroke-width="1.5" />
      <text x="${c.x}" y="${c.y + 3}" text-anchor="middle" fill="#f8fafc" font-family="monospace" font-size="9">${short}</text>
      <text x="${c.x}" y="${c.y - 16}" text-anchor="middle" fill="#93c5fd" font-family="sans-serif" font-size="10">${c.refDes}${val ? ` (${val})` : ''}</text>
    </g>`;
  }).join('\n  ');

  const nlEls = doc.netLabels.map((nl) =>
    `<text x="${nl.x + 4}" y="${nl.y - 4}" fill="#fbbf24" font-family="monospace" font-size="10">${nl.name}</text>`
  ).join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${vbW} ${vbH}" style="background:#0b111a">
  ${wireEls}
  ${compEls}
  ${nlEls}
</svg>`;
}

export function exportWaveformCsv(
  xValues: Float64Array,
  xLabel: string,
  series: Array<{ label: string; values: Float64Array }>
): string {
  const header = [xLabel, ...series.map((s) => `"${s.label.replace(/"/g, '""')}"`)].join(',');
  const lines = [header];
  for (let i = 0; i < xValues.length; i++) {
    const row = [xValues[i].toExponential(6)];
    for (const s of series) {
      row.push((s.values[i] ?? 0).toExponential(6));
    }
    lines.push(row.join(','));
  }
  return lines.join('\n');
}

export function exportTouchstoneS2P(ac: AcResult): string {
  const lines: string[] = [
    '! CircLab Sim Touchstone Export',
    '# HZ S RI R 50'
  ];
  if (ac.rf2Port) {
    const p = ac.rf2Port;
    for (let i = 0; i < ac.freqs.length; i++) {
      lines.push(
        `${ac.freqs[i].toExponential(6)} ${p.s11Re[i].toFixed(6)} ${p.s11Im[i].toFixed(6)} ${p.s21Re[i].toFixed(6)} ${p.s21Im[i].toFixed(6)} ${p.s12Re[i].toFixed(6)} ${p.s12Im[i].toFixed(6)} ${p.s22Re[i].toFixed(6)} ${p.s22Im[i].toFixed(6)}`
      );
    }
  } else if (ac.rf1Port) {
    const p = ac.rf1Port;
    for (let i = 0; i < ac.freqs.length; i++) {
      lines.push(`${ac.freqs[i].toExponential(6)} ${p.gammaRe[i].toFixed(6)} ${p.gammaIm[i].toFixed(6)}`);
    }
  }
  return lines.join('\n');
}

export function triggerDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
