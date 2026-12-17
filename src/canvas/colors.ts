export interface CanvasTheme {
  isDark: boolean;
  bgCanvas: string;
  gridDot: string;
  gridLine: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  surface: string;
  borderStrong: string;
  accent: string;
  wirePos: string;
  wireNeg: string;
  wireGnd: string;
  dotCurrent: string;
  danger: string;
  warn: string;
  chColors: [string, string, string, string];
}

function cssVar(style: CSSStyleDeclaration, name: string, fallback: string): string {
  const v = style.getPropertyValue(name).trim();
  return v || fallback;
}

export function readCanvasTheme(): CanvasTheme {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content') ?? 'light dark';
  const sysDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  const isDark = meta === 'dark' || (meta !== 'light' && sysDark);

  return {
    isDark,
    bgCanvas: cssVar(cs, '--bg-canvas', isDark ? '#0d1420' : '#f8fafd'),
    gridDot: cssVar(cs, '--grid-dot', isDark ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.22)'),
    gridLine: cssVar(cs, '--grid-line', isDark ? 'rgba(148,163,184,0.06)' : 'rgba(100,116,139,0.08)'),
    textPrimary: cssVar(cs, '--text-primary', isDark ? '#e9eff8' : '#0f172a'),
    textSecondary: cssVar(cs, '--text-secondary', isDark ? '#9fb0c7' : '#475569'),
    textMuted: cssVar(cs, '--text-muted', isDark ? '#7386a3' : '#64748b'),
    surface: cssVar(cs, '--bg-surface', isDark ? '#121926' : '#ffffff'),
    borderStrong: cssVar(cs, '--border-strong', isDark ? '#354663' : '#b9c5d8'),
    accent: cssVar(cs, '--accent', isDark ? '#38bdf8' : '#0284c7'),
    wirePos: cssVar(cs, '--wire-pos', isDark ? '#34d399' : '#059669'),
    wireNeg: cssVar(cs, '--wire-neg', isDark ? '#f87171' : '#dc2626'),
    wireGnd: cssVar(cs, '--wire-gnd', isDark ? '#94a3b8' : '#64748b'),
    dotCurrent: cssVar(cs, '--dot-current', isDark ? '#fde047' : '#d97706'),
    danger: cssVar(cs, '--danger-color', isDark ? '#f87171' : '#dc2626'),
    warn: cssVar(cs, '--output-color', isDark ? '#fbbf24' : '#d97706'),
    chColors: [
      cssVar(cs, '--ch1-color', '#fbbf24'),
      cssVar(cs, '--ch2-color', '#38bdf8'),
      cssVar(cs, '--ch3-color', '#c084fc'),
      cssVar(cs, '--ch4-color', '#34d399')
    ]
  };
}

/** Maps voltage [-range, +range] to a crisp smooth RGB color string. */
export function voltageToColor(volts: number, range = 5, isDark = true, colorblind = false): string {
  const t = Math.max(-1, Math.min(1, volts / Math.max(0.5, range)));
  if (Math.abs(t) < 0.015) {
    return isDark ? '#94a3b8' : '#64748b';
  }
  if (colorblind) {
    // Blue (+) / Slate (0) / Orange (-)
    if (t > 0) {
      const r = Math.round(148 + (56 - 148) * t);
      const g = Math.round(163 + (189 - 163) * t);
      const b = Math.round(184 + (248 - 184) * t);
      return `rgb(${r},${g},${b})`;
    }
    const u = -t;
    const r = Math.round(148 + (249 - 148) * u);
    const g = Math.round(163 + (115 - 163) * u);
    const b = Math.round(184 + (22 - 184) * u);
    return `rgb(${r},${g},${b})`;
  }
  if (t > 0) {
    // Slate -> Emerald/Bright Green
    const baseR = isDark ? 148 : 100;
    const baseG = isDark ? 163 : 116;
    const baseB = isDark ? 184 : 139;
    const tgtR = isDark ? 52 : 5;
    const tgtG = isDark ? 211 : 150;
    const tgtB = isDark ? 153 : 105;
    return `rgb(${Math.round(baseR + (tgtR - baseR) * t)},${Math.round(baseG + (tgtG - baseG) * t)},${Math.round(baseB + (tgtB - baseB) * t)})`;
  }
  const u = -t;
  const baseR = isDark ? 148 : 100;
  const baseG = isDark ? 163 : 116;
  const baseB = isDark ? 184 : 139;
  const tgtR = isDark ? 248 : 220;
  const tgtG = isDark ? 113 : 38;
  const tgtB = isDark ? 113 : 38;
  return `rgb(${Math.round(baseR + (tgtR - baseR) * u)},${Math.round(baseG + (tgtG - baseG) * u)},${Math.round(baseB + (tgtB - baseB) * u)})`;
}

export function powerToColor(watts: number, maxW = 0.25, isDark = true): string {
  const t = Math.min(1, Math.max(0, watts / Math.max(1e-4, maxW)));
  const r = Math.round((isDark ? 148 : 100) + ((isDark ? 248 : 220) - (isDark ? 148 : 100)) * t);
  const g = Math.round((isDark ? 163 : 116) * (1 - t * 0.7));
  const b = Math.round((isDark ? 184 : 139) * (1 - t * 0.8));
  return `rgb(${r},${g},${b})`;
}
