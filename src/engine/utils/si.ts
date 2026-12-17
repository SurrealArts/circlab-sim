const SI_PREFIXES: Record<string, number> = {
  f: 1e-15,
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  'µ': 1e-6,
  μ: 1e-6,
  m: 1e-3,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  meg: 1e6,
  Meg: 1e6,
  MEG: 1e6,
  G: 1e9,
  T: 1e12
};

const UNIT_SUFFIX_RE = /(?:Ω|ohm|ohms|F|H|V|A|Hz|s|W|S)$/i;

/**
 * Parses numeric values with SI suffixes (`10k`, `4.7u`, `100n`, `2.2M`, `2.2Meg`),
 * European RKM notation (`4k7`, `2R2`, `1M5`), or `{expression}` formulas.
 * Returns `null` on invalid input (never `NaN` or `Infinity`).
 */
export function parseSiValue(
  raw: string | number | undefined | null,
  params: Record<string, number> = {}
): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    const expr = trimmed.slice(1, -1).trim();
    return evalNumericExpr(expr, params);
  }

  return parseLiteralSi(trimmed);
}

function parseLiteralSi(token: string): number | null {
  // Strip trailing physical unit (keep 'M'/'Meg' intact before 'Hz'/'Ω'/etc.)
  let s = token.trim();
  if (s.endsWith('Ω')) {
    s = s.slice(0, -1).trim();
  } else {
    // Strip explicit unit words (`ohm`, `ohms`, `Hz`) case-insensitively, or single-letter
    // physical units (`F`, `H`, `V`, `A`, `W`, `s`) only when uppercase (except `s`) or preceded by a prefix/whitespace.
    const longUnitMatch = s.match(/^(.+?)\s*(?:ohms?|Hz)$/i);
    if (longUnitMatch) {
      s = longUnitMatch[1].trim();
    } else {
      const prefixedUnitMatch = s.match(/^(.+?\d(?:f|p|n|u|µ|μ|m|k|K|M|meg|Meg|MEG|G|T))\s*[FHVAWs]$/);
      if (prefixedUnitMatch) {
        s = prefixedUnitMatch[1];
      } else {
        const bareUnitMatch = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*[FHVAWs]$/);
        if (bareUnitMatch) {
          s = bareUnitMatch[1];
        }
      }
    }
  }

  // European RKM notation: e.g. 4k7, 2R2, 1M5, 3n3, 4u7
  const rkmMatch = s.match(/^([+-]?)(\d+)([RrKkMmUuNnPpFfGg])(\d+)$/);
  if (rkmMatch) {
    const sign = rkmMatch[1] === '-' ? -1 : 1;
    const whole = rkmMatch[2];
    const sym = rkmMatch[3];
    const frac = rkmMatch[4];
    const num = Number(`${whole}.${frac}`);
    const mult = sym === 'R' || sym === 'r' ? 1 : (SI_PREFIXES[sym] ?? null);
    if (mult === null || !Number.isFinite(num)) return null;
    return sign * num * mult;
  }

  // Plain number or number + SI prefix
  const siMatch = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(meg|Meg|MEG|[fpnuµμmkKMGT])?$/);
  if (!siMatch) return null;

  const base = Number(siMatch[1]);
  if (!Number.isFinite(base)) return null;
  const prefix = siMatch[2];
  if (!prefix) return base;
  const mult = SI_PREFIXES[prefix];
  if (mult === undefined) return null;
  const res = base * mult;
  return Number.isFinite(res) ? res : null;
}

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  PI: Math.PI,
  e: Math.E,
  E: Math.E
};

/** Safe recursive-descent math expression evaluator supporting SI literals and `{param}` vars. */
export function evalNumericExpr(expr: string, params: Record<string, number> = {}): number | null {
  let pos = 0;
  const len = expr.length;

  const skipWs = () => {
    while (pos < len && /\s/.test(expr[pos])) pos++;
  };

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (true) {
      skipWs();
      const ch = expr[pos];
      if (ch === '+' || ch === '-') {
        pos++;
        const right = parseTerm();
        if (right === null) return null;
        left = ch === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (true) {
      skipWs();
      const ch = expr[pos];
      if (ch === '*' || ch === '/') {
        pos++;
        const right = parsePower();
        if (right === null) return null;
        if (ch === '/' && right === 0) return null;
        left = ch === '*' ? left * right : left / right;
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    skipWs();
    if (expr[pos] === '^') {
      pos++;
      const exp = parsePower();
      if (exp === null) return null;
      const v = Math.pow(base, exp);
      return Number.isFinite(v) ? v : null;
    }
    return base;
  };

  const parseUnary = (): number | null => {
    skipWs();
    if (expr[pos] === '-') {
      pos++;
      const v = parseUnary();
      return v === null ? null : -v;
    }
    if (expr[pos] === '+') {
      pos++;
      return parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    skipWs();
    if (pos >= len) return null;
    if (expr[pos] === '(') {
      pos++;
      const v = parseExpr();
      skipWs();
      if (v === null || expr[pos] !== ')') return null;
      pos++;
      return v;
    }

    // Number / SI literal
    const numMatch = expr.slice(pos).match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:meg|Meg|MEG|[fpnuµμmkKMGT])?(?![a-zA-Z0-9_])/);
    if (numMatch) {
      pos += numMatch[0].length;
      return parseLiteralSi(numMatch[0]);
    }

    // RKM literal like 4k7
    const rkmMatch = expr.slice(pos).match(/^\d+[RrKkMmUuNnPpFfGg]\d+(?![a-zA-Z0-9_])/);
    if (rkmMatch) {
      pos += rkmMatch[0].length;
      return parseLiteralSi(rkmMatch[0]);
    }

    // Identifier or function call
    const idMatch = expr.slice(pos).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (idMatch) {
      const id = idMatch[0];
      pos += id.length;
      skipWs();
      if (expr[pos] === '(') {
        pos++;
        const arg = parseExpr();
        skipWs();
        if (arg === null || expr[pos] !== ')') return null;
        pos++;
        switch (id) {
          case 'sqrt': return arg >= 0 ? Math.sqrt(arg) : null;
          case 'sin': return Math.sin(arg);
          case 'cos': return Math.cos(arg);
          case 'tan': return Math.tan(arg);
          case 'abs': return Math.abs(arg);
          case 'ln':
          case 'log': return arg > 0 ? Math.log(arg) : null;
          case 'log10': return arg > 0 ? Math.log10(arg) : null;
          case 'exp': {
            const v = Math.exp(arg);
            return Number.isFinite(v) ? v : null;
          }
          default: return null;
        }
      }
      if (Object.prototype.hasOwnProperty.call(params, id)) {
        const v = params[id];
        return Number.isFinite(v) ? v : null;
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, id)) {
        return CONSTANTS[id];
      }
      return null;
    }

    return null;
  };

  const result = parseExpr();
  skipWs();
  if (result === null || pos !== len || !Number.isFinite(result)) return null;
  return result;
}

const FORMAT_SCALES: Array<{ exp: number; prefix: string }> = [
  { exp: 1e12, prefix: 'T' },
  { exp: 1e9, prefix: 'G' },
  { exp: 1e6, prefix: 'M' },
  { exp: 1e3, prefix: 'k' },
  { exp: 1, prefix: '' },
  { exp: 1e-3, prefix: 'm' },
  { exp: 1e-6, prefix: 'µ' },
  { exp: 1e-9, prefix: 'n' },
  { exp: 1e-12, prefix: 'p' },
  { exp: 1e-15, prefix: 'f' }
];

export function formatSiValue(value: number, unit = '', sigFigs = 3): string {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return unit ? `0 ${unit}` : '0';
  const abs = Math.abs(value);
  for (const s of FORMAT_SCALES) {
    if (abs >= s.exp * 0.999999) {
      const scaled = value / s.exp;
      const str = Number(scaled.toPrecision(sigFigs)).toString();
      return unit ? `${str} ${s.prefix}${unit}`.trim() : `${str}${s.prefix}`;
    }
  }
  const sci = value.toExponential(Math.max(1, sigFigs - 1));
  return unit ? `${sci} ${unit}` : sci;
}

export function stripUnit(raw: string): string {
  return raw.trim().replace(UNIT_SUFFIX_RE, '').trim();
}
