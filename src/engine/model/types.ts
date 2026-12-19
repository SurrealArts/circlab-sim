export type ComponentCategory =
  | 'wires'
  | 'passives'
  | 'sources'
  | 'interactive'
  | 'meters'
  | 'semiconductors'
  | 'analogIcs'
  | 'digital74xx';

export type ComponentType =
  // Wires, Labels & Power
  | 'ground'
  | 'powerRail'
  | 'noConnect'
  // Passives
  | 'resistor'
  | 'capacitor'
  | 'polCapacitor'
  | 'inductor'
  | 'transformer'
  | 'tappedTransformer'
  | 'customTransformer'
  | 'timeDelayRelay'
  | 'potentiometer'
  | 'crystal'
  | 'fuse'
  | 'tline'
  | 'ldr'
  | 'ntc'
  // Sources & RF
  | 'dcVoltage'
  | 'battery'
  | 'acSource'
  | 'amSource'
  | 'fmSource'
  | 'sweepSource'
  | 'noiseSource'
  | 'antenna'
  | 'currentSource'
  | 'benchPsu'
  | 'rfPort'
  | 'vcvs'
  | 'vccs'
  | 'ccvs'
  | 'cccs'
  // Interactive Switches & Visual/Audio Outputs
  | 'spst'
  | 'spdt'
  | 'dpdt'
  | 'crossSwitch'
  | 'mbbSwitch'
  | 'pushbutton'
  | 'dipSwitch4'
  | 'relay'
  | 'led'
  | 'rgbLed'
  | 'lamp'
  | 'sevenSeg'
  | 'hexDisplay'
  | 'decimalDisplay'
  | 'logicProbe'
  | 'speaker'
  | 'dcMotor'
  | 'threePhaseMotor'
  // Meters & Annotations
  | 'voltmeter'
  | 'ammeter'
  | 'ohmmeter'
  | 'wattmeter'
  | 'stopTrigger'
  | 'testPoint'
  | 'textNote'
  // Semiconductors
  | 'diode'
  | 'zener'
  | 'varactor'
  | 'tunnelDiode'
  | 'npn'
  | 'pnp'
  | 'darlingtonNpn'
  | 'darlingtonPnp'
  | 'nmos'
  | 'pmos'
  | 'njfet'
  | 'pjfet'
  | 'ujt'
  | 'scr'
  | 'diac'
  | 'triac'
  | 'triode'
  | 'optocoupler'
  // Analog & Hybrid ICs
  | 'opamp'
  | 'comparator'
  | 'nortonAmp'
  | 'cc2'
  | 'ne555'
  | 'regulator'
  | 'analogSwitch'
  | 'analogSwitch2'
  | 'analogMux'
  | 'ota'
  | 'gyrator'
  | 'vco'
  | 'dac'
  | 'adc'
  | 'phaseComp'
  | 'monostable'
  | 'memristor'
  | 'sparkGap'
  // Digital & 74-Series ICs
  | 'logicInput'
  | 'logicOutput'
  | 'clock'
  | 'gateNot'
  | 'gateAnd'
  | 'gateNand'
  | 'gateOr'
  | 'gateNor'
  | 'gateXor'
  | 'gateXnor'
  | 'schmittInv'
  | 'schmittNonInv'
  | 'tristate'
  | 'delayBuffer'
  | 'dff'
  | 'jkff'
  | 'tff'
  | 'srLatch'
  | 'halfAdder'
  | 'fullAdder'
  | 'counter4017'
  | 'binCounter'
  | 'pisoShift'
  | 'sipoShift'
  | 'seqGen'
  | 'mux4'
  | 'demux4'
  | 'sevenSegDecoder'
  | 'ledMatrix'
  | 'sram16x4'
  | 'rom16x4'
  | 'customLogic'
  | 'ic7400'
  | 'ic7402'
  | 'ic7404'
  | 'ic7408'
  | 'ic7432'
  | 'ic7486'
  | 'ic7447'
  | 'ic7448'
  | 'ic7490'
  | 'ic7493'
  | 'ic7474'
  | 'ic74138'
  | 'ic74151'
  | 'ic74595'
  // Hierarchical Subcircuit
  | 'subckt';

export type PinDirection = 'passive' | 'input' | 'output' | 'bidirectional' | 'power';

export interface PinDef {
  id: string;
  name: string;
  /** Offset in world pixels relative to component center (grid = 16px) */
  dx: number;
  dy: number;
  direction: PinDirection;
  /** Optional physical DIP pin number (1..16) */
  pinNumber?: number;
  /** Optional label side hint for schematic rendering */
  side?: 'left' | 'right' | 'top' | 'bottom';
}

export interface ComponentRatings {
  maxPowerW?: number;
  maxCurrentA?: number;
  maxVoltageV?: number;
}

export interface ComponentInstance {
  id: string;
  refDes: string;
  type: ComponentType;
  x: number;
  y: number;
  /** 0, 90, 180, 270 degrees */
  rotation: 0 | 90 | 180 | 270;
  mirrorX?: boolean;
  mirrorY?: boolean;
  /** Numeric or string SI values / flags (e.g. resistance: 1000 or "4k7", dipMode: 0|1) */
  params: Record<string, number | string>;
  /** Real-world part preset ID (e.g., "1N4148", "2N2222", "TL072", "74LS", "74HC") */
  modelPreset?: string;
  /** Component tolerance fraction (e.g. 0.01 = 1%, 0.05 = 5%) */
  tolerance?: number;
  ratings?: ComponentRatings;
  /** For type === 'subckt' */
  subcircuitId?: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface WireSegment {
  id: string;
  points: Point[];
}

export interface NetLabel {
  id: string;
  name: string;
  x: number;
  y: number;
  isGlobalPower?: boolean;
}

export interface ProbeDef {
  id: string;
  channel: 1 | 2 | 3 | 4;
  kind: 'voltage' | 'diff' | 'current' | 'power';
  /** Net name or componentId:pinId */
  targetA: string;
  targetB?: string;
  label?: string;
  color?: string;
}

export interface TuneSliderDef {
  id: string;
  componentId: string;
  paramKey: string;
  label: string;
  min: number;
  max: number;
  logScale?: boolean;
}

export interface SubcircuitPort {
  name: string;
  dx: number;
  dy: number;
}

export interface SubcircuitDef {
  id: string;
  name: string;
  ports: SubcircuitPort[];
  components: ComponentInstance[];
  wires: WireSegment[];
  netLabels: NetLabel[];
}

export interface AnalysisConfig {
  tranStop: number;
  tranMaxStep: number;
  tranUic?: boolean;
  acStartHz: number;
  acStopHz: number;
  acPointsPerDecade: number;
  rfZ0: number;
  dcSourceId: string;
  dcStart: number;
  dcStop: number;
  dcStep: number;
  dc2SourceId?: string;
  dc2Start?: number;
  dc2Stop?: number;
  dc2Step?: number;
  noiseOutNet: string;
  noiseInSourceId: string;
  stepTargetId?: string;
  stepParamKey?: string;
  stepValues?: number[];
  monteCarloRuns: number;
  tempC: number;
}

export interface CircuitDocument {
  version: number;
  title: string;
  components: ComponentInstance[];
  wires: WireSegment[];
  netLabels: NetLabel[];
  probes: ProbeDef[];
  sliders: TuneSliderDef[];
  params: Record<string, number>;
  directives: string[];
  subcircuits: SubcircuitDef[];
  analysis?: Partial<AnalysisConfig>;
}

export interface ParamSchema {
  key: string;
  label: string;
  unit?: string;
  kind: 'si' | 'number' | 'select' | 'boolean' | 'text';
  options?: Array<{ value: string | number; label: string }>;
}

export interface ComponentCatalogEntry {
  type: ComponentType;
  name: string;
  shortName: string;
  category: ComponentCategory;
  refPrefix: string;
  hotkey?: string;
  description: string;
  defaultParams: Record<string, number | string>;
  defaultPreset?: string;
  presets?: string[];
  defaultRatings?: ComponentRatings;
  paramSchema: ParamSchema[];
  pins: PinDef[];
  /** Optional physical DIP pins when params.dipMode === 1 */
  dipPins?: PinDef[];
  interactiveControl?: 'toggle' | 'momentary' | 'slider' | 'dip4';
}

export const DEFAULT_ANALYSIS_CONFIG: AnalysisConfig = {
  tranStop: 0.01,
  tranMaxStep: 20e-6,
  acStartHz: 10,
  acStopHz: 1e6,
  acPointsPerDecade: 24,
  rfZ0: 50,
  dcSourceId: 'V1',
  dcStart: 0,
  dcStop: 10,
  dcStep: 0.1,
  noiseOutNet: 'OUT',
  noiseInSourceId: 'V1',
  monteCarloRuns: 40,
  tempC: 27
};
