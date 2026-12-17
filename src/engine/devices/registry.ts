import type { ComponentType } from '../model/types';
import type { DeviceModel } from './interface';
import {
  CrystalModel,
  CapacitorModel,
  FuseModel,
  InductorModel,
  LdrModel,
  NtcModel,
  PotentiometerModel,
  ResistorModel,
  TLineModel,
  TransformerModel
} from './passives';
import {
  AcSourceModel,
  BatteryModel,
  BenchPsuModel,
  CccsModel,
  CcvsModel,
  CurrentSourceModel,
  DcVoltageModel,
  PowerRailModel,
  RfPortModel,
  VccsModel,
  VcvsModel
} from './sources';
import {
  DipSwitch4Model,
  DpdtModel,
  HexDisplayModel,
  LampModel,
  LedModel,
  LogicProbeModel,
  PushbuttonModel,
  RelayModel,
  RgbLedModel,
  SevenSegModel,
  SpeakerModel,
  SpdtModel,
  SpstModel
} from './interactive';
import { BjtModel, DiodeModel, JfetModel, MosfetModel } from './semiconductors';
import {
  AnalogSwitchModel,
  ComparatorModel,
  Ne555Model,
  OpAmpModel,
  RegulatorModel
} from './analogIcs';
import {
  ClockModel,
  DffModel,
  GateAndModel,
  GateNandModel,
  GateNorModel,
  GateNotModel,
  GateOrModel,
  GateXnorModel,
  GateXorModel,
  Ic7400Model,
  Ic7402Model,
  Ic7404Model,
  Ic7408Model,
  Ic74138Model,
  Ic74151Model,
  Ic7432Model,
  Ic7447Model,
  Ic7448Model,
  Ic74595Model,
  Ic7474Model,
  Ic7486Model,
  Ic7490Model,
  Ic7493Model,
  JkffModel,
  LogicInputModel,
  LogicOutputModel,
  SchmittInvModel
} from './digital74xx';

const NOOP_MODEL: DeviceModel = {
  extraVarCount: () => 0,
  internalNodeCount: () => 0,
  isNonlinear: () => false,
  isDynamic: () => false,
  updateHistory: () => {}
};

const registry = new Map<ComponentType, DeviceModel>([
  ['ground', NOOP_MODEL],
  ['noConnect', NOOP_MODEL],
  ['powerRail', PowerRailModel],
  ['resistor', ResistorModel],
  ['capacitor', CapacitorModel],
  ['polCapacitor', CapacitorModel],
  ['inductor', InductorModel],
  ['transformer', TransformerModel],
  ['potentiometer', PotentiometerModel],
  ['crystal', CrystalModel],
  ['fuse', FuseModel],
  ['tline', TLineModel],
  ['ldr', LdrModel],
  ['ntc', NtcModel],
  ['dcVoltage', DcVoltageModel],
  ['battery', BatteryModel],
  ['acSource', AcSourceModel],
  ['currentSource', CurrentSourceModel],
  ['benchPsu', BenchPsuModel],
  ['rfPort', RfPortModel],
  ['vcvs', VcvsModel],
  ['vccs', VccsModel],
  ['ccvs', CcvsModel],
  ['cccs', CccsModel],
  ['spst', SpstModel],
  ['spdt', SpdtModel],
  ['dpdt', DpdtModel],
  ['pushbutton', PushbuttonModel],
  ['dipSwitch4', DipSwitch4Model],
  ['relay', RelayModel],
  ['led', LedModel],
  ['rgbLed', RgbLedModel],
  ['lamp', LampModel],
  ['sevenSeg', SevenSegModel],
  ['hexDisplay', HexDisplayModel],
  ['logicProbe', LogicProbeModel],
  ['speaker', SpeakerModel],
  ['diode', DiodeModel],
  ['zener', DiodeModel],
  ['npn', BjtModel],
  ['pnp', BjtModel],
  ['nmos', MosfetModel],
  ['pmos', MosfetModel],
  ['njfet', JfetModel],
  ['opamp', OpAmpModel],
  ['comparator', ComparatorModel],
  ['ne555', Ne555Model],
  ['regulator', RegulatorModel],
  ['analogSwitch', AnalogSwitchModel],
  ['logicInput', LogicInputModel],
  ['logicOutput', LogicOutputModel],
  ['clock', ClockModel],
  ['gateNot', GateNotModel],
  ['gateAnd', GateAndModel],
  ['gateNand', GateNandModel],
  ['gateOr', GateOrModel],
  ['gateNor', GateNorModel],
  ['gateXor', GateXorModel],
  ['gateXnor', GateXnorModel],
  ['schmittInv', SchmittInvModel],
  ['dff', DffModel],
  ['jkff', JkffModel],
  ['ic7400', Ic7400Model],
  ['ic7402', Ic7402Model],
  ['ic7404', Ic7404Model],
  ['ic7408', Ic7408Model],
  ['ic7432', Ic7432Model],
  ['ic7486', Ic7486Model],
  ['ic7447', Ic7447Model],
  ['ic7448', Ic7448Model],
  ['ic7490', Ic7490Model],
  ['ic7493', Ic7493Model],
  ['ic7474', Ic7474Model],
  ['ic74138', Ic74138Model],
  ['ic74151', Ic74151Model],
  ['ic74595', Ic74595Model]
]);

export function registerDeviceModel(type: ComponentType, model: DeviceModel): void {
  registry.set(type, model);
}

export function getDeviceModel(type: ComponentType): DeviceModel {
  return registry.get(type) ?? NOOP_MODEL;
}
