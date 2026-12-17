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
  ['analogSwitch', AnalogSwitchModel]
]);

export function registerDeviceModel(type: ComponentType, model: DeviceModel): void {
  registry.set(type, model);
}

export function getDeviceModel(type: ComponentType): DeviceModel {
  return registry.get(type) ?? NOOP_MODEL;
}
