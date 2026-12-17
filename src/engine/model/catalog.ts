import { EXTRA_CATALOG } from './catalogExtra';
import type { ComponentCatalogEntry, ComponentType, PinDef } from './types';

/** Helper to generate standard dual-inline physical pins (left = top-to-bottom 1..N/2, right = bottom-to-top N/2+1..N). */
function makeDipPins(pinNames: string[], halfWidth = 48): PinDef[] {
  const n = pinNames.length;
  const half = n / 2;
  const startY = -((half - 1) / 2) * 16;
  const out: PinDef[] = [];
  for (let i = 0; i < half; i++) {
    const name = pinNames[i];
    out.push({
      id: `p${i + 1}`,
      name,
      dx: -halfWidth,
      dy: Math.round((startY + i * 16) / 16) * 16,
      direction: name === 'VCC' || name === 'GND' ? 'power' : 'bidirectional',
      pinNumber: i + 1,
      side: 'left'
    });
  }
  for (let i = 0; i < half; i++) {
    const pinIdx = half + i;
    const name = pinNames[pinIdx];
    const rowFromTop = half - 1 - i;
    out.push({
      id: `p${pinIdx + 1}`,
      name,
      dx: halfWidth,
      dy: Math.round((startY + rowFromTop * 16) / 16) * 16,
      direction: name === 'VCC' || name === 'GND' ? 'power' : 'bidirectional',
      pinNumber: pinIdx + 1,
      side: 'right'
    });
  }
  return out;
}

function twoPin(left = '1', right = '2', span = 32): PinDef[] {
  return [
    { id: left, name: left, dx: -span, dy: 0, direction: 'passive', side: 'left' },
    { id: right, name: right, dx: span, dy: 0, direction: 'passive', side: 'right' }
  ];
}

export const COMPONENT_CATALOG: Record<ComponentType, ComponentCatalogEntry> = {
  // === WIRES / POWER / LABELS ===
  ground: {
    type: 'ground',
    name: 'Ground (0V)',
    shortName: 'GND',
    category: 'wires',
    refPrefix: 'GND',
    hotkey: 'G',
    description: 'Reference 0V node',
    defaultParams: {},
    paramSchema: [],
    pins: [{ id: 'gnd', name: 'GND', dx: 0, dy: -16, direction: 'power', side: 'top' }]
  },
  powerRail: {
    type: 'powerRail',
    name: 'Power Rail (+5V / VCC)',
    shortName: 'VCC',
    category: 'wires',
    refPrefix: 'PWR',
    description: 'Global DC power rail source referenced to GND',
    defaultParams: { voltage: 5, railName: 'VCC' },
    paramSchema: [
      { key: 'railName', label: 'Rail Name', kind: 'select', options: [
        { value: 'VCC', label: 'VCC' },
        { value: '+5V', label: '+5V' },
        { value: '+3.3V', label: '+3.3V' },
        { value: '+12V', label: '+12V' },
        { value: '-12V', label: '-12V' },
        { value: 'VDD', label: 'VDD' }
      ]},
      { key: 'voltage', label: 'Voltage', unit: 'V', kind: 'si' }
    ],
    pins: [{ id: 'out', name: 'VCC', dx: 0, dy: 16, direction: 'power', side: 'bottom' }]
  },
  noConnect: {
    type: 'noConnect',
    name: 'No-Connect Flag',
    shortName: 'NC',
    category: 'wires',
    refPrefix: 'NC',
    hotkey: 'X',
    description: 'Marks an intentional open pin so ERC ignores it',
    defaultParams: {},
    paramSchema: [],
    pins: [{ id: 'nc', name: 'NC', dx: 0, dy: 0, direction: 'passive' }]
  },

  // === PASSIVES ===
  resistor: {
    type: 'resistor',
    name: 'Resistor',
    shortName: 'R',
    category: 'passives',
    refPrefix: 'R',
    hotkey: 'R',
    description: 'Linear resistor (Ohm\'s Law + Johnson thermal noise)',
    defaultParams: { resistance: 1000 },
    defaultRatings: { maxPowerW: 0.25 },
    paramSchema: [{ key: 'resistance', label: 'Resistance', unit: 'Ω', kind: 'si' }],
    pins: twoPin('a', 'b')
  },
  capacitor: {
    type: 'capacitor',
    name: 'Capacitor',
    shortName: 'C',
    category: 'passives',
    refPrefix: 'C',
    hotkey: 'C',
    description: 'Ideal or ESR capacitor',
    defaultParams: { capacitance: 1e-6, esr: 0, initialV: 0 },
    defaultRatings: { maxVoltageV: 50 },
    paramSchema: [
      { key: 'capacitance', label: 'Capacitance', unit: 'F', kind: 'si' },
      { key: 'esr', label: 'ESR', unit: 'Ω', kind: 'si' },
      { key: 'initialV', label: 'Initial V', unit: 'V', kind: 'si' }
    ],
    pins: twoPin('a', 'b')
  },
  polCapacitor: {
    type: 'polCapacitor',
    name: 'Polarized Capacitor',
    shortName: 'C+',
    category: 'passives',
    refPrefix: 'C',
    description: 'Electrolytic capacitor with reverse-voltage warning',
    defaultParams: { capacitance: 100e-6, esr: 0.1, initialV: 0 },
    defaultRatings: { maxVoltageV: 25 },
    paramSchema: [
      { key: 'capacitance', label: 'Capacitance', unit: 'F', kind: 'si' },
      { key: 'esr', label: 'ESR', unit: 'Ω', kind: 'si' }
    ],
    pins: twoPin('+', '-')
  },
  inductor: {
    type: 'inductor',
    name: 'Inductor',
    shortName: 'L',
    category: 'passives',
    refPrefix: 'L',
    hotkey: 'L',
    description: 'Inductor with explicit branch current & optional DCR',
    defaultParams: { inductance: 10e-3, dcr: 0.05, initialI: 0 },
    defaultRatings: { maxCurrentA: 2 },
    paramSchema: [
      { key: 'inductance', label: 'Inductance', unit: 'H', kind: 'si' },
      { key: 'dcr', label: 'Series DCR', unit: 'Ω', kind: 'si' }
    ],
    pins: twoPin('a', 'b')
  },
  transformer: {
    type: 'transformer',
    name: 'Coupled Transformer',
    shortName: 'XFMR',
    category: 'passives',
    refPrefix: 'T',
    description: 'Two-winding coupled transformer (L1, L2, coupling k)',
    defaultParams: { l1: 100e-3, l2: 100e-3, coupling: 0.999 },
    paramSchema: [
      { key: 'l1', label: 'Primary L1', unit: 'H', kind: 'si' },
      { key: 'l2', label: 'Secondary L2', unit: 'H', kind: 'si' },
      { key: 'coupling', label: 'Coupling k', kind: 'number' }
    ],
    pins: [
      { id: 'p1', name: 'P+', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'p2', name: 'P-', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 's1', name: 'S+', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 's2', name: 'S-', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  potentiometer: {
    type: 'potentiometer',
    name: 'Potentiometer',
    shortName: 'POT',
    category: 'passives',
    refPrefix: 'RV',
    description: '3-terminal live potentiometer (linear or audio log taper)',
    defaultParams: { resistance: 10000, position: 0.5, taper: 'linear' },
    interactiveControl: 'slider',
    paramSchema: [
      { key: 'resistance', label: 'Total R', unit: 'Ω', kind: 'si' },
      { key: 'position', label: 'Wiper (0–1)', kind: 'number' },
      { key: 'taper', label: 'Taper', kind: 'select', options: [
        { value: 'linear', label: 'Linear (B)' },
        { value: 'log', label: 'Audio Log (A)' }
      ]}
    ],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'b', name: 'B', dx: 32, dy: 0, direction: 'passive', side: 'right' },
      { id: 'w', name: 'W', dx: 0, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  crystal: {
    type: 'crystal',
    name: 'Quartz Crystal',
    shortName: 'XTAL',
    category: 'passives',
    refPrefix: 'Y',
    description: 'Butterworth-Van Dyke motional RLC crystal model',
    defaultParams: { freq: 1e6, q: 25000, c0: 5e-12, lm: 25e-3 },
    paramSchema: [
      { key: 'freq', label: 'Series Freq', unit: 'Hz', kind: 'si' },
      { key: 'q', label: 'Quality Q', kind: 'number' },
      { key: 'c0', label: 'Shunt C0', unit: 'F', kind: 'si' }
    ],
    pins: twoPin('a', 'b')
  },
  fuse: {
    type: 'fuse',
    name: 'Fuse (I²t)',
    shortName: 'FUSE',
    category: 'passives',
    refPrefix: 'F',
    description: 'Thermal blowable fuse with resettable state',
    defaultParams: { ratingA: 0.5, resistance: 0.05, blown: 0 },
    paramSchema: [
      { key: 'ratingA', label: 'Trip Current', unit: 'A', kind: 'si' },
      { key: 'resistance', label: 'Cold R', unit: 'Ω', kind: 'si' }
    ],
    pins: twoPin('a', 'b')
  },
  tline: {
    type: 'tline',
    name: 'Transmission Line',
    shortName: 'TLINE',
    category: 'passives',
    refPrefix: 'TL',
    description: 'Lossless Bergeron / exact phase transmission line (Z0, delay τ)',
    defaultParams: { z0: 50, delay: 5e-9 },
    paramSchema: [
      { key: 'z0', label: 'Impedance Z0', unit: 'Ω', kind: 'si' },
      { key: 'delay', label: 'Delay τ', unit: 's', kind: 'si' }
    ],
    pins: [
      { id: 'p1', name: '1+', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'n1', name: '1-', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'p2', name: '2+', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'n2', name: '2-', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  ldr: {
    type: 'ldr',
    name: 'Photoresistor (LDR)',
    shortName: 'LDR',
    category: 'passives',
    refPrefix: 'LDR',
    description: 'Light-controlled variable resistor (Lux slider)',
    defaultParams: { lux: 300, rDark: 1e6, rBright: 200 },
    interactiveControl: 'slider',
    paramSchema: [
      { key: 'lux', label: 'Light (lux)', kind: 'number' },
      { key: 'rDark', label: 'Dark R', unit: 'Ω', kind: 'si' },
      { key: 'rBright', label: 'Bright R', unit: 'Ω', kind: 'si' }
    ],
    pins: twoPin('a', 'b')
  },
  ntc: {
    type: 'ntc',
    name: 'NTC Thermistor',
    shortName: 'NTC',
    category: 'passives',
    refPrefix: 'TH',
    description: 'Temperature-sensitive Steinhart/Beta resistor (°C slider)',
    defaultParams: { tempC: 25, r25: 10000, beta: 3950 },
    interactiveControl: 'slider',
    paramSchema: [
      { key: 'tempC', label: 'Temp (°C)', kind: 'number' },
      { key: 'r25', label: 'R @ 25°C', unit: 'Ω', kind: 'si' },
      { key: 'beta', label: 'Beta (K)', kind: 'number' }
    ],
    pins: twoPin('a', 'b')
  },

  // === SOURCES & RF ===
  dcVoltage: {
    type: 'dcVoltage',
    name: 'DC Voltage Source',
    shortName: 'VDC',
    category: 'sources',
    refPrefix: 'V',
    hotkey: 'V',
    description: 'Ideal DC voltage source (+ / -)',
    defaultParams: { voltage: 5 },
    paramSchema: [{ key: 'voltage', label: 'Voltage', unit: 'V', kind: 'si' }],
    pins: [
      { id: '+', name: '+', dx: 0, dy: -32, direction: 'power', side: 'top' },
      { id: '-', name: '-', dx: 0, dy: 32, direction: 'power', side: 'bottom' }
    ]
  },
  battery: {
    type: 'battery',
    name: 'Battery Cell',
    shortName: 'BAT',
    category: 'sources',
    refPrefix: 'BT',
    description: 'DC battery with optional internal resistance',
    defaultParams: { voltage: 9, rInt: 0.2 },
    paramSchema: [
      { key: 'voltage', label: 'Voltage', unit: 'V', kind: 'si' },
      { key: 'rInt', label: 'Internal R', unit: 'Ω', kind: 'si' }
    ],
    pins: [
      { id: '+', name: '+', dx: 0, dy: -32, direction: 'power', side: 'top' },
      { id: '-', name: '-', dx: 0, dy: 32, direction: 'power', side: 'bottom' }
    ]
  },
  acSource: {
    type: 'acSource',
    name: 'AC / Function Generator',
    shortName: 'AC',
    category: 'sources',
    refPrefix: 'V',
    description: 'Sine/Square/Triangle/Saw/Pulse/Chirp/Noise source + AC small-signal mag',
    defaultParams: {
      waveform: 'sine',
      amplitude: 5,
      freq: 1000,
      dcOffset: 0,
      phaseDeg: 0,
      duty: 0.5,
      acMag: 1,
      acPhaseDeg: 0,
      rOut: 0
    },
    paramSchema: [
      { key: 'waveform', label: 'Waveform', kind: 'select', options: [
        { value: 'sine', label: 'Sine' },
        { value: 'square', label: 'Square' },
        { value: 'triangle', label: 'Triangle' },
        { value: 'saw', label: 'Sawtooth' },
        { value: 'pulse', label: 'Pulse' },
        { value: 'chirp', label: 'Chirp Sweep' },
        { value: 'noise', label: 'White Noise' }
      ]},
      { key: 'amplitude', label: 'Amplitude', unit: 'V', kind: 'si' },
      { key: 'freq', label: 'Frequency', unit: 'Hz', kind: 'si' },
      { key: 'dcOffset', label: 'DC Offset', unit: 'V', kind: 'si' },
      { key: 'duty', label: 'Duty (0–1)', kind: 'number' },
      { key: 'acMag', label: 'AC Mag', unit: 'V', kind: 'si' },
      { key: 'rOut', label: 'Output Z', unit: 'Ω', kind: 'si' }
    ],
    pins: [
      { id: '+', name: '+', dx: 0, dy: -32, direction: 'output', side: 'top' },
      { id: '-', name: '-', dx: 0, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  currentSource: {
    type: 'currentSource',
    name: 'Current Source',
    shortName: 'IDC',
    category: 'sources',
    refPrefix: 'I',
    description: 'Independent DC/AC current source',
    defaultParams: { current: 0.01, acMag: 0 },
    paramSchema: [
      { key: 'current', label: 'DC Current', unit: 'A', kind: 'si' },
      { key: 'acMag', label: 'AC Mag', unit: 'A', kind: 'si' }
    ],
    pins: [
      { id: '+', name: '+', dx: 0, dy: -32, direction: 'output', side: 'top' },
      { id: '-', name: '-', dx: 0, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  benchPsu: {
    type: 'benchPsu',
    name: 'Variable Bench PSU (CC/CV)',
    shortName: 'PSU',
    category: 'sources',
    refPrefix: 'PSU',
    description: 'Adjustable bench power supply with live current foldback (CC/CV)',
    defaultParams: { voltage: 5, currentLimit: 0.25, enabled: 1 },
    interactiveControl: 'slider',
    paramSchema: [
      { key: 'voltage', label: 'Set Voltage', unit: 'V', kind: 'si' },
      { key: 'currentLimit', label: 'Current Limit', unit: 'A', kind: 'si' },
      { key: 'enabled', label: 'Output Enabled', kind: 'boolean' }
    ],
    pins: [
      { id: '+', name: '+', dx: 32, dy: -16, direction: 'power', side: 'right' },
      { id: '-', name: '-', dx: 32, dy: 16, direction: 'power', side: 'right' }
    ]
  },
  rfPort: {
    type: 'rfPort',
    name: 'RF Port (Z0 / S-Param)',
    shortName: 'PORT',
    category: 'sources',
    refPrefix: 'P',
    description: 'Matched Z0 port for 1-port Z/Γ/VSWR & 2-port S11-S22 Smith Chart analysis',
    defaultParams: { portNum: 1, z0: 50, amplitude: 1, freq: 14.2e6 },
    paramSchema: [
      { key: 'portNum', label: 'Port #', kind: 'select', options: [
        { value: 1, label: 'Port 1' },
        { value: 2, label: 'Port 2' }
      ]},
      { key: 'z0', label: 'Ref Z0', unit: 'Ω', kind: 'si' },
      { key: 'amplitude', label: 'Source V', unit: 'V', kind: 'si' },
      { key: 'freq', label: 'CW Freq', unit: 'Hz', kind: 'si' }
    ],
    pins: [
      { id: '+', name: 'RF', dx: 32, dy: 0, direction: 'bidirectional', side: 'right' },
      { id: '-', name: 'GND', dx: 0, dy: 32, direction: 'power', side: 'bottom' }
    ]
  },
  vcvs: {
    type: 'vcvs',
    name: 'VCVS (E)',
    shortName: 'VCVS',
    category: 'sources',
    refPrefix: 'E',
    description: 'Voltage-Controlled Voltage Source Vout = gain * (V+ - V-)',
    defaultParams: { gain: 2 },
    paramSchema: [{ key: 'gain', label: 'Gain (V/V)', kind: 'number' }],
    pins: [
      { id: 'cp', name: 'C+', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'cn', name: 'C-', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'op', name: 'O+', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'on', name: 'O-', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  vccs: {
    type: 'vccs',
    name: 'VCCS (G)',
    shortName: 'VCCS',
    category: 'sources',
    refPrefix: 'G',
    description: 'Voltage-Controlled Current Source Iout = gm * (V+ - V-)',
    defaultParams: { gm: 1e-3 },
    paramSchema: [{ key: 'gm', label: 'Transcond gm', unit: 'S', kind: 'si' }],
    pins: [
      { id: 'cp', name: 'C+', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'cn', name: 'C-', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'op', name: 'O+', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'on', name: 'O-', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  ccvs: {
    type: 'ccvs',
    name: 'CCVS (H)',
    shortName: 'CCVS',
    category: 'sources',
    refPrefix: 'H',
    description: 'Current-Controlled Voltage Source Vout = rm * Iin',
    defaultParams: { rm: 1000 },
    paramSchema: [{ key: 'rm', label: 'Transres Rm', unit: 'Ω', kind: 'si' }],
    pins: [
      { id: 'cp', name: 'I+', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'cn', name: 'I-', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'op', name: 'O+', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'on', name: 'O-', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  cccs: {
    type: 'cccs',
    name: 'CCCS (F)',
    shortName: 'CCCS',
    category: 'sources',
    refPrefix: 'F',
    description: 'Current-Controlled Current Source Iout = gain * Iin',
    defaultParams: { gain: 10 },
    paramSchema: [{ key: 'gain', label: 'Gain (A/A)', kind: 'number' }],
    pins: [
      { id: 'cp', name: 'I+', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'cn', name: 'I-', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'op', name: 'O+', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'on', name: 'O-', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },

  // === INTERACTIVE SWITCHES & OUTPUTS ===
  spst: {
    type: 'spst',
    name: 'SPST Switch',
    shortName: 'SW',
    category: 'interactive',
    refPrefix: 'SW',
    hotkey: 'S',
    description: 'Live toggleable single-pole single-throw switch',
    defaultParams: { closed: 0, rOn: 0.01, rOff: 1e9 },
    interactiveControl: 'toggle',
    paramSchema: [{ key: 'closed', label: 'Closed', kind: 'boolean' }],
    pins: twoPin('a', 'b')
  },
  spdt: {
    type: 'spdt',
    name: 'SPDT Switch',
    shortName: 'SPDT',
    category: 'interactive',
    refPrefix: 'SW',
    description: 'Single-pole double-throw changeover switch',
    defaultParams: { position: 0 },
    interactiveControl: 'toggle',
    paramSchema: [{ key: 'position', label: 'Throw (0/1)', kind: 'number' }],
    pins: [
      { id: 'com', name: 'COM', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'nc', name: 'A', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'no', name: 'B', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  dpdt: {
    type: 'dpdt',
    name: 'DPDT Switch',
    shortName: 'DPDT',
    category: 'interactive',
    refPrefix: 'SW',
    description: 'Dual-pole double-throw switch',
    defaultParams: { position: 0 },
    interactiveControl: 'toggle',
    paramSchema: [{ key: 'position', label: 'Throw (0/1)', kind: 'number' }],
    pins: [
      { id: 'c1', name: 'C1', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'a1', name: 'A1', dx: 32, dy: -32, direction: 'passive', side: 'right' },
      { id: 'b1', name: 'B1', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'c2', name: 'C2', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'a2', name: 'A2', dx: 32, dy: 16, direction: 'passive', side: 'right' },
      { id: 'b2', name: 'B2', dx: 32, dy: 32, direction: 'passive', side: 'right' }
    ]
  },
  pushbutton: {
    type: 'pushbutton',
    name: 'Pushbutton (Momentary)',
    shortName: 'BTN',
    category: 'interactive',
    refPrefix: 'BTN',
    description: 'Momentary NO/NC pushbutton (hold click or bind hotkey 1-9)',
    defaultParams: { normallyClosed: 0, pressed: 0, keyBind: '' },
    interactiveControl: 'momentary',
    paramSchema: [
      { key: 'normallyClosed', label: 'Normally Closed', kind: 'boolean' },
      { key: 'keyBind', label: 'Hotkey (1-9)', kind: 'select', options: [
        { value: '', label: 'None' },
        { value: '1', label: 'Key 1' },
        { value: '2', label: 'Key 2' },
        { value: '3', label: 'Key 3' },
        { value: '4', label: 'Key 4' }
      ]}
    ],
    pins: twoPin('a', 'b')
  },
  dipSwitch4: {
    type: 'dipSwitch4',
    name: '4-Way DIP Switch',
    shortName: 'DIP4',
    category: 'interactive',
    refPrefix: 'DSW',
    description: '4 independent slide switches (bitmask 0..15) for BCD/logic testing',
    defaultParams: { mask: 0 },
    interactiveControl: 'dip4',
    paramSchema: [{ key: 'mask', label: 'Bitmask (0–15)', kind: 'number' }],
    pins: [
      { id: 'a0', name: 'A0', dx: -32, dy: -24, direction: 'passive', side: 'left' },
      { id: 'a1', name: 'A1', dx: -32, dy: -8, direction: 'passive', side: 'left' },
      { id: 'a2', name: 'A2', dx: -32, dy: 8, direction: 'passive', side: 'left' },
      { id: 'a3', name: 'A3', dx: -32, dy: 24, direction: 'passive', side: 'left' },
      { id: 'b0', name: 'B0', dx: 32, dy: -24, direction: 'passive', side: 'right' },
      { id: 'b1', name: 'B1', dx: 32, dy: -8, direction: 'passive', side: 'right' },
      { id: 'b2', name: 'B2', dx: 32, dy: 8, direction: 'passive', side: 'right' },
      { id: 'b3', name: 'B3', dx: 32, dy: 24, direction: 'passive', side: 'right' }
    ]
  },
  relay: {
    type: 'relay',
    name: 'SPDT Relay',
    shortName: 'RLY',
    category: 'interactive',
    refPrefix: 'K',
    description: 'Electromechanical relay with coil inductance & hysteresis armature',
    defaultParams: { rCoil: 200, lCoil: 50e-3, vPullIn: 3.5, vDropOut: 1.5 },
    paramSchema: [
      { key: 'rCoil', label: 'Coil R', unit: 'Ω', kind: 'si' },
      { key: 'vPullIn', label: 'Pull-In V', unit: 'V', kind: 'si' },
      { key: 'vDropOut', label: 'Drop-Out V', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'c1', name: 'COIL+', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'c2', name: 'COIL-', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'com', name: 'COM', dx: 32, dy: 0, direction: 'passive', side: 'right' },
      { id: 'nc', name: 'NC', dx: 32, dy: -16, direction: 'passive', side: 'right' },
      { id: 'no', name: 'NO', dx: 32, dy: 16, direction: 'passive', side: 'right' }
    ]
  },
  led: {
    type: 'led',
    name: 'LED',
    shortName: 'LED',
    category: 'interactive',
    refPrefix: 'D',
    description: 'Light-Emitting Diode with luminance glow & SOA overcurrent burnout',
    defaultParams: { color: 'red', maxCurrent: 0.035, nomCurrent: 0.015 },
    defaultRatings: { maxCurrentA: 0.035, maxPowerW: 0.1 },
    paramSchema: [
      { key: 'color', label: 'Color', kind: 'select', options: [
        { value: 'red', label: 'Red (1.9V)' },
        { value: 'green', label: 'Green (2.1V)' },
        { value: 'yellow', label: 'Yellow (2.0V)' },
        { value: 'blue', label: 'Blue (3.1V)' },
        { value: 'white', label: 'White (3.2V)' }
      ]},
      { key: 'maxCurrent', label: 'Max I (SOA)', unit: 'A', kind: 'si' }
    ],
    pins: twoPin('anode', 'cathode')
  },
  rgbLed: {
    type: 'rgbLed',
    name: 'RGB LED (Common Cathode)',
    shortName: 'RGB',
    category: 'interactive',
    refPrefix: 'D',
    description: '3-channel R/G/B LED mixing live emitted color',
    defaultParams: { maxCurrent: 0.035 },
    paramSchema: [{ key: 'maxCurrent', label: 'Max I/ch', unit: 'A', kind: 'si' }],
    pins: [
      { id: 'r', name: 'R', dx: -32, dy: -16, direction: 'passive', side: 'left' },
      { id: 'g', name: 'G', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 16, direction: 'passive', side: 'left' },
      { id: 'k', name: 'COM-', dx: 32, dy: 0, direction: 'passive', side: 'right' }
    ]
  },
  lamp: {
    type: 'lamp',
    name: 'Incandescent Lamp',
    shortName: 'LAMP',
    category: 'interactive',
    refPrefix: 'LA',
    description: 'Thermal filament bulb with temperature-dependent resistance & glow',
    defaultParams: { nomVoltage: 12, nomPower: 1.2 },
    paramSchema: [
      { key: 'nomVoltage', label: 'Rated V', unit: 'V', kind: 'si' },
      { key: 'nomPower', label: 'Rated W', unit: 'W', kind: 'si' }
    ],
    pins: twoPin('a', 'b')
  },
  sevenSeg: {
    type: 'sevenSeg',
    name: '7-Segment LED Display',
    shortName: '7SEG',
    category: 'interactive',
    refPrefix: 'DISP',
    description: 'Common-Anode or Common-Cathode 7-segment display (a-g, dp, COM)',
    defaultParams: { commonAnode: 1, color: 'red', vf: 1.9 },
    paramSchema: [
      { key: 'commonAnode', label: 'Topology', kind: 'select', options: [
        { value: 1, label: 'Common Anode (7447)' },
        { value: 0, label: 'Common Cathode (7448)' }
      ]},
      { key: 'color', label: 'LED Color', kind: 'select', options: [
        { value: 'red', label: 'Red' },
        { value: 'green', label: 'Green' },
        { value: 'amber', label: 'Amber' },
        { value: 'blue', label: 'Blue' }
      ]}
    ],
    pins: [
      { id: 'a', name: 'a', dx: -48, dy: -48, direction: 'passive', side: 'left' },
      { id: 'b', name: 'b', dx: -48, dy: -32, direction: 'passive', side: 'left' },
      { id: 'c', name: 'c', dx: -48, dy: -16, direction: 'passive', side: 'left' },
      { id: 'd', name: 'd', dx: -48, dy: 0, direction: 'passive', side: 'left' },
      { id: 'e', name: 'e', dx: -48, dy: 16, direction: 'passive', side: 'left' },
      { id: 'f', name: 'f', dx: -48, dy: 32, direction: 'passive', side: 'left' },
      { id: 'g', name: 'g', dx: -48, dy: 48, direction: 'passive', side: 'left' },
      { id: 'dp', name: 'dp', dx: 48, dy: 48, direction: 'passive', side: 'right' },
      { id: 'com', name: 'COM', dx: 48, dy: -48, direction: 'power', side: 'right' }
    ]
  },
  hexDisplay: {
    type: 'hexDisplay',
    name: '4-Bit Hex Display',
    shortName: 'HEX',
    category: 'interactive',
    refPrefix: 'HEX',
    description: '4-bit digital input hex readout (0–F)',
    defaultParams: { vThresh: 2.0 },
    paramSchema: [{ key: 'vThresh', label: 'Threshold', unit: 'V', kind: 'si' }],
    pins: [
      { id: 'd0', name: 'D0', dx: -32, dy: -24, direction: 'input', side: 'left' },
      { id: 'd1', name: 'D1', dx: -32, dy: -8, direction: 'input', side: 'left' },
      { id: 'd2', name: 'D2', dx: -32, dy: 8, direction: 'input', side: 'left' },
      { id: 'd3', name: 'D3', dx: -32, dy: 24, direction: 'input', side: 'left' }
    ]
  },
  logicProbe: {
    type: 'logicProbe',
    name: 'Logic Probe',
    shortName: 'LPRB',
    category: 'interactive',
    refPrefix: 'PRB',
    description: 'Displays HI / LO / MID logic state at a node',
    defaultParams: { vil: 0.8, vih: 2.0 },
    paramSchema: [],
    pins: [{ id: 'in', name: 'IN', dx: -16, dy: 0, direction: 'input', side: 'left' }]
  },
  speaker: {
    type: 'speaker',
    name: 'Speaker / Buzzer',
    shortName: 'SPK',
    category: 'interactive',
    refPrefix: 'LS',
    description: '8Ω audio transducer with Web Audio live playback',
    defaultParams: { impedance: 8, muted: 0 },
    paramSchema: [
      { key: 'impedance', label: 'Impedance', unit: 'Ω', kind: 'si' },
      { key: 'muted', label: 'Muted', kind: 'boolean' }
    ],
    pins: twoPin('+', '-')
  },

  // === SEMICONDUCTORS ===
  diode: {
    type: 'diode',
    name: 'Diode',
    shortName: 'D',
    category: 'semiconductors',
    refPrefix: 'D',
    hotkey: 'D',
    description: 'Shockley diode with junction capacitance & preset models',
    defaultParams: { is: 2.52e-9, n: 1.752, rs: 0.568, bv: 75, cjo: 4e-12 },
    defaultPreset: '1N4148',
    presets: ['1N4148', '1N4007', '1N5819'],
    paramSchema: [
      { key: 'is', label: 'Sat Current Is', unit: 'A', kind: 'si' },
      { key: 'n', label: 'Ideality n', kind: 'number' },
      { key: 'rs', label: 'Series Rs', unit: 'Ω', kind: 'si' },
      { key: 'bv', label: 'Breakdown Bv', unit: 'V', kind: 'si' }
    ],
    pins: twoPin('anode', 'cathode')
  },
  zener: {
    type: 'zener',
    name: 'Zener Diode',
    shortName: 'DZ',
    category: 'semiconductors',
    refPrefix: 'DZ',
    description: 'Zener voltage reference diode (default 1N4733A 5.1V)',
    defaultParams: { is: 1e-12, n: 1.5, rs: 2, bv: 5.1, ibv: 5e-3 },
    defaultPreset: '1N4733A',
    presets: ['1N4733A (5.1V)', '1N4728A (3.3V)', '1N4742A (12V)'],
    paramSchema: [
      { key: 'bv', label: 'Zener Vz', unit: 'V', kind: 'si' },
      { key: 'rs', label: 'Zener Zzt', unit: 'Ω', kind: 'si' }
    ],
    pins: twoPin('anode', 'cathode')
  },
  npn: {
    type: 'npn',
    name: 'NPN BJT',
    shortName: 'NPN',
    category: 'semiconductors',
    refPrefix: 'Q',
    hotkey: 'Q',
    description: 'Ebers-Moll NPN bipolar transistor with Early effect & Cbe/Cbc',
    defaultParams: { bf: 200, br: 3, is: 1.434e-14, vaf: 74, cje: 22e-12, cjc: 8e-12 },
    defaultPreset: '2N2222',
    presets: ['2N2222', '2N3904', 'BC547'],
    paramSchema: [
      { key: 'bf', label: 'Beta (βF)', kind: 'number' },
      { key: 'vaf', label: 'Early VAF', unit: 'V', kind: 'si' },
      { key: 'is', label: 'Is', unit: 'A', kind: 'si' }
    ],
    pins: [
      { id: 'b', name: 'B', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'c', name: 'C', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 'e', name: 'E', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  pnp: {
    type: 'pnp',
    name: 'PNP BJT',
    shortName: 'PNP',
    category: 'semiconductors',
    refPrefix: 'Q',
    description: 'Ebers-Moll PNP bipolar transistor',
    defaultParams: { bf: 180, br: 3, is: 6.5e-15, vaf: 60, cje: 20e-12, cjc: 8e-12 },
    defaultPreset: '2N2907',
    presets: ['2N2907', '2N3906', 'BC557'],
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
  nmos: {
    type: 'nmos',
    name: 'N-Channel MOSFET',
    shortName: 'NMOS',
    category: 'semiconductors',
    refPrefix: 'M',
    description: 'Symmetric Level-1 Shichman-Hodges NMOS with λ & Cgs/Cgd',
    defaultParams: { vth: 2.1, kp: 0.35, lambda: 0.02, rdson: 0, cgs: 50e-12, cgd: 15e-12 },
    defaultPreset: '2N7000',
    presets: ['2N7000', 'IRF540N'],
    paramSchema: [
      { key: 'vth', label: 'Threshold Vth', unit: 'V', kind: 'si' },
      { key: 'kp', label: 'Kp (A/V²)', kind: 'number' },
      { key: 'lambda', label: 'Lambda λ', kind: 'number' }
    ],
    pins: [
      { id: 'g', name: 'G', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'd', name: 'D', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 's', name: 'S', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  pmos: {
    type: 'pmos',
    name: 'P-Channel MOSFET',
    shortName: 'PMOS',
    category: 'semiconductors',
    refPrefix: 'M',
    description: 'Symmetric Level-1 PMOS',
    defaultParams: { vth: -2.2, kp: 0.25, lambda: 0.02, cgs: 50e-12, cgd: 15e-12 },
    defaultPreset: 'BS250',
    presets: ['BS250', 'IRF9540'],
    paramSchema: [
      { key: 'vth', label: 'Threshold Vth', unit: 'V', kind: 'si' },
      { key: 'kp', label: 'Kp (A/V²)', kind: 'number' }
    ],
    pins: [
      { id: 'g', name: 'G', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 's', name: 'S', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 'd', name: 'D', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },
  njfet: {
    type: 'njfet',
    name: 'N-Channel JFET',
    shortName: 'JFET',
    category: 'semiconductors',
    refPrefix: 'J',
    description: 'Level-1 N-JFET (2N5457)',
    defaultParams: { vto: -1.8, beta: 1.3e-3, lambda: 0.01 },
    defaultPreset: '2N5457',
    presets: ['2N5457'],
    paramSchema: [
      { key: 'vto', label: 'Pinch-off Vp', unit: 'V', kind: 'si' },
      { key: 'beta', label: 'Beta (A/V²)', kind: 'number' }
    ],
    pins: [
      { id: 'g', name: 'G', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'd', name: 'D', dx: 16, dy: -32, direction: 'passive', side: 'top' },
      { id: 's', name: 'S', dx: 16, dy: 32, direction: 'passive', side: 'bottom' }
    ]
  },

  // === ANALOG & HYBRID ICs ===
  opamp: {
    type: 'opamp',
    name: 'Operational Amplifier',
    shortName: 'OPAMP',
    category: 'analogIcs',
    refPrefix: 'U',
    hotkey: 'A',
    description: 'Ideal or finite-GBW/slew/rail-clamped macromodel Op-Amp',
    defaultParams: { aol: 1e5, gbw: 3e6, slewRate: 13e6, rIn: 1e12, rOut: 50, vPlus: 15, vMinus: -15, en: 18e-9, ideal: 0 },
    defaultPreset: 'TL072',
    presets: ['Ideal', 'LM741', 'LM358', 'TL072', 'NE5532'],
    paramSchema: [
      { key: 'ideal', label: 'Ideal Mode', kind: 'boolean' },
      { key: 'aol', label: 'Open-Loop Aol', kind: 'si' },
      { key: 'gbw', label: 'GBW', unit: 'Hz', kind: 'si' },
      { key: 'slewRate', label: 'Slew Rate', unit: 'V/s', kind: 'si' },
      { key: 'vPlus', label: 'Rail V+', unit: 'V', kind: 'si' },
      { key: 'vMinus', label: 'Rail V-', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'vp', name: '+', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'vn', name: '-', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'out', name: 'OUT', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  comparator: {
    type: 'comparator',
    name: 'Comparator (LM393)',
    shortName: 'CMP',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'High-speed comparator with open-collector or push-pull output',
    defaultParams: { vHigh: 5, vLow: 0, gain: 2e5, openCollector: 1 },
    defaultPreset: 'LM393',
    paramSchema: [
      { key: 'vHigh', label: 'V High', unit: 'V', kind: 'si' },
      { key: 'openCollector', label: 'Open Collector', kind: 'boolean' }
    ],
    pins: [
      { id: 'vp', name: '+', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'vn', name: '-', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'out', name: 'OUT', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  ne555: {
    type: 'ne555',
    name: 'NE555 Timer IC',
    shortName: '555',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Precision 555 timer with internal 5k-5k-5k divider, SR latch & discharge',
    defaultParams: { rOut: 25 },
    paramSchema: [],
    pins: [
      { id: 'gnd', name: 'GND', dx: -48, dy: 32, direction: 'power', pinNumber: 1, side: 'left' },
      { id: 'trig', name: 'TRIG', dx: -48, dy: 0, direction: 'input', pinNumber: 2, side: 'left' },
      { id: 'out', name: 'OUT', dx: 48, dy: 0, direction: 'output', pinNumber: 3, side: 'right' },
      { id: 'rst', name: 'RST', dx: 0, dy: -48, direction: 'input', pinNumber: 4, side: 'top' },
      { id: 'ctrl', name: 'CTRL', dx: 48, dy: 32, direction: 'passive', pinNumber: 5, side: 'right' },
      { id: 'thrs', name: 'THRS', dx: -48, dy: -16, direction: 'input', pinNumber: 6, side: 'left' },
      { id: 'disc', name: 'DISC', dx: 48, dy: -16, direction: 'passive', pinNumber: 7, side: 'right' },
      { id: 'vcc', name: 'VCC', dx: 0, dy: -48 + 16, direction: 'power', pinNumber: 8, side: 'top' }
    ]
  },
  regulator: {
    type: 'regulator',
    name: 'Linear Regulator (7805/LM317)',
    shortName: 'REG',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Behavioral linear voltage regulator with dropout',
    defaultParams: { vOut: 5, dropout: 1.8, rOut: 0.05 },
    defaultPreset: 'LM7805',
    presets: ['LM7805 (5V)', 'LM7812 (12V)', 'LM317 (Adj)'],
    paramSchema: [
      { key: 'vOut', label: 'Regulated V', unit: 'V', kind: 'si' },
      { key: 'dropout', label: 'Dropout V', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'in', name: 'IN', dx: -32, dy: 0, direction: 'power', side: 'left' },
      { id: 'gnd', name: 'GND/ADJ', dx: 0, dy: 32, direction: 'power', side: 'bottom' },
      { id: 'out', name: 'OUT', dx: 32, dy: 0, direction: 'power', side: 'right' }
    ]
  },
  analogSwitch: {
    type: 'analogSwitch',
    name: 'Analog Switch (CD4066)',
    shortName: 'ASW',
    category: 'analogIcs',
    refPrefix: 'U',
    description: 'Voltage-controlled bidirectional analog switch',
    defaultParams: { vThresh: 2.5, rOn: 50, rOff: 1e8 },
    paramSchema: [
      { key: 'vThresh', label: 'Ctrl Vth', unit: 'V', kind: 'si' },
      { key: 'rOn', label: 'Ron', unit: 'Ω', kind: 'si' }
    ],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: 0, direction: 'passive', side: 'left' },
      { id: 'b', name: 'B', dx: 32, dy: 0, direction: 'passive', side: 'right' },
      { id: 'ctrl', name: 'EN', dx: 0, dy: -32, direction: 'input', side: 'top' }
    ]
  },

  // === DIGITAL & 74-SERIES ICs ===
  logicInput: {
    type: 'logicInput',
    name: 'Logic Toggle Input',
    shortName: 'DIN',
    category: 'digital74xx',
    refPrefix: 'IN',
    description: 'Click to toggle 0 / 1 digital voltage source',
    defaultParams: { state: 0, vHigh: 5, vLow: 0 },
    interactiveControl: 'toggle',
    paramSchema: [
      { key: 'state', label: 'State (0/1)', kind: 'boolean' },
      { key: 'vHigh', label: 'V High', unit: 'V', kind: 'si' }
    ],
    pins: [{ id: 'out', name: 'Q', dx: 16, dy: 0, direction: 'output', side: 'right' }]
  },
  logicOutput: {
    type: 'logicOutput',
    name: 'Logic LED Indicator',
    shortName: 'DOUT',
    category: 'digital74xx',
    refPrefix: 'OUT',
    description: 'High-Z digital indicator (0 / 1)',
    defaultParams: { vThresh: 2.0 },
    paramSchema: [{ key: 'vThresh', label: 'Threshold', unit: 'V', kind: 'si' }],
    pins: [{ id: 'in', name: 'D', dx: -16, dy: 0, direction: 'input', side: 'left' }]
  },
  clock: {
    type: 'clock',
    name: 'Digital Clock',
    shortName: 'CLK',
    category: 'digital74xx',
    refPrefix: 'CLK',
    description: 'Square-wave digital clock source',
    defaultParams: { freq: 2, vHigh: 5, vLow: 0, duty: 0.5 },
    paramSchema: [
      { key: 'freq', label: 'Frequency', unit: 'Hz', kind: 'si' },
      { key: 'vHigh', label: 'V High', unit: 'V', kind: 'si' },
      { key: 'duty', label: 'Duty (0–1)', kind: 'number' }
    ],
    pins: [{ id: 'out', name: 'CLK', dx: 16, dy: 0, direction: 'output', side: 'right' }]
  },
  gateNot: {
    type: 'gateNot',
    name: 'NOT Gate (Inverter)',
    shortName: 'NOT',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Single CMOS/TTL inverter (event-driven t_pd)',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC (CMOS 5V)' }, { value: '74LS', label: '74LS (TTL)' }] }],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  gateAnd: {
    type: 'gateAnd',
    name: 'AND Gate',
    shortName: 'AND',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '2-input AND gate',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  gateNand: {
    type: 'gateNand',
    name: 'NAND Gate',
    shortName: 'NAND',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '2-input NAND gate',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  gateOr: {
    type: 'gateOr',
    name: 'OR Gate',
    shortName: 'OR',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '2-input OR gate',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  gateNor: {
    type: 'gateNor',
    name: 'NOR Gate',
    shortName: 'NOR',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '2-input NOR gate',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  gateXor: {
    type: 'gateXor',
    name: 'XOR Gate',
    shortName: 'XOR',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '2-input XOR gate',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  gateXnor: {
    type: 'gateXnor',
    name: 'XNOR Gate',
    shortName: 'XNOR',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '2-input XNOR gate',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  schmittInv: {
    type: 'schmittInv',
    name: 'Schmitt Trigger Inverter',
    shortName: 'SCHM',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Hysteretic Schmitt inverter (74HC14)',
    defaultParams: { family: '74HC', tpd: 10e-9, vtPlus: 2.9, vtMinus: 1.9 },
    paramSchema: [
      { key: 'vtPlus', label: 'Vt+', unit: 'V', kind: 'si' },
      { key: 'vtMinus', label: 'Vt-', unit: 'V', kind: 'si' }
    ],
    pins: [
      { id: 'a', name: 'A', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'y', name: 'Y', dx: 32, dy: 0, direction: 'output', side: 'right' }
    ]
  },
  dff: {
    type: 'dff',
    name: 'D Flip-Flop',
    shortName: 'DFF',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Rising-edge D flip-flop with async active-low PRE/CLR',
    defaultParams: { family: '74HC', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }],
    pins: [
      { id: 'd', name: 'D', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'clk', name: 'CLK', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'pre', name: '~PRE', dx: 0, dy: -32, direction: 'input', side: 'top' },
      { id: 'clr', name: '~CLR', dx: 0, dy: 32, direction: 'input', side: 'bottom' },
      { id: 'q', name: 'Q', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'qn', name: '~Q', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },
  jkff: {
    type: 'jkff',
    name: 'JK Flip-Flop',
    shortName: 'JKFF',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Falling-edge JK flip-flop with ~CLR',
    defaultParams: { family: '74LS', tpd: 10e-9 },
    paramSchema: [{ key: 'family', label: 'Logic Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }],
    pins: [
      { id: 'j', name: 'J', dx: -32, dy: -16, direction: 'input', side: 'left' },
      { id: 'clk', name: 'CLK', dx: -32, dy: 0, direction: 'input', side: 'left' },
      { id: 'k', name: 'K', dx: -32, dy: 16, direction: 'input', side: 'left' },
      { id: 'clr', name: '~CLR', dx: 0, dy: 32, direction: 'input', side: 'bottom' },
      { id: 'q', name: 'Q', dx: 32, dy: -16, direction: 'output', side: 'right' },
      { id: 'qn', name: '~Q', dx: 32, dy: 16, direction: 'output', side: 'right' }
    ]
  },

  // === 74-SERIES PACKAGES (Hybrid Functional + Physical DIP Toggle) ===
  ic7400: {
    type: 'ic7400',
    name: '7400 Quad 2-Input NAND',
    shortName: '7400',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Quad 2-input NAND IC (Functional or 14-pin DIP)',
    defaultParams: { family: '74HC', tpd: 10e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }
    ],
    pins: [
      { id: '1a', name: '1A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: '1b', name: '1B', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: '1y', name: '1Y', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: '2a', name: '2A', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: '2b', name: '2B', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: '2y', name: '2Y', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: '3a', name: '3A', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: '3b', name: '3B', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: '3y', name: '3Y', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: '4a', name: '4A', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: '4b', name: '4B', dx: -48, dy: 64, direction: 'input', side: 'left' },
      { id: '4y', name: '4Y', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'])
  },
  ic7402: {
    type: 'ic7402',
    name: '7402 Quad 2-Input NOR',
    shortName: '7402',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Quad 2-input NOR IC (Functional or 14-pin DIP)',
    defaultParams: { family: '74HC', tpd: 10e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }
    ],
    pins: [
      { id: '1a', name: '1A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: '1b', name: '1B', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: '1y', name: '1Y', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: '2a', name: '2A', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: '2b', name: '2B', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: '2y', name: '2Y', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: '3a', name: '3A', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: '3b', name: '3B', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: '3y', name: '3Y', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: '4a', name: '4A', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: '4b', name: '4B', dx: -48, dy: 64, direction: 'input', side: 'left' },
      { id: '4y', name: '4Y', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['1Y', '1A', '1B', '2Y', '2A', '2B', 'GND', '3A', '3B', '3Y', '4A', '4B', '4Y', 'VCC'])
  },
  ic7404: {
    type: 'ic7404',
    name: '7404 Hex Inverter',
    shortName: '7404',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Hex Inverter IC (Functional or 14-pin DIP)',
    defaultParams: { family: '74HC', tpd: 10e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }
    ],
    pins: [
      { id: '1a', name: '1A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: '1y', name: '1Y', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: '2a', name: '2A', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: '2y', name: '2Y', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: '3a', name: '3A', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: '3y', name: '3Y', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: '4a', name: '4A', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: '4y', name: '4Y', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: '5a', name: '5A', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: '5y', name: '5Y', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: '6a', name: '6A', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: '6y', name: '6Y', dx: 48, dy: 32, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['1A', '1Y', '2A', '2Y', '3A', '3Y', 'GND', '4Y', '4A', '5Y', '5A', '6Y', '6A', 'VCC'])
  },
  ic7408: {
    type: 'ic7408',
    name: '7408 Quad 2-Input AND',
    shortName: '7408',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Quad 2-input AND IC',
    defaultParams: { family: '74HC', tpd: 10e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }
    ],
    pins: [
      { id: '1a', name: '1A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: '1b', name: '1B', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: '1y', name: '1Y', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: '2a', name: '2A', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: '2b', name: '2B', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: '2y', name: '2Y', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: '3a', name: '3A', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: '3b', name: '3B', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: '3y', name: '3Y', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: '4a', name: '4A', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: '4b', name: '4B', dx: -48, dy: 64, direction: 'input', side: 'left' },
      { id: '4y', name: '4Y', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'])
  },
  ic7432: {
    type: 'ic7432',
    name: '7432 Quad 2-Input OR',
    shortName: '7432',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Quad 2-input OR IC',
    defaultParams: { family: '74HC', tpd: 10e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }
    ],
    pins: [
      { id: '1a', name: '1A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: '1b', name: '1B', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: '1y', name: '1Y', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: '2a', name: '2A', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: '2b', name: '2B', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: '2y', name: '2Y', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: '3a', name: '3A', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: '3b', name: '3B', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: '3y', name: '3Y', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: '4a', name: '4A', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: '4b', name: '4B', dx: -48, dy: 64, direction: 'input', side: 'left' },
      { id: '4y', name: '4Y', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'])
  },
  ic7486: {
    type: 'ic7486',
    name: '7486 Quad 2-Input XOR',
    shortName: '7486',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Quad 2-input XOR IC',
    defaultParams: { family: '74HC', tpd: 10e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74HC', label: '74HC' }, { value: '74LS', label: '74LS' }] }
    ],
    pins: [
      { id: '1a', name: '1A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: '1b', name: '1B', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: '1y', name: '1Y', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: '2a', name: '2A', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: '2b', name: '2B', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: '2y', name: '2Y', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: '3a', name: '3A', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: '3b', name: '3B', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: '3y', name: '3Y', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: '4a', name: '4A', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: '4b', name: '4B', dx: -48, dy: 64, direction: 'input', side: 'left' },
      { id: '4y', name: '4Y', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'])
  },
  ic7447: {
    type: 'ic7447',
    name: '7447 BCD-to-7-Seg (CA)',
    shortName: '7447',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'BCD-to-7-Segment decoder with active-low open-collector outputs (drives Common Anode)',
    defaultParams: { family: '74LS', tpd: 15e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74LS', label: '74LS (Open-Collector)' }, { value: '74HC', label: '74HC' }] }
    ],
    pins: [
      { id: 'a', name: 'A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'c', name: 'C', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'd', name: 'D', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'lt', name: '~LT', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'rbi', name: '~RBI', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'bi', name: '~BI', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: 'oa', name: '~a', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: 'ob', name: '~b', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'oc', name: '~c', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'od', name: '~d', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'oe', name: '~e', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: 'of', name: '~f', dx: 48, dy: 32, direction: 'output', side: 'right' },
      { id: 'og', name: '~g', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ],
    // Real 7447 16-pin DIP: 1=B, 2=C, 3=~LT, 4=~BI/RBO, 5=~RBI, 6=D, 7=A, 8=GND, 9=~e, 10=~d, 11=~c, 12=~b, 13=~a, 14=~g, 15=~f, 16=VCC
    dipPins: makeDipPins(['B', 'C', '~LT', '~BI', '~RBI', 'D', 'A', 'GND', '~e', '~d', '~c', '~b', '~a', '~g', '~f', 'VCC'])
  },
  ic7448: {
    type: 'ic7448',
    name: '7448 BCD-to-7-Seg (CC)',
    shortName: '7448',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'BCD-to-7-Segment decoder with active-high outputs (drives Common Cathode)',
    defaultParams: { family: '74LS', tpd: 15e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74LS', label: '74LS' }, { value: '74HC', label: '74HC' }] }
    ],
    pins: [
      { id: 'a', name: 'A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'c', name: 'C', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'd', name: 'D', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'lt', name: '~LT', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'rbi', name: '~RBI', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'bi', name: '~BI', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: 'oa', name: 'a', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: 'ob', name: 'b', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'oc', name: 'c', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'od', name: 'd', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'oe', name: 'e', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: 'of', name: 'f', dx: 48, dy: 32, direction: 'output', side: 'right' },
      { id: 'og', name: 'g', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['B', 'C', '~LT', '~BI', '~RBI', 'D', 'A', 'GND', 'e', 'd', 'c', 'b', 'a', 'g', 'f', 'VCC'])
  },
  ic7490: {
    type: 'ic7490',
    name: '7490 Decade Counter',
    shortName: '7490',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '4-bit BCD decade counter (÷2 + ÷5 stages, R0/R9 resets)',
    defaultParams: { family: '74LS', tpd: 12e-9, dipMode: 0 },
    paramSchema: [
      { key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' },
      { key: 'family', label: 'Family', kind: 'select', options: [{ value: '74LS', label: '74LS' }, { value: '74HC', label: '74HC' }] }
    ],
    pins: [
      { id: 'cka', name: 'CKA', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'ckb', name: 'CKB', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'r01', name: 'R0(1)', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'r02', name: 'R0(2)', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'r91', name: 'R9(1)', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'r92', name: 'R9(2)', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: 'qa', name: 'QA', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'qb', name: 'QB', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'qc', name: 'QC', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'qd', name: 'QD', dx: 48, dy: 16, direction: 'output', side: 'right' }
    ],
    // Real 7490 14-pin DIP: 1=CKB, 2=R01, 3=R02, 4=NC, 5=VCC, 6=R91, 7=R92, 8=QC, 9=QB, 10=GND, 11=QD, 12=QA, 13=NC, 14=CKA
    dipPins: makeDipPins(['CKB', 'R0(1)', 'R0(2)', 'NC1', 'VCC', 'R9(1)', 'R9(2)', 'QC', 'QB', 'GND', 'QD', 'QA', 'NC2', 'CKA'])
  },
  ic7493: {
    type: 'ic7493',
    name: '7493 4-Bit Binary Counter',
    shortName: '7493',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '4-bit binary ripple counter (0–15)',
    defaultParams: { family: '74LS', tpd: 12e-9, dipMode: 0 },
    paramSchema: [{ key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' }],
    pins: [
      { id: 'cka', name: 'CKA', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'ckb', name: 'CKB', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'r01', name: 'R0(1)', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'r02', name: 'R0(2)', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'qa', name: 'QA', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'qb', name: 'QB', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'qc', name: 'QC', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'qd', name: 'QD', dx: 48, dy: 16, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['CKB', 'R0(1)', 'R0(2)', 'NC1', 'VCC', 'NC2', 'NC3', 'QC', 'QB', 'GND', 'QD', 'QA', 'NC4', 'CKA'])
  },
  ic7474: {
    type: 'ic7474',
    name: '7474 Dual D Flip-Flop',
    shortName: '7474',
    category: 'digital74xx',
    refPrefix: 'U',
    description: 'Dual positive-edge D flip-flop with ~PRE/~CLR',
    defaultParams: { family: '74HC', tpd: 10e-9, dipMode: 0 },
    paramSchema: [{ key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' }],
    pins: [
      { id: '1d', name: '1D', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: '1clk', name: '1CLK', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: '1pre', name: '~1PRE', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: '1clr', name: '~1CLR', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: '1q', name: '1Q', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: '1qn', name: '~1Q', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: '2d', name: '2D', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: '2clk', name: '2CLK', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: '2pre', name: '~2PRE', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: '2clr', name: '~2CLR', dx: -48, dy: 64, direction: 'input', side: 'left' },
      { id: '2q', name: '2Q', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: '2qn', name: '~2Q', dx: 48, dy: 32, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['~1CLR', '1D', '1CLK', '~1PRE', '1Q', '~1Q', 'GND', '~2Q', '2Q', '~2PRE', '2CLK', '2D', '~2CLR', 'VCC'])
  },
  ic74138: {
    type: 'ic74138',
    name: '74138 3-to-8 Decoder',
    shortName: '74138',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '3-to-8 line decoder/demultiplexer with active-low outputs',
    defaultParams: { family: '74HC', tpd: 12e-9, dipMode: 0 },
    paramSchema: [{ key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' }],
    pins: [
      { id: 'a', name: 'A', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: 'b', name: 'B', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'c', name: 'C', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'g1', name: 'G1', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'g2a', name: '~G2A', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'g2b', name: '~G2B', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'y0', name: '~Y0', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: 'y1', name: '~Y1', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'y2', name: '~Y2', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'y3', name: '~Y3', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'y4', name: '~Y4', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: 'y5', name: '~Y5', dx: 48, dy: 32, direction: 'output', side: 'right' },
      { id: 'y6', name: '~Y6', dx: 48, dy: 48, direction: 'output', side: 'right' },
      { id: 'y7', name: '~Y7', dx: 48, dy: 64, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['A', 'B', 'C', '~G2A', '~G2B', 'G1', '~Y7', 'GND', '~Y6', '~Y5', '~Y4', '~Y3', '~Y2', '~Y1', '~Y0', 'VCC'])
  },
  ic74151: {
    type: 'ic74151',
    name: '74151 8-to-1 Multiplexer',
    shortName: '74151',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '8-input multiplexer with complementary outputs Y & W',
    defaultParams: { family: '74HC', tpd: 12e-9, dipMode: 0 },
    paramSchema: [{ key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' }],
    pins: [
      { id: 'd0', name: 'D0', dx: -48, dy: -48, direction: 'input', side: 'left' },
      { id: 'd1', name: 'D1', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'd2', name: 'D2', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'd3', name: 'D3', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'd4', name: 'D4', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'd5', name: 'D5', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'd6', name: 'D6', dx: -48, dy: 48, direction: 'input', side: 'left' },
      { id: 'd7', name: 'D7', dx: -48, dy: 64, direction: 'input', side: 'left' },
      { id: 's0', name: 'S0', dx: 48, dy: -48, direction: 'input', side: 'right' },
      { id: 's1', name: 'S1', dx: 48, dy: -32, direction: 'input', side: 'right' },
      { id: 's2', name: 'S2', dx: 48, dy: -16, direction: 'input', side: 'right' },
      { id: 'en', name: '~EN', dx: 48, dy: 0, direction: 'input', side: 'right' },
      { id: 'y', name: 'Y', dx: 48, dy: 32, direction: 'output', side: 'right' },
      { id: 'w', name: '~W', dx: 48, dy: 48, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['D3', 'D2', 'D1', 'D0', 'Y', '~W', '~EN', 'GND', 'S2', 'S1', 'S0', 'D7', 'D6', 'D5', 'D4', 'VCC'])
  },
  ic74595: {
    type: 'ic74595',
    name: '74595 8-Bit Shift Register',
    shortName: '74595',
    category: 'digital74xx',
    refPrefix: 'U',
    description: '8-bit SIPO shift register with storage latch & ~OE',
    defaultParams: { family: '74HC', tpd: 12e-9, dipMode: 0 },
    paramSchema: [{ key: 'dipMode', label: 'Physical DIP Pinout', kind: 'boolean' }],
    pins: [
      { id: 'ser', name: 'SER', dx: -48, dy: -32, direction: 'input', side: 'left' },
      { id: 'srclk', name: 'SRCLK', dx: -48, dy: -16, direction: 'input', side: 'left' },
      { id: 'rclk', name: 'RCLK', dx: -48, dy: 0, direction: 'input', side: 'left' },
      { id: 'srclr', name: '~SRCLR', dx: -48, dy: 16, direction: 'input', side: 'left' },
      { id: 'oe', name: '~OE', dx: -48, dy: 32, direction: 'input', side: 'left' },
      { id: 'qa', name: 'QA', dx: 48, dy: -48, direction: 'output', side: 'right' },
      { id: 'qb', name: 'QB', dx: 48, dy: -32, direction: 'output', side: 'right' },
      { id: 'qc', name: 'QC', dx: 48, dy: -16, direction: 'output', side: 'right' },
      { id: 'qd', name: 'QD', dx: 48, dy: 0, direction: 'output', side: 'right' },
      { id: 'qe', name: 'QE', dx: 48, dy: 16, direction: 'output', side: 'right' },
      { id: 'qf', name: 'QF', dx: 48, dy: 32, direction: 'output', side: 'right' },
      { id: 'qg', name: 'QG', dx: 48, dy: 48, direction: 'output', side: 'right' },
      { id: 'qh', name: 'QH', dx: 48, dy: 64, direction: 'output', side: 'right' }
    ],
    dipPins: makeDipPins(['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', "QH'", '~SRCLR', 'SRCLK', 'RCLK', '~OE', 'SER', 'QA', 'VCC'])
  },

  // === SUBCIRCUIT ===
  subckt: {
    type: 'subckt',
    name: 'Subcircuit Block',
    shortName: 'SUBCKT',
    category: 'analogIcs',
    refPrefix: 'X',
    description: 'Reusable hierarchical subcircuit block (.subckt)',
    defaultParams: {},
    paramSchema: [],
    pins: [
      { id: 'in', name: 'IN', dx: -48, dy: 0, direction: 'passive', side: 'left' },
      { id: 'out', name: 'OUT', dx: 48, dy: 0, direction: 'passive', side: 'right' }
    ]
  },
  ...EXTRA_CATALOG
};
