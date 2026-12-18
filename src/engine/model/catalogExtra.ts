import type { ComponentCatalogEntry, PinDef } from './types';

function twoPin(left = '1', right = '2', span = 32): PinDef[] {
  return [
    { id: left, name: left, dx: -span, dy: 0, direction: 'passive', side: 'left' },
    { id: right, name: right, dx: span, dy: 0, direction: 'passive', side: 'right' }
  ];
}

export type ExtraCatalogType =
  | 'pjfet' | 'darlingtonNpn' | 'darlingtonPnp' | 'scr' | 'diac' | 'triac'
  | 'varactor' | 'tunnelDiode' | 'triode' | 'optocoupler'
  | 'vco' | 'dac' | 'adc' | 'phaseComp' | 'monostable' | 'schmittNonInv'
  | 'tristate' | 'analogMux' | 'ota' | 'gyrator' | 'memristor' | 'sparkGap'
  | 'tappedTransformer' | 'amSource' | 'fmSource' | 'dcMotor'
  | 'voltmeter' | 'ammeter' | 'ohmmeter' | 'wattmeter' | 'textNote'
  | 'tff' | 'srLatch' | 'halfAdder' | 'fullAdder' | 'counter4017'
  | 'pisoShift' | 'ledMatrix' | 'sram16x4' | 'rom16x4' | 'customLogic'
  | 'sipoShift' | 'seqGen' | 'mux4' | 'demux4' | 'binCounter' | 'sevenSegDecoder' | 'decimalDisplay'
  | 'customTransformer' | 'timeDelayRelay' | 'crossSwitch' | 'mbbSwitch' | 'threePhaseMotor'
  | 'sweepSource' | 'noiseSource' | 'antenna' | 'stopTrigger' | 'testPoint'
  | 'ujt' | 'cc2' | 'analogSwitch2' | 'nortonAmp' | 'delayBuffer';

export const EXTRA_CATALOG: Record<ExtraCatalogType, ComponentCatalogEntry> = {
  // === PACK 1: POWER & SPECIALTY SEMICONDUCTORS ===
  pjfet: {
    type: 'pjfet',
    name: 'P-Channel JFET',
    shortName: 'PJFET',
    category: 'semiconductors',
    refPrefix: 'J',
    description: 'Level-1 P-Channel JFET (2N5460)',
    defaultParams: { vto: -1.8, beta: 1.0e-3 },
    paramSchema: [
      { key: 'vto', label: 'Pinch-off Vp', unit: 'V', kind: 'si' },
      { key: 'beta', label: 'Beta (A/V²)', kind: 'number' }
    ],
    pins: [
      { id: 'g', name: 'G', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 's', name: 'S', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 'd', name: 'D', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  darlingtonNpn: {
    type: 'darlingtonNpn',
    name: 'NPN Darlington Pair (TIP122)',
    shortName: 'DARL-N',
    category: 'semiconductors',
    refPrefix: 'Q',
    description: 'High-gain NPN Darlington BJT (Vbe ≈ 1.3V, β ≈ 10000)',
    defaultParams: { bf: 10000, vaf: 80 },
    paramSchema: [
      { key: 'bf', label: 'Beta (βF)', kind: 'number' },
      { key: 'vaf', label: 'Early VAF', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'b', name: 'B', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'c', name: 'C', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 'e', name: 'E', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  darlingtonPnp: {
    type: 'darlingtonPnp',
    name: 'PNP Darlington Pair (TIP127)',
    shortName: 'DARL-P',
    category: 'semiconductors',
    refPrefix: 'Q',
    description: 'High-gain PNP Darlington BJT (β ≈ 10000)',
    defaultParams: { bf: 10000, vaf: 80 },
    paramSchema: [
      { key: 'bf', label: 'Beta (βF)', kind: 'number' },
      { key: 'vaf', label: 'Early VAF', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'b', name: 'B', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'e', name: 'E', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 'c', name: 'C', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  scr: {
    type: 'scr',
    name: 'Thyristor / SCR',
    shortName: 'SCR',
    category: 'semiconductors',
    refPrefix: 'D',
    description: 'Silicon Controlled Rectifier with latching holding current',
    defaultParams: { iTrigger: 1e-3, iHold: 5e-3, rOn: 0.2, vOn: 0.9, vbo: 400 },
    paramSchema: [
      { key: 'iTrigger', label: 'Gate Trigger I', unit: 'A', kind: 'si' },
      { key: 'iHold', label: 'Holding I', unit: 'A', kind: 'si' },
      { key: 'vbo', label: 'Breakover V', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'k', name: 'K', dx: 32, dy: 0, direction: 'passive', side: 'right' },
      { id: 'g', name: 'G', dx: 16, dy: 32, direction: 'input', side: 'bottom' }
    ]
  },
  diac: {
    type: 'diac',
    name: 'DIAC (DB3 Breakover)',
    shortName: 'DIAC',
    category: 'semiconductors',
    refPrefix: 'D',
    description: 'Bidirectional trigger diode (fires at ±Vbo)',
    defaultParams: { vbo: 32, vHold: 15, rOn: 5, iHold: 5e-3 },
    paramSchema: [
      { key: 'vbo', label: 'Breakover Vbo', unit: 'V', kind: 'si' },
      { key: 'vHold', label: 'Hold Drop', unit: 'V', kind: 'si' }
    ],
    pins: twoPin('a', 'b')
  },
  triac: {
    type: 'triac',
    name: 'TRIAC (AC Power Switch)',
    shortName: 'TRIAC',
    category: 'semiconductors',
    refPrefix: 'Q',
    description: 'Bidirectional AC thyristor (MT2, MT1, Gate)',
    defaultParams: { iTrigger: 5e-3, iHold: 10e-3, rOn: 0.25, vOn: 1.0, vbo: 400 },
    paramSchema: [
      { key: 'iTrigger', label: 'Gate Trigger I', unit: 'A', kind: 'si' },
      { key: 'iHold', label: 'Holding I', unit: 'A', kind: 'si' },
      { key: 'vbo', label: 'Breakover V', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'mt2', name: 'MT2', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'mt1', name: 'MT1', dx: 32, dy: 0, direction: 'passive', side: 'right' },
      { id: 'g', name: 'G', dx: 16, dy: 32, direction: 'input', side: 'bottom' }
    ]
  },
  varactor: {
    type: 'varactor',
    name: 'Varactor / Varicap Diode',
    shortName: 'VCAP',
    category: 'semiconductors',
    refPrefix: 'D',
    description: 'Voltage-variable depletion capacitance diode C(Vr)',
    defaultParams: { cjo: 50e-12, vj: 0.75, m: 0.5 },
    paramSchema: [
      { key: 'cjo', label: 'Zero-Bias Cj0', unit: 'F', kind: 'si' },
      { key: 'vj', label: 'Junction Pot Vj', unit: 'V', kind: 'si' },
      { key: 'm', label: 'Grading m', kind: 'number' }
    ],
    pins: twoPin('anode', 'cathode')
  },
  tunnelDiode: {
    type: 'tunnelDiode',
    name: 'Esaki Tunnel Diode',
    shortName: 'TD',
    category: 'semiconductors',
    refPrefix: 'D',
    description: 'N-shaped negative differential resistance diode (NDR)',
    defaultParams: { ip: 5e-3, vp: 0.1, iv: 0.5e-3, vv: 0.45 },
    paramSchema: [
      { key: 'ip', label: 'Peak Current Ip', unit: 'A', kind: 'si' },
      { key: 'vp', label: 'Peak Voltage Vp', unit: 'V', kind: 'si' },
      { key: 'vv', label: 'Valley Voltage Vv', unit: 'V', kind: 'si' }
    ],
    pins: twoPin('anode', 'cathode')
  },
  triode: {
    type: 'triode',
    name: 'Vacuum Tube Triode (12AX7)',
    shortName: 'TRIODE',
    category: 'semiconductors',
    refPrefix: 'V',
    description: 'Thermionic triode vacuum tube (Child-Langmuir law)',
    defaultParams: { mu: 100, kg: 2e-4 },
    paramSchema: [
      { key: 'mu', label: 'Amplification μ', kind: 'number' },
      { key: 'kg', label: 'Perveance Kg', kind: 'number' }
    ],
    pins: [
      { id: 'p', name: 'P', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 'g', name: 'G', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'k', name: 'K', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  optocoupler: {
    type: 'optocoupler',
    name: 'Optocoupler (PC817 / 4N25)',
    shortName: 'OPTO',
    category: 'semiconductors',
    refPrefix: 'U',
    description: 'Galvanically isolated LED + phototransistor coupler',
    defaultParams: { ctr: 0.8 },
    paramSchema: [{ key: 'ctr', label: 'CTR Ratio', kind: 'number' }],
    pins: [
      { id: 'an', name: 'A', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'cat', name: 'K', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'col', name: 'C', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'em', name: 'E', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },

  // === PACK 2: MIXED-SIGNAL & ANALOG BUILDING BLOCKS ===
  vco: {
    type: 'vco',
    name: 'Voltage-Controlled Oscillator',
    shortName: 'VCO',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Linear f = f0 + Kv*Vin oscillator (Sine / Square / Triangle)',
    defaultParams: { f0: 1000, kv: 500, amplitude: 5, waveform: 'square' },
    paramSchema: [
      { key: 'f0', label: 'Center Freq f0', unit: 'Hz', kind: 'si' },
      { key: 'kv', label: 'Gain Kv (Hz/V)', kind: 'number' },
      { key: 'amplitude', label: 'Output Vpp', unit: 'V', kind: 'si' },
      {
        key: 'waveform', label: 'Waveform', kind: 'select', options: [
          { value: 'square', label: 'Square' },
          { value: 'sine', label: 'Sine' },
          { value: 'triangle', label: 'Triangle' }
        ]
      }
    ],
    pins: [
      { id: 'vIn', name: 'VIN', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'out', name: 'OUT', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  dac: {
    type: 'dac',
    name: '4-Bit Binary DAC',
    shortName: 'DAC4',
    category: 'analogIcs',
    refPrefix: 'U',
    description: '4-bit digital-to-analog converter Vout = Vref * N / 15',
    defaultParams: { vRef: 5, vThresh: 2.0 },
    paramSchema: [{ key: 'vRef', label: 'Vref', unit: 'V', kind: 'si' }],
    pins: [
      { id: 'd0', name: 'D0', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'd1', name: 'D1', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'd2', name: 'D2', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'd3', name: 'D3', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'out', name: 'OUT', dx: 48, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  adc: {
    type: 'adc',
    name: '4-Bit Flash ADC',
    shortName: 'ADC4',
    category: 'analogIcs',
    refPrefix: 'U',
    description: '4-bit flash analog-to-digital converter',
    defaultParams: { vRef: 5, vHigh: 5 },
    paramSchema: [{ key: 'vRef', label: 'Full Scale Vref', unit: 'V', kind: 'si' }],
    pins: [
      { id: 'in', name: 'IN', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'd0', name: 'D0', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'd1', name: 'D1', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'd2', name: 'D2', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: 'd3', name: 'D3', dx: 48, dy: 32, direction: 'output', side: 'right' }
    ]
  },
  phaseComp: {
    type: 'phaseComp',
    name: 'PLL Phase Comparator (CD4046)',
    shortName: 'PFD',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Type-II edge-triggered phase/frequency detector with Hi-Z state',
    defaultParams: { vHigh: 5, vThresh: 2.0 },
    paramSchema: [{ key: 'vHigh', label: 'V High', unit: 'V', kind: 'si' }],
    pins: [
      { id: 'sig', name: 'SIG', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'comp', name: 'CMP', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'out', name: 'PC2', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  monostable: {
    type: 'monostable',
    name: 'Monostable One-Shot',
    shortName: 'MONO',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Retriggerable pulse generator on rising trigger edge',
    defaultParams: { pulseWidth: 5e-3, vHigh: 5 },
    paramSchema: [
      { key: 'pulseWidth', label: 'Pulse Width', unit: 's', kind: 'si' },
      { key: 'vHigh', label: 'V High', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'trig', name: 'TRG', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'q', name: 'Q', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'qn', name: '~Q', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  schmittNonInv: {
    type: 'schmittNonInv',
    name: 'Non-Inverting Schmitt Buffer',
    shortName: 'SCH+',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'CMOS hysteresis buffer (Vt+ = 2.9V, Vt- = 1.9V)',
    defaultParams: { vtPlus: 2.9, vtMinus: 1.9, vHigh: 5 },
    paramSchema: [
      { key: 'vtPlus', label: 'Upper Vt+', unit: 'V', kind: 'si' },
      { key: 'vtMinus', label: 'Lower Vt-', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  tristate: {
    type: 'tristate',
    name: 'Tristate Bus Buffer',
    shortName: '3ST',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Buffer with active-HIGH EN pin (Hi-Z when EN = 0)',
    defaultParams: { vHigh: 5, vThresh: 2.0 },
    paramSchema: [{ key: 'vHigh', label: 'V High', unit: 'V', kind: 'si' }],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' },
      { id: 'en', name: 'EN', dx: 0, dy: -32, direction: 'input', side: 'top' }
    ]
  },
  analogMux: {
    type: 'analogMux',
    name: '4:1 Analog Multiplexer (CD4052)',
    shortName: 'AMUX',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Bidirectional 4-channel analog multiplexer',
    defaultParams: { rOn: 50, vThresh: 2.0 },
    paramSchema: [{ key: 'rOn', label: 'On Resistance', unit: 'Ω', kind: 'si' }],
    pins: [
      { id: 'i0', name: 'I0', dx: -48, dy: -32, direction: 'passive', side: 'left' },
      { id: 'i1', name: 'I1', dx: -48, dy: -16, direction: 'passive', side: 'left' },
      { id: 'i2', name: 'I2', dx: -48, dy: 0, direction: 'passive', side: 'left' },
      { id: 'i3', name: 'I3', dx: -48, dy: 16, direction: 'passive', side: 'left' },
      { id: 's0', name: 'S0', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 's1', name: 'S1', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: 'com', name: 'COM', dx: 48, dy: 0, direction: 'passive', side: 'right' }
    ]
  },
  ota: {
    type: 'ota',
    name: 'OTA (LM13700 Transconductance)',
    shortName: 'OTA',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Voltage-controlled current output Iout = Ibias * tanh((V+-V-)/2VT)',
    defaultParams: { iBias: 200e-6, rOut: 1e6 },
    paramSchema: [
      { key: 'iBias', label: 'Default Ibias', unit: 'A', kind: 'si' },
      { key: 'rOut', label: 'Output R', unit: 'Ω', kind: 'si' }
    ],
    pins: [
      { id: 'vp', name: '+', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'vn', name: '-', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'ibias', name: 'IABC', dx: 0, dy: 32, direction: 'input', side: 'bottom' },
      { id: 'out', name: 'OUT', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  gyrator: {
    type: 'gyrator',
    name: 'Ideal Gyrator (C → L)',
    shortName: 'GYR',
    category: 'analogIcs',
    refPrefix: 'G',
    description: 'Impedance inverter Zin = R^2 / Zload (turns capacitors into inductors)',
    defaultParams: { resistance: 1000 },
    paramSchema: [{ key: 'resistance', label: 'Gyration R', unit: 'Ω', kind: 'si' }],
    pins: [
      { id: 'p1', name: '1+', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'n1', name: '1-', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'p2', name: '2+', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'n2', name: '2-', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  memristor: {
    type: 'memristor',
    name: 'Memristor (HP Drift Model)',
    shortName: 'MEM',
    category: 'passives',
    refPrefix: 'M',
    description: 'Flux-controlled resistor switching between Ron and Roff',
    defaultParams: { rOn: 100, rOff: 16000, wInit: 0.5, mobility: 200 },
    paramSchema: [
      { key: 'rOn', label: 'Ron', unit: 'Ω', kind: 'si' },
      { key: 'rOff', label: 'Roff', unit: 'Ω', kind: 'si' },
      { key: 'mobility', label: 'Mobility', kind: 'number' }
    ],
    pins: twoPin('a', 'b')
  },
  sparkGap: {
    type: 'sparkGap',
    name: 'Breakdown Spark Gap',
    shortName: 'SPARK',
    category: 'passives',
    refPrefix: 'SG',
    description: 'High-voltage gas discharge tube with holding arc hysteresis',
    defaultParams: { vBreak: 1000, rOn: 10, rOff: 1e9, iHold: 10e-3 },
    paramSchema: [
      { key: 'vBreak', label: 'Breakdown V', unit: 'V', kind: 'si' },
      { key: 'rOn', label: 'Arc R', unit: 'Ω', kind: 'si' },
      { key: 'rOff', label: 'Off R', unit: 'Ω', kind: 'si' },
      { key: 'iHold', label: 'Hold I', unit: 'A', kind: 'si' }
    ],
    pins: twoPin('a', 'b')
  },

  // === PACK 3: RF, TRANSFORMERS, MOTORS & METERS ===
  tappedTransformer: {
    type: 'tappedTransformer',
    name: 'Center-Tapped Transformer',
    shortName: 'CT-XFMR',
    category: 'passives',
    refPrefix: 'T',
    description: 'Split-secondary transformer with center tap (CT)',
    defaultParams: { l1: 0.1, turnsRatio: 1, coupling: 0.999 },
    paramSchema: [
      { key: 'l1', label: 'Primary L1', unit: 'H', kind: 'si' },
      { key: 'turnsRatio', label: 'Turns Ratio N', kind: 'number' },
      { key: 'coupling', label: 'Coupling k', kind: 'number' }
    ],
    pins: [
      { id: 'p1', name: 'P1', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'p2', name: 'P2', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 's1', name: 'S1', dx: 32, dy: -32, direction: 'passive', side: 'right' },
      { id: 'ct', name: 'CT', dx: 32, dy: 0, direction: 'passive', side: 'right' },
      { id: 's2', name: 'S2', dx: 32, dy: 32, direction: 'passive', side: 'right' }
    ]
  },
  amSource: {
    type: 'amSource',
    name: 'AM Modulated Source',
    shortName: 'AM',
    category: 'sources',
    refPrefix: 'V',
    description: 'Amplitude-modulated carrier source A*(1+m*sin(wm*t))*sin(wc*t)',
    defaultParams: { amplitude: 5, carrierFreq: 10000, modFreq: 1000, modDepth: 0.8, dcOffset: 0, acMag: 1 },
    paramSchema: [
      { key: 'amplitude', label: 'Carrier Amp', unit: 'V', kind: 'si' },
      { key: 'carrierFreq', label: 'Carrier fc', unit: 'Hz', kind: 'si' },
      { key: 'modFreq', label: 'Mod Freq fm', unit: 'Hz', kind: 'si' },
      { key: 'modDepth', label: 'Mod Depth m', kind: 'number' }
    ],
    pins: [
      { id: '+', name: '+', dx: 0, dy: -32, direction: 'output', side: 'top' },
      { id: '-', name: '-', dx: 0, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  fmSource: {
    type: 'fmSource',
    name: 'FM Modulated Source',
    shortName: 'FM',
    category: 'sources',
    refPrefix: 'V',
    description: 'Frequency-modulated carrier source with tunable deviation Δf',
    defaultParams: { amplitude: 5, carrierFreq: 10000, modFreq: 1000, deviationHz: 3000, dcOffset: 0, acMag: 1 },
    paramSchema: [
      { key: 'amplitude', label: 'Amplitude', unit: 'V', kind: 'si' },
      { key: 'carrierFreq', label: 'Carrier fc', unit: 'Hz', kind: 'si' },
      { key: 'modFreq', label: 'Mod Freq fm', unit: 'Hz', kind: 'si' },
      { key: 'deviationHz', label: 'Deviation Δf', unit: 'Hz', kind: 'si' }
    ],
    pins: [
      { id: '+', name: '+', dx: 0, dy: -32, direction: 'output', side: 'top' },
      { id: '-', name: '-', dx: 0, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  dcMotor: {
    type: 'dcMotor',
    name: 'DC Electric Motor',
    shortName: 'MOTOR',
    category: 'interactive',
    refPrefix: 'M',
    description: 'Brushed DC motor with armature resistance, back-EMF, rotor inertia & live RPM gauge',
    defaultParams: { rArm: 2.0, ke: 0.05, inertia: 1e-4, friction: 5e-4 },
    paramSchema: [
      { key: 'rArm', label: 'Armature R', unit: 'Ω', kind: 'si' },
      { key: 'ke', label: 'Ke / Kt Constant', kind: 'number' },
      { key: 'inertia', label: 'Rotor Inertia J', kind: 'number' }
    ],
    pins: twoPin('a', 'b')
  },
  voltmeter: {
    type: 'voltmeter',
    name: 'Voltmeter (DMM)',
    shortName: 'VM',
    category: 'meters',
    refPrefix: 'VM',
    description: 'On-schematic 10 MΩ differential voltmeter display',
    defaultParams: { rIn: 1e7 },
    paramSchema: [{ key: 'rIn', label: 'Input R', unit: 'Ω', kind: 'si' }],
    pins: twoPin('+', '-')
  },
  ammeter: {
    type: 'ammeter',
    name: 'Ammeter (Current)',
    shortName: 'AM',
    category: 'meters',
    refPrefix: 'AM',
    description: 'On-schematic zero-burden series ammeter display',
    defaultParams: {},
    paramSchema: [],
    pins: twoPin('+', '-')
  },
  ohmmeter: {
    type: 'ohmmeter',
    name: 'Ohmmeter (Ω)',
    shortName: 'OHM',
    category: 'meters',
    refPrefix: 'OM',
    description: 'On-schematic 1 mA resistance meter display',
    defaultParams: { iTest: 1e-3 },
    paramSchema: [{ key: 'iTest', label: 'Test Current', unit: 'A', kind: 'si' }],
    pins: twoPin('+', '-')
  },
  wattmeter: {
    type: 'wattmeter',
    name: '4-Wire Wattmeter',
    shortName: 'WATT',
    category: 'meters',
    refPrefix: 'WM',
    description: 'Real-time instantaneous V×I power meter',
    defaultParams: {},
    paramSchema: [],
    pins: [
      { id: 'iIn', name: 'I+', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'iOut', name: 'I-', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'vP', name: 'V+', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'vN', name: 'V-', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  textNote: {
    type: 'textNote',
    name: 'Text Annotation',
    shortName: 'TEXT',
    category: 'meters',
    refPrefix: 'TXT',
    description: 'Editable schematic note label (ignored by ERC & solver)',
    defaultParams: { text: 'Note: Signal Stage', fontSize: 13 },
    paramSchema: [
      { key: 'text', label: 'Text', kind: 'text' },
      { key: 'fontSize', label: 'Font Size (px)', kind: 'number' }
    ],
    pins: []
  },

  // === PACK 4: EXTRA DIGITAL & MEMORY CHIPS ===
  tff: {
    type: 'tff',
    name: 'T Flip-Flop (Toggle)',
    shortName: 'T-FF',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Positive-edge toggle flip-flop with async reset',
    defaultParams: { family: '74HC', tpd: 12e-9 },
    paramSchema: [],
    pins: [
      { id: 't', name: 'T', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'clk', name: 'CLK', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'rst', name: 'RST', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'q', name: 'Q', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'qn', name: '~Q', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  srLatch: {
    type: 'srLatch',
    name: 'SR Latch',
    shortName: 'SR',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Set-Reset bistable latch',
    defaultParams: { family: '74HC', tpd: 8e-9 },
    paramSchema: [],
    pins: [
      { id: 's', name: 'S', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'r', name: 'R', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'q', name: 'Q', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'qn', name: '~Q', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  halfAdder: {
    type: 'halfAdder',
    name: 'Half Adder (1-Bit)',
    shortName: 'HA',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Computes Sum = A⊕B and Carry = A·B',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 's', name: 'S', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'c', name: 'C', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  fullAdder: {
    type: 'fullAdder',
    name: 'Full Adder (1-Bit)',
    shortName: 'FA',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Computes S and Cout from A + B + Cin',
    defaultParams: { family: '74HC', tpd: 12e-9 },
    paramSchema: [],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'cin', name: 'Cin', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 's', name: 'S', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'cout', name: 'Cout', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  counter4017: {
    type: 'counter4017',
    name: 'CD4017 Decade Ring Counter',
    shortName: '4017',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '10-stage Johnson decade counter with one-hot Q0–Q9 decoded outputs',
    defaultParams: { family: '74HC', tpd: 18e-9 },
    paramSchema: [],
    pins: [
      { id: 'clk', name: 'CLK', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'rst', name: 'RST', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'en', name: 'EN', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'q0', name: 'Q0', dx: 48, dy: -80, direction: 'output', side: 'right' },
      { id: 'q1', name: 'Q1', dx: 48, dy: -64, direction: 'output', side: 'right' },
      { id: 'q2', name: 'Q2', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: 'q3', name: 'Q3', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'q4', name: 'Q4', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'q5', name: 'Q5', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'q6', name: 'Q6', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: 'q7', name: 'Q7', dx: 48, dy: 32, direction: 'output', side: 'right' },
      { id: 'q8', name: 'Q8', dx: 48, dy: 48, direction: 'output', side: 'right' },
      { id: 'q9', name: 'Q9', dx: 48, dy: 64, direction: 'output', side: 'right' },
      { id: 'co', name: 'CO', dx: 48, dy: 80, direction: 'output', side: 'right' }
    ]
  },
  pisoShift: {
    type: 'pisoShift',
    name: '4-Bit PISO Shift Register',
    shortName: 'PISO',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Parallel-In Serial-Out 4-bit shift register (LOAD=1 loads D0–D3)',
    defaultParams: { family: '74HC', tpd: 15e-9 },
    paramSchema: [],
    pins: [
      { id: 'clk', name: 'CLK', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'load', name: 'LOAD', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'd0', name: 'D0', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'd1', name: 'D1', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'd2', name: 'D2', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'd3', name: 'D3', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: 'q', name: 'Q', dx: 48, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  ledMatrix: {
    type: 'ledMatrix',
    name: '4×4 LED Matrix Display',
    shortName: 'LED4X4',
    category: 'interactive',
    refPrefix: 'D',
    description: '4×4 multiplexed LED array (R0–R3 anodes, C0–C3 cathodes)',
    defaultParams: { color: 'red' },
    paramSchema: [
      {
        key: 'color', label: 'LED Color', kind: 'select', options: [
          { value: 'red', label: 'Red' },
          { value: 'green', label: 'Green' },
          { value: 'amber', label: 'Amber' },
          { value: 'blue', label: 'Blue' }
        ]
      }
    ],
    pins: [
      { id: 'r0', name: 'R0', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'r1', name: 'R1', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'r2', name: 'R2', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'r3', name: 'R3', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'c0', name: 'C0', dx: 48, dy: -32, direction: 'passive', side: 'right' },
      { id: 'c1', name: 'C1', dx: 48, dy: -16, direction: 'passive', side: 'right' },
      { id: 'c2', name: 'C2', dx: 48, dy: 0, direction: 'passive', side: 'right' },
      { id: 'c3', name: 'C3', dx: 48, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  sram16x4: {
    type: 'sram16x4',
    name: '16×4 Static RAM',
    shortName: 'SRAM',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '16-word × 4-bit static RAM (write when WE=1)',
    defaultParams: { family: '74HC', tpd: 15e-9 },
    paramSchema: [],
    pins: [
      { id: 'a0', name: 'A0', dx: -48, dy: -64, direction: 'input', side: 'left' },
      { id: 'a1', name: 'A1', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: 'a2', name: 'A2', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'a3', name: 'A3', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'we', name: 'WE', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'di0', name: 'DI0', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'di1', name: 'DI1', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'di2', name: 'DI2', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: 'di3', name: 'DI3', dx: -48, dy: 64, direction: 'input', side: 'left' },
      { id: 'do0', name: 'DO0', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'do1', name: 'DO1', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'do2', name: 'DO2', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'do3', name: 'DO3', dx: 48, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  rom16x4: {
    type: 'rom16x4',
    name: '16×4 Programmable ROM',
    shortName: 'ROM',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '16-nibble lookup ROM programmed via hex table',
    defaultParams: { family: '74HC', hexData: '0,1,2,3,4,5,6,7,8,9,A,B,C,D,E,F', tpd: 12e-9 },
    paramSchema: [{ key: 'hexData', label: 'Hex Nibbles (0-15)', kind: 'text' }],
    pins: [
      { id: 'a0', name: 'A0', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'a1', name: 'A1', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'a2', name: 'A2', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'a3', name: 'A3', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'd0', name: 'D0', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'd1', name: 'D1', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'd2', name: 'D2', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'd3', name: 'D3', dx: 48, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  customLogic: {
    type: 'customLogic',
    name: 'Custom Truth-Table IC',
    shortName: 'LUT3',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '3-input 2-output programmable binary truth table (idx = A + 2B + 4C)',
    defaultParams: { family: '74HC', tableY0: '01101001', tableY1: '00010111', tpd: 10e-9 },
    paramSchema: [
      { key: 'tableY0', label: 'Y0 Bits (000..111)', kind: 'text' },
      { key: 'tableY1', label: 'Y1 Bits (000..111)', kind: 'text' }
    ],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'c', name: 'C', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'y0', name: 'Y0', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'y1', name: 'Y1', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },

  // === PACK 5: v1.0.1 FALSTAD PARITY COMPLETION PACK ===
  customTransformer: {
    type: 'customTransformer',
    name: '3-Winding Custom Transformer',
    shortName: '3W-XFMR',
    category: 'passives',
    refPrefix: 'T',
    description: 'Primary winding coupled to two independent secondary windings',
    defaultParams: { l1: 0.1, ratio1: 1, ratio2: 0.5, coupling: 0.999 },
    paramSchema: [
      { key: 'l1', label: 'Primary L1', unit: 'H', kind: 'si' },
      { key: 'ratio1', label: 'Turns Ratio N1', kind: 'number' },
      { key: 'ratio2', label: 'Turns Ratio N2', kind: 'number' },
      { key: 'coupling', label: 'Coupling k', kind: 'number' }
    ],
    pins: [
      { id: 'p1', name: 'P1', dx: -32, dy: -32, direction: 'passive', side: 'left' },
      { id: 'p2', name: 'P2', dx: -32, dy: 32, direction: 'passive', side: 'left' },
      { id: 's1a', name: 'S1+', dx: 32, dy: -32, direction: 'passive', side: 'right' },
      { id: 's1b', name: 'S1-', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 's2a', name: 'S2+', dx: 32, dy: 16, direction: 'passive', side: 'right' },
      { id: 's2b', name: 'S2-', dx: 32, dy: 32, direction: 'passive', side: 'right' }
    ]
  },
  timeDelayRelay: {
    type: 'timeDelayRelay',
    name: 'Time-Delay Relay',
    shortName: 'TD-RLY',
    category: 'interactive',
    refPrefix: 'K',
    description: 'Electromechanical relay with configurable pull-in and drop-out timers',
    defaultParams: { vPullIn: 3.5, rCoil: 200, delayOn: 0.05, delayOff: 0.02, rOn: 0.2 },
    paramSchema: [
      { key: 'vPullIn', label: 'Pull-in V', unit: 'V', kind: 'si' },
      { key: 'rCoil', label: 'Coil R', unit: 'Ω', kind: 'si' },
      { key: 'delayOn', label: 'On Delay', unit: 's', kind: 'si' },
      { key: 'delayOff', label: 'Off Delay', unit: 's', kind: 'si' },
      { key: 'rOn', label: 'Contact R', unit: 'Ω', kind: 'si' }
    ],
    pins: [
      { id: 'c1', name: 'C+', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'c2', name: 'C-', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'com', name: 'COM', dx: 32, dy: 0, direction: 'passive', side: 'right' },
      { id: 'no', name: 'NO', dx: 32, dy: -32, direction: 'passive', side: 'right' },
      { id: 'nc', name: 'NC', dx: 32, dy: 32, direction: 'passive', side: 'right' }
    ]
  },
  crossSwitch: {
    type: 'crossSwitch',
    name: 'Polarity Reversing / Cross Switch',
    shortName: 'X-SW',
    category: 'interactive',
    refPrefix: 'SW',
    description: 'Interactive 4-terminal reversing switch (straight or cross-connected)',
    defaultParams: { crossed: 0, rOn: 0.02 },
    interactiveControl: 'toggle',
    paramSchema: [
      { key: 'crossed', label: 'Crossed (0/1)', kind: 'boolean' },
      { key: 'rOn', label: 'Contact R', unit: 'Ω', kind: 'si' }
    ],
    pins: [
      { id: 'a1', name: 'A1', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'a2', name: 'A2', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'b1', name: 'B1', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'b2', name: 'B2', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  mbbSwitch: {
    type: 'mbbSwitch',
    name: 'Make-Before-Break Switch',
    shortName: 'MBB',
    category: 'interactive',
    refPrefix: 'SW',
    description: 'Interactive make-before-break SPDT selector switch',
    defaultParams: { position: 0, rOn: 0.02 },
    interactiveControl: 'toggle',
    paramSchema: [
      { key: 'position', label: 'Throw (0=A, 1=B)', kind: 'number' },
      { key: 'rOn', label: 'Contact R', unit: 'Ω', kind: 'si' }
    ],
    pins: [
      { id: 'com', name: 'COM', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'a', name: 'A', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'b', name: 'B', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  threePhaseMotor: {
    type: 'threePhaseMotor',
    name: '3-Phase AC Induction Motor',
    shortName: '3φ-MOT',
    category: 'interactive',
    refPrefix: 'M',
    description: 'Y-connected 3-phase motor with live rotor speed visualization',
    defaultParams: { rStator: 4, lStator: 0.02, poles: 2 },
    paramSchema: [
      { key: 'rStator', label: 'Stator R', unit: 'Ω', kind: 'si' },
      { key: 'lStator', label: 'Stator L', unit: 'H', kind: 'si' },
      { key: 'poles', label: 'Pole Pairs', kind: 'number' }
    ],
    pins: [
      { id: 'u', name: 'U', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'v', name: 'V', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'w', name: 'W', dx: -32, dy: 16, direction: 'passive', side: 'left' }
    ]
  },
  sweepSource: {
    type: 'sweepSource',
    name: 'Frequency Sweep Generator',
    shortName: 'SWEEP',
    category: 'sources',
    refPrefix: 'V',
    description: 'Repeating linear or logarithmic chirp generator from fStart to fStop',
    defaultParams: { amplitude: 5, fStart: 100, fStop: 10000, sweepTime: 0.02, logSweep: 1, acMag: 1 },
    paramSchema: [
      { key: 'amplitude', label: 'Peak V', unit: 'V', kind: 'si' },
      { key: 'fStart', label: 'Start Freq', unit: 'Hz', kind: 'si' },
      { key: 'fStop', label: 'Stop Freq', unit: 'Hz', kind: 'si' },
      { key: 'sweepTime', label: 'Sweep Time', unit: 's', kind: 'si' },
      { key: 'logSweep', label: 'Log Sweep (0/1)', kind: 'boolean' }
    ],
    pins: [
      { id: 'p', name: '+', dx: 0, dy: -32, direction: 'power', side: 'top' },
      { id: 'n', name: '-', dx: 0, dy: 32, direction: 'power', side: 'bottom' }
    ]
  },
  noiseSource: {
    type: 'noiseSource',
    name: 'White Noise Source',
    shortName: 'NOISE',
    category: 'sources',
    refPrefix: 'VN',
    description: 'Deterministic broadband white-noise voltage generator',
    defaultParams: { amplitude: 1, dcOffset: 0 },
    paramSchema: [
      { key: 'amplitude', label: 'Peak Noise', unit: 'V', kind: 'si' },
      { key: 'dcOffset', label: 'DC Offset', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'p', name: '+', dx: 0, dy: -32, direction: 'power', side: 'top' },
      { id: 'n', name: '-', dx: 0, dy: 32, direction: 'power', side: 'bottom' }
    ]
  },
  antenna: {
    type: 'antenna',
    name: 'RF Receiving Antenna',
    shortName: 'ANT',
    category: 'sources',
    refPrefix: 'ANT',
    description: 'Ground-referenced AM RF signal pickup source',
    defaultParams: { amplitude: 2, carrierFreq: 10000, modFreq: 400, modDepth: 0.7 },
    paramSchema: [
      { key: 'amplitude', label: 'Signal V', unit: 'V', kind: 'si' },
      { key: 'carrierFreq', label: 'Carrier f', unit: 'Hz', kind: 'si' },
      { key: 'modFreq', label: 'Mod Freq', unit: 'Hz', kind: 'si' },
      { key: 'modDepth', label: 'Mod Depth', kind: 'number' }
    ],
    pins: [{ id: 'out', name: 'OUT', dx: 0, dy: 16, direction: 'output', side: 'bottom' }]
  },
  stopTrigger: {
    type: 'stopTrigger',
    name: 'Threshold Stop Trigger',
    shortName: 'TRIG',
    category: 'meters',
    refPrefix: 'TRIG',
    description: 'High-Z voltage threshold comparator monitor with TRIPPED status readout',
    defaultParams: { threshold: 2.5, edge: 'rising' },
    paramSchema: [
      { key: 'threshold', label: 'Threshold', unit: 'V', kind: 'si' },
      {
        key: 'edge',
        label: 'Edge',
        kind: 'select',
        options: [
          { value: 'rising', label: 'Rising (>=)' },
          { value: 'falling', label: 'Falling (<=)' }
        ]
      }
    ],
    pins: [{ id: 'in', name: 'IN', dx: -16, dy: 0, direction: 'input', side: 'left' }]
  },
  testPoint: {
    type: 'testPoint',
    name: 'Live Voltage Test Point',
    shortName: 'TP',
    category: 'meters',
    refPrefix: 'TP',
    description: 'Single-pin non-invasive node voltage readout badge',
    defaultParams: { label: 'TP' },
    paramSchema: [{ key: 'label', label: 'Label', kind: 'text' }],
    pins: [{ id: 'p', name: 'TP', dx: 0, dy: 16, direction: 'input', side: 'bottom' }]
  },
  ujt: {
    type: 'ujt',
    name: 'Unijunction Transistor (UJT)',
    shortName: 'UJT',
    category: 'semiconductors',
    refPrefix: 'Q',
    description: '2N2646 UJT negative-resistance relaxation oscillator device',
    defaultParams: { eta: 0.65, rBB: 6000, vValley: 1.5, rOn: 20 },
    paramSchema: [
      { key: 'eta', label: 'Intrinsic Ratio η', kind: 'number' },
      { key: 'rBB', label: 'Interbase RBB', unit: 'Ω', kind: 'si' },
      { key: 'vValley', label: 'Valley Vv', unit: 'V', kind: 'si' },
      { key: 'rOn', label: 'On R', unit: 'Ω', kind: 'si' }
    ],
    pins: [
      { id: 'e', name: 'E', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'b2', name: 'B2', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 'b1', name: 'B1', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  cc2: {
    type: 'cc2',
    name: 'Current Conveyor (CCII±)',
    shortName: 'CCII',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Second-generation current conveyor (Vx = Vy, Iy = 0, Iz = ±Ix)',
    defaultParams: { polarity: 1 },
    paramSchema: [
      {
        key: 'polarity',
        label: 'Polarity',
        kind: 'select',
        options: [
          { value: 1, label: 'CCII+ (+Ix)' },
          { value: -1, label: 'CCII- (-Ix)' }
        ]
      }
    ],
    pins: [
      { id: 'y', name: 'Y', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'x', name: 'X', dx: -32, dy: 16, direction: 'bidirectional', side: 'left' },
      { id: 'z', name: 'Z', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  analogSwitch2: {
    type: 'analogSwitch2',
    name: 'SPDT Analog Switch',
    shortName: 'ASW2',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Voltage-controlled SPDT CMOS analog switch',
    defaultParams: { rOn: 50, vThresh: 2.0 },
    paramSchema: [
      { key: 'rOn', label: 'Ron', unit: 'Ω', kind: 'si' },
      { key: 'vThresh', label: 'Ctrl Vth', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'com', name: 'COM', dx: -32, dy: 0, direction: 'bidirectional', side: 'left' },
      { id: 'a', name: 'NC', dx: 32, dy: -16, direction: 'bidirectional', side: 'right' },
      { id: 'b', name: 'NO', dx: 32, dy: 16, direction: 'bidirectional', side: 'right' },
      { id: 'ctl', name: 'CTL', dx: 0, dy: 32, direction: 'input', side: 'bottom' }
    ]
  },
  nortonAmp: {
    type: 'nortonAmp',
    name: 'Norton Current-Diff Amp (LM3900)',
    shortName: 'NORTON',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Current-differencing Norton amplifier Vout = clamp(gain * (I+ - I-))',
    defaultParams: { gain: 50000, vPlus: 12, vMinus: 0 },
    paramSchema: [
      { key: 'gain', label: 'Transresistance', unit: 'Ω', kind: 'si' },
      { key: 'vPlus', label: '+Rail V', unit: 'V', kind: 'si' },
      { key: 'vMinus', label: '-Rail V', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'ip', name: 'I+', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'im', name: 'I-', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'out', name: 'OUT', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  delayBuffer: {
    type: 'delayBuffer',
    name: 'Precision Delay Buffer',
    shortName: 'DELAY',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Propagation delay buffer delaying logic edges by Δt seconds',
    defaultParams: { delay: 50e-6, vThresh: 2.5, vHigh: 5 },
    paramSchema: [
      { key: 'delay', label: 'Delay Δt', unit: 's', kind: 'si' },
      { key: 'vThresh', label: 'Threshold', unit: 'V', kind: 'si' },
      { key: 'vHigh', label: 'High V', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'a', name: 'IN', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'y', name: 'OUT', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  seqGen: {
    type: 'seqGen',
    name: 'Sequence Generator',
    shortName: 'SEQGEN',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Clocked cyclic binary bit-pattern generator',
    defaultParams: { pattern: '10110010', family: '74HC', tpd: 12e-9 },
    paramSchema: [{ key: 'pattern', label: 'Bit Pattern', kind: 'text' }],
    pins: [
      { id: 'clk', name: 'CLK', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'out', name: 'OUT', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  mux4: {
    type: 'mux4',
    name: '4:1 Digital Multiplexer',
    shortName: 'MUX4',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '4-to-1 digital data selector (Y = D[S1:S0])',
    defaultParams: { family: '74HC', tpd: 12e-9 },
    paramSchema: [],
    pins: [
      { id: 'd0', name: 'D0', dx: -32, dy: -32, direction: 'input', side: 'left' },
      { id: 'd1', name: 'D1', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'd2', name: 'D2', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'd3', name: 'D3', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 's0', name: 'S0', dx: -16, dy: 48, direction: 'input', side: 'bottom' },
      { id: 's1', name: 'S1', dx: 16, dy: 48, direction: 'input', side: 'bottom' },
      { id: 'y', name: 'Y', dx: 32, dy: -16, direction: 'output', side: 'right' }
    ]
  },
  demux4: {
    type: 'demux4',
    name: '1:4 Digital Demultiplexer',
    shortName: 'DMUX4',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '1-to-4 demultiplexer routing IN to Y[S1:S0]',
    defaultParams: { family: '74HC', tpd: 12e-9 },
    paramSchema: [],
    pins: [
      { id: 'in', name: 'IN', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 's0', name: 'S0', dx: -16, dy: 48, direction: 'input', side: 'bottom' },
      { id: 's1', name: 'S1', dx: 16, dy: 48, direction: 'input', side: 'bottom' },
      { id: 'y0', name: 'Y0', dx: 32, dy: -32, direction: 'output', side: 'right' },
      { id: 'y1', name: 'Y1', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'y2', name: 'Y2', dx: 32, dy: 0, direction: 'output', side: 'right' },
      { id: 'y3', name: 'Y3', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  sipoShift: {
    type: 'sipoShift',
    name: '8-Bit SIPO Shift Register',
    shortName: 'SIPO',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '8-stage serial-in parallel-out shift register on rising CLK',
    defaultParams: { family: '74HC', tpd: 15e-9 },
    paramSchema: [],
    pins: [
      { id: 'si', name: 'SI', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'clk', name: 'CLK', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'q0', name: 'Q0', dx: 48, dy: -64, direction: 'output', side: 'right' },
      { id: 'q1', name: 'Q1', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: 'q2', name: 'Q2', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'q3', name: 'Q3', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'q4', name: 'Q4', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'q5', name: 'Q5', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: 'q6', name: 'Q6', dx: 48, dy: 32, direction: 'output', side: 'right' },
      { id: 'q7', name: 'Q7', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ]
  },
  binCounter: {
    type: 'binCounter',
    name: '4-Bit Up/Down Counter',
    shortName: 'CTR4',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '4-bit synchronous binary counter with reset and UP/DN control',
    defaultParams: { family: '74HC', modulus: 16, tpd: 15e-9 },
    paramSchema: [{ key: 'modulus', label: 'Modulus (2-16)', kind: 'number' }],
    pins: [
      { id: 'clk', name: 'CLK', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'rst', name: 'RST', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'up', name: 'UP', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'q0', name: 'Q0', dx: 32, dy: -32, direction: 'output', side: 'right' },
      { id: 'q1', name: 'Q1', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'q2', name: 'Q2', dx: 32, dy: 0, direction: 'output', side: 'right' },
      { id: 'q3', name: 'Q3', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  sevenSegDecoder: {
    type: 'sevenSegDecoder',
    name: 'BCD/Hex 7-Seg Decoder',
    shortName: 'DEC7S',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '4-bit binary to active-HIGH 7-segment display decoder (a..g)',
    defaultParams: { family: '74HC', tpd: 15e-9 },
    paramSchema: [],
    pins: [
      { id: 'd0', name: 'D0', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'd1', name: 'D1', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'd2', name: 'D2', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'd3', name: 'D3', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'a', name: 'a', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: 'b', name: 'b', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'c', name: 'c', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'd', name: 'd', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'e', name: 'e', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: 'f', name: 'f', dx: 48, dy: 32, direction: 'output', side: 'right' },
      { id: 'g', name: 'g', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ]
  },
  decimalDisplay: {
    type: 'decimalDisplay',
    name: 'Decimal 4-Bit Readout',
    shortName: 'DEC',
    category: 'interactive',
    refPrefix: 'DISP',
    description: 'Live 0–15 decimal digital indicator for 4-bit buses',
    defaultParams: { vThresh: 2.0 },
    paramSchema: [{ key: 'vThresh', label: 'Logic Threshold', unit: 'V', kind: 'si' }],
    pins: [
      { id: 'd0', name: 'D0', dx: -32, dy: -32, direction: 'input', side: 'left' },
      { id: 'd1', name: 'D1', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'd2', name: 'D2', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'd3', name: 'D3', dx: -32, dy: 16, direction: 'input', side: 'left' }
    ]
  }
};
