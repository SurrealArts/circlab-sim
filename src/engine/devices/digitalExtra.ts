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
