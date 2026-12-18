import {
  type DeviceModel,
  type DigitalStepContext,
  type HistoryUpdateContext,
  type NonlinearStampContext,
  type StampContext,
  nodeV,
  pNum
} from './interface';
import {
  commitDigitalOutputs,
  getFamily,
  getPinsCached,
  readLogicBit,
  readRails,
  stampDigitalOutputs
} from './digital74xx';

/** Toggle T Flip-Flop with async active-HIGH RST — Pins: [T, CLK, RST, Q, ~Q]. */
export const TffModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['Q', '~Q']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const t = readLogicBit(ctx.x, ctx.nodes[map.T] ?? 0, rails, fam);
    const clk = readLogicBit(ctx.x, ctx.nodes[map.CLK] ?? 0, rails, fam);
    const rst = readLogicBit(ctx.x, ctx.nodes[map.RST] ?? 0, rails, fam);

    if (rst === 1) {
      ctx.state.latch = 0;
    } else if (clk === 1 && ctx.state.prevClk === 0 && t === 1) {
      ctx.state.latch ^= 1;
    }
    ctx.state.prevClk = clk;
    desired[map.Q] = ctx.state.latch;
    desired[map['~Q']] = ctx.state.latch ^ 1;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 12e-9, {}));
  },
  updateHistory: () => {}
};

/** NOR-type SR Latch (Active-HIGH S, R) — Pins: [S, R, Q, ~Q]. */
export const SrLatchModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['Q', '~Q']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const s = readLogicBit(ctx.x, ctx.nodes[map.S] ?? 0, rails, fam);
    const r = readLogicBit(ctx.x, ctx.nodes[map.R] ?? 0, rails, fam);
    if (r === 1 && s === 0) ctx.state.latch = 0;
    else if (s === 1 && r === 0) ctx.state.latch = 1;
    else if (s === 1 && r === 1) ctx.state.latch = 0;
    desired[map.Q] = ctx.state.latch;
    desired[map['~Q']] = s === 1 && r === 1 ? 0 : ctx.state.latch ^ 1;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 8e-9, {}));
  },
  updateHistory: () => {}
};

/** 1-Bit Half Adder — Pins: [A, B, S, C]. */
export const HalfAdderModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['S', 'C']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const a = readLogicBit(ctx.x, ctx.nodes[map.A] ?? 0, rails, fam);
    const b = readLogicBit(ctx.x, ctx.nodes[map.B] ?? 0, rails, fam);
    desired[map.S] = a ^ b;
    desired[map.C] = a & b;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 10e-9, {}));
  },
  updateHistory: () => {}
};

/** 1-Bit Full Adder — Pins: [A, B, Cin, S, Cout]. */
export const FullAdderModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['S', 'Cout']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const a = readLogicBit(ctx.x, ctx.nodes[map.A] ?? 0, rails, fam);
    const b = readLogicBit(ctx.x, ctx.nodes[map.B] ?? 0, rails, fam);
    const c = readLogicBit(ctx.x, ctx.nodes[map.Cin] ?? 0, rails, fam);
    const sum = a + b + c;
    desired[map.S] = sum & 1;
    desired[map.Cout] = (sum >> 1) & 1;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 12e-9, {}));
  },
  updateHistory: () => {}
};

/** CD4017 Decade / Johnson Ring Counter — Pins: [CLK, RST, EN, Q0..Q9, CO]. */
export const Counter4017Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear: (ctx: StampContext) =>
    stampDigitalOutputs(ctx, ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Q9', 'CO']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);

    const clk = readLogicBit(ctx.x, ctx.nodes[map.CLK] ?? 0, rails, fam);
    const rst = readLogicBit(ctx.x, ctx.nodes[map.RST] ?? 0, rails, fam);
    const en = readLogicBit(ctx.x, ctx.nodes[map.EN] ?? 0, rails, fam); // Active-LOW Clock Inhibit (0 = count enabled)

    if (rst === 1) {
      ctx.state.counter = 0;
    } else if (clk === 1 && ctx.state.prevClk === 0 && en === 0) {
      ctx.state.counter = (ctx.state.counter + 1) % 10;
    }
    ctx.state.prevClk = clk;
    const c = ctx.state.counter;
    for (let i = 0; i < 10; i++) {
      desired[map[`Q${i}`]] = i === c ? 1 : 0;
    }
    desired[map.CO] = c < 5 ? 1 : 0;
    ctx.state.visual.operatingRegion = `Q${c}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 18e-9, {}));
  },
  updateHistory: () => {}
};

/** 4-Bit PISO (Parallel-In Serial-Out) Shift Register — Pins: [CLK, LOAD, D0..D3, Q]. */
export const PisoShiftModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['Q']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);

    const clk = readLogicBit(ctx.x, ctx.nodes[map.CLK] ?? 0, rails, fam);
    const load = readLogicBit(ctx.x, ctx.nodes[map.LOAD] ?? 0, rails, fam);

    if (load === 1) {
      let reg = 0;
      for (let i = 0; i < 4; i++) {
        if (readLogicBit(ctx.x, ctx.nodes[map[`D${i}`]] ?? 0, rails, fam) === 1) reg |= 1 << i;
      }
      ctx.state.counter = reg & 0x0f;
    } else if (clk === 1 && ctx.state.prevClk === 0) {
      ctx.state.counter = (ctx.state.counter << 1) & 0x0f;
    }
    ctx.state.prevClk = clk;
    desired[map.Q] = (ctx.state.counter >> 3) & 1;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 15e-9, {}));
  },
  updateHistory: () => {}
};

/** 4×4 Multiplexed LED Matrix Display — Pins: [R0..R3 (rows anode), C0..C3 (cols cathode)]. */
export const LedMatrixModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => true,
  isDynamic: () => false,
  stampNonlinear(ctx: NonlinearStampContext): boolean {
    const vF = 1.8;
    const gLed = 1 / 40;
    const vals: number[] = [];
    for (let r = 0; r < 4; r++) {
      const nR = ctx.nodes[r];
      const vR = nodeV(ctx.xPrev, nR);
      for (let c = 0; c < 4; c++) {
        const nC = ctx.nodes[4 + c];
        const vd = vR - nodeV(ctx.xPrev, nC);
        if (vd > vF) {
          ctx.mna.stampConductance(nR, nC, gLed);
          ctx.mna.stampCurrentSource(nR, nC, -gLed * vF);
          vals.push(Math.min(1, (vd - vF) / 0.8));
        } else {
          ctx.mna.stampConductance(nR, nC, 1e-8);
          vals.push(0);
        }
      }
    }
    ctx.state.visual.matrixValues = vals;
    return true;
  },
  updateHistory(ctx: HistoryUpdateContext) {
    const vF = 1.8;
    const gLed = 1 / 40;
    const vals: number[] = [];
    for (let r = 0; r < 4; r++) {
      const vR = nodeV(ctx.x, ctx.nodes[r]);
      for (let c = 0; c < 4; c++) {
        const vd = vR - nodeV(ctx.x, ctx.nodes[4 + c]);
        const cur = vd > vF ? (vd - vF) * gLed : 0;
        vals.push(Math.min(1, cur / 0.015));
      }
    }
    ctx.state.visual.matrixValues = vals;
  }
};

/** 16×4 Static RAM — Pins: [A0..A3, WE, DI0..DI3, DO0..DO3]. */
export const Sram16x4Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['DO0', 'DO1', 'DO2', 'DO3']),
  stepDigital(ctx: DigitalStepContext): boolean {
    if (!ctx.state.mem || ctx.state.mem.length !== 16) ctx.state.mem = new Uint8Array(16);
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);

    let addr = 0;
    for (let i = 0; i < 4; i++) {
      if (readLogicBit(ctx.x, ctx.nodes[map[`A${i}`]] ?? 0, rails, fam) === 1) addr |= 1 << i;
    }
    const we = readLogicBit(ctx.x, ctx.nodes[map.WE] ?? 0, rails, fam);
    if (we === 1) {
      let data = 0;
      for (let i = 0; i < 4; i++) {
        if (readLogicBit(ctx.x, ctx.nodes[map[`DI${i}`]] ?? 0, rails, fam) === 1) data |= 1 << i;
      }
      ctx.state.mem[addr] = data & 0x0f;
    }
    const outVal = ctx.state.mem[addr] ?? 0;
    for (let i = 0; i < 4; i++) {
      desired[map[`DO${i}`]] = (outVal >> i) & 1;
    }
    ctx.state.visual.operatingRegion = `[${addr.toString(16).toUpperCase()}]=${outVal.toString(16).toUpperCase()}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 15e-9, {}));
  },
  updateHistory: () => {}
};

function parseRomTable(raw: string | number | undefined): Uint8Array {
  const out = new Uint8Array(16);
  const tokens = String(raw ?? '0,1,2,3,4,5,6,7,8,9,A,B,C,D,E,F')
    .split(/[\s,]+/)
    .filter(Boolean);
  for (let i = 0; i < 16; i++) {
    const v = parseInt(tokens[i] ?? String(i), 16);
    out[i] = Number.isFinite(v) ? v & 0x0f : i;
  }
  return out;
}

/** 16×4 Programmable ROM LUT — Pins: [A0..A3, D0..D3]. */
export const Rom16x4Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['D0', 'D1', 'D2', 'D3']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const rom = parseRomTable(ctx.comp.params.hexData);

    let addr = 0;
    for (let i = 0; i < 4; i++) {
      if (readLogicBit(ctx.x, ctx.nodes[map[`A${i}`]] ?? 0, rails, fam) === 1) addr |= 1 << i;
    }
    const word = rom[addr] ?? 0;
    for (let i = 0; i < 4; i++) {
      desired[map[`D${i}`]] = (word >> i) & 1;
    }
    ctx.state.visual.operatingRegion = `[${addr.toString(16).toUpperCase()}]=${word.toString(16).toUpperCase()}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 12e-9, {}));
  },
  updateHistory: () => {}
};

/** 3-Input 2-Output Custom Truth-Table Logic Block — Pins: [A, B, C, Y0, Y1]. */
export const CustomLogicModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['Y0', 'Y1']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);

    const a = readLogicBit(ctx.x, ctx.nodes[map.A] ?? 0, rails, fam);
    const b = readLogicBit(ctx.x, ctx.nodes[map.B] ?? 0, rails, fam);
    const c = readLogicBit(ctx.x, ctx.nodes[map.C] ?? 0, rails, fam);
    const idx = a + (b << 1) + (c << 2);

    const t0 = String(ctx.comp.params.tableY0 ?? '01101001').padEnd(8, '0');
    const t1 = String(ctx.comp.params.tableY1 ?? '00010111').padEnd(8, '0');
    desired[map.Y0] = t0[idx] === '1' ? 1 : 0;
    desired[map.Y1] = t1[idx] === '1' ? 1 : 0;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 10e-9, {}));
  },
  updateHistory: () => {}
};

/** Precision Delay Buffer — Pins: [IN (0), OUT (1)]. */
export const DelayBufferModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['OUT']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const desired = new Int8Array(pins.length).fill(-2);
    const vTh = pNum(ctx.comp, 'vThresh', 2.5, {});
    const delay = Math.max(1e-9, pNum(ctx.comp, 'delay', 50e-6, {}));
    const inBit = nodeV(ctx.x, ctx.nodes[map.IN] ?? 0) >= vTh ? 1 : 0;
    const len = 1024;
    if (!ctx.state.tlineBuf1 || ctx.state.tlineBuf1.length !== len) {
      ctx.state.tlineBuf1 = new Float64Array(len);
      ctx.state.tlinePtr = 0;
    }
    const ptr = ctx.state.tlinePtr ?? 0;
    ctx.state.tlineBuf1[ptr] = inBit;
    const dtEst = Math.max(1e-9, ctx.time > 0 && ctx.state.vPrev > 0 ? ctx.time - ctx.state.vPrev : delay * 0.1);
    ctx.state.vPrev = ctx.time;
    const stepsDelay = Math.max(1, Math.min(len - 1, Math.round(delay / dtEst)));
    const readIdx = (ptr - stepsDelay + len) % len;
    ctx.state.tlinePtr = (ptr + 1) % len;
    desired[map.OUT] = ctx.state.tlineBuf1[readIdx] >= 0.5 ? 1 : 0;
    return commitDigitalOutputs(ctx, desired, 5e-9);
  },
  updateHistory: () => {}
};

/** Clocked Cyclic Sequence Generator — Pins: [CLK (0), OUT (1)]. */
export const SeqGenModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['OUT']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const pat = String(ctx.comp.params.pattern ?? '10110010').replace(/[^01]/g, '') || '10';
    const clk = readLogicBit(ctx.x, ctx.nodes[map.CLK] ?? 0, rails, fam);
    if (clk === 1 && ctx.state.prevClk === 0) {
      ctx.state.counter = (ctx.state.counter + 1) % pat.length;
    }
    ctx.state.prevClk = clk;
    const idx = ctx.state.counter % pat.length;
    desired[map.OUT] = pat[idx] === '1' ? 1 : 0;
    ctx.state.visual.operatingRegion = `[${idx}]=${pat[idx]}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 12e-9, {}));
  },
  updateHistory: () => {}
};

/** 4:1 Digital Multiplexer — Pins: [D0..D3, S0, S1, Y]. */
export const Mux4Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['Y']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const s0 = readLogicBit(ctx.x, ctx.nodes[map.S0] ?? 0, rails, fam);
    const s1 = readLogicBit(ctx.x, ctx.nodes[map.S1] ?? 0, rails, fam);
    const sel = s0 + (s1 << 1);
    desired[map.Y] = readLogicBit(ctx.x, ctx.nodes[map[`D${sel}`]] ?? 0, rails, fam);
    ctx.state.visual.operatingRegion = `D${sel}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 12e-9, {}));
  },
  updateHistory: () => {}
};

/** 1:4 Digital Demultiplexer — Pins: [IN, S0, S1, Y0..Y3]. */
export const Demux4Model: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['Y0', 'Y1', 'Y2', 'Y3']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const din = readLogicBit(ctx.x, ctx.nodes[map.IN] ?? 0, rails, fam);
    const s0 = readLogicBit(ctx.x, ctx.nodes[map.S0] ?? 0, rails, fam);
    const s1 = readLogicBit(ctx.x, ctx.nodes[map.S1] ?? 0, rails, fam);
    const sel = s0 + (s1 << 1);
    for (let i = 0; i < 4; i++) desired[map[`Y${i}`]] = i === sel ? din : 0;
    ctx.state.visual.operatingRegion = `Y${sel}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 12e-9, {}));
  },
  updateHistory: () => {}
};

/** 8-Bit SIPO Shift Register — Pins: [SI, CLK, Q0..Q7]. */
export const SipoShiftModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const clk = readLogicBit(ctx.x, ctx.nodes[map.CLK] ?? 0, rails, fam);
    const si = readLogicBit(ctx.x, ctx.nodes[map.SI] ?? 0, rails, fam);
    if (clk === 1 && ctx.state.prevClk === 0) {
      ctx.state.latch = ((ctx.state.latch << 1) | si) & 0xff;
    }
    ctx.state.prevClk = clk;
    for (let i = 0; i < 8; i++) desired[map[`Q${i}`]] = (ctx.state.latch >> i) & 1;
    ctx.state.visual.operatingRegion = `0x${ctx.state.latch.toString(16).toUpperCase().padStart(2, '0')}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 15e-9, {}));
  },
  updateHistory: () => {}
};

/** 4-Bit Up/Down Modulo Binary Counter — Pins: [CLK, RST, UP, Q0..Q3]. */
export const BinCounterModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => true,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['Q0', 'Q1', 'Q2', 'Q3']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    const mod = Math.max(2, Math.min(16, Math.round(pNum(ctx.comp, 'modulus', 16, {}))));
    const rst = readLogicBit(ctx.x, ctx.nodes[map.RST] ?? 0, rails, fam);
    const clk = readLogicBit(ctx.x, ctx.nodes[map.CLK] ?? 0, rails, fam);
    const up = ctx.nodes[map.UP] > 0 ? readLogicBit(ctx.x, ctx.nodes[map.UP], rails, fam) : 1;
    if (rst === 1) {
      ctx.state.counter = 0;
    } else if (clk === 1 && ctx.state.prevClk === 0) {
      ctx.state.counter = up === 1 ? (ctx.state.counter + 1) % mod : (ctx.state.counter - 1 + mod) % mod;
    }
    ctx.state.prevClk = clk;
    for (let i = 0; i < 4; i++) desired[map[`Q${i}`]] = (ctx.state.counter >> i) & 1;
    ctx.state.visual.operatingRegion = `CNT=${ctx.state.counter}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 15e-9, {}));
  },
  updateHistory: () => {}
};

const HEX_7SEG_LUT = [
  0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07,
  0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71
];

/** 4-Bit BCD/Hex Active-HIGH 7-Segment Decoder — Pins: [D0..D3, a..g]. */
export const SevenSegDecoderModel: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  stampLinear: (ctx: StampContext) => stampDigitalOutputs(ctx, ['a', 'b', 'c', 'd', 'e', 'f', 'g']),
  stepDigital(ctx: DigitalStepContext): boolean {
    const { pins, map } = getPinsCached(ctx.comp);
    const fam = getFamily(ctx.comp);
    const rails = readRails(ctx.comp, ctx.nodes, ctx.x);
    const desired = new Int8Array(pins.length).fill(-2);
    let val = 0;
    for (let i = 0; i < 4; i++) {
      if (readLogicBit(ctx.x, ctx.nodes[map[`D${i}`]] ?? 0, rails, fam) === 1) val |= 1 << i;
    }
    const mask = HEX_7SEG_LUT[val & 0x0f];
    const segNames = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    for (let s = 0; s < 7; s++) desired[map[segNames[s]]] = (mask >> s) & 1;
    ctx.state.visual.operatingRegion = `0x${val.toString(16).toUpperCase()}`;
    return commitDigitalOutputs(ctx, desired, pNum(ctx.comp, 'tpd', 15e-9, {}));
  },
  updateHistory: () => {}
};
