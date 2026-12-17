import type { CompiledCircuit, CompiledIsland } from '../compiler/topology';
import { createDeviceState, type DeviceModel, type DeviceState } from '../devices/interface';
import { getDeviceModel } from '../devices/registry';
import { MnaMatrix } from '../math/mnaMatrix';
import { getComponentPins } from '../model/subcircuit';
import type { CircuitDocument, ComponentInstance, PinDef } from '../model/types';

export interface IslandDeviceSlot {
  comp: ComponentInstance;
  model: DeviceModel;
  pins: PinDef[];
  /** Local 1-based node IDs for each pin (0 = GND) */
  localNodes: number[];
  /** Global 1-based node IDs for each pin (0 = GND) */
  globalNodes: number[];
  /** 0-based MNA matrix row indices for extra branch variables */
  extraRows: number[];
  /** Local 1-based internal node IDs */
  internalNodes: number[];
  state: DeviceState;
}

export interface IslandRuntime {
  island: CompiledIsland;
  localNodeCount: number;
  totalVars: number;
  mna: MnaMatrix;
  x: Float64Array;
  xPrev: Float64Array;
  slots: IslandDeviceSlot[];
  isNonlinear: boolean;
  isDynamic: boolean;
  hasDigital: boolean;
  localBleedNodes: number[];
  linearFactored: boolean;
  cachedMethod?: string;
  cachedDt?: number;
}

export function buildIslandRuntimes(compiled: CompiledCircuit, _doc: CircuitDocument): IslandRuntime[] {
  const runtimes: IslandRuntime[] = [];

  for (const island of compiled.islands) {
    let nextLocalNode = island.globalNodeIds.length + 1;
    const preSlots: Array<{
      comp: ComponentInstance;
      model: DeviceModel;
      pins: PinDef[];
      localNodes: number[];
      globalNodes: number[];
      internalNodes: number[];
      extraCount: number;
      state: DeviceState;
    }> = [];

    let totalExtra = 0;
    let isNonlinear = false;
    let isDynamic = false;
    let hasDigital = false;

    for (const comp of island.components) {
      const model = getDeviceModel(comp.type);
      const pins = getComponentPins(comp, compiled.flatDoc);
      const globalNodes = pins.map((p) => compiled.pinNodeMap.get(`${comp.id}:${p.id}`) ?? 0);
      const localNodes = globalNodes.map((gn) => island.localNodeMap.get(gn) ?? 0);

      const intCount = model.internalNodeCount(comp);
      const internalNodes: number[] = [];
      for (let i = 0; i < intCount; i++) internalNodes.push(nextLocalNode++);

      const extraCount = model.extraVarCount(comp);
      totalExtra += extraCount;
      if (model.isNonlinear(comp)) isNonlinear = true;
      if (model.isDynamic(comp)) isDynamic = true;
      if (model.stepDigital) hasDigital = true;

      preSlots.push({
        comp,
        model,
        pins,
        localNodes,
        globalNodes,
        internalNodes,
        extraCount,
        state: createDeviceState(pins.length)
      });
    }

    const localNodeCount = nextLocalNode - 1;
    const totalVars = localNodeCount + totalExtra;
    let nextExtraRow = localNodeCount;

    const slots: IslandDeviceSlot[] = preSlots.map((ps) => {
      const extraRows: number[] = [];
      for (let i = 0; i < ps.extraCount; i++) extraRows.push(nextExtraRow++);
      return {
        comp: ps.comp,
        model: ps.model,
        pins: ps.pins,
        localNodes: ps.localNodes,
        globalNodes: ps.globalNodes,
        extraRows,
        internalNodes: ps.internalNodes,
        state: ps.state
      };
    });

    const localBleedNodes: number[] = [];
    for (const gn of compiled.bleedNodeIds) {
      const ln = island.localNodeMap.get(gn);
      if (ln && ln > 0) localBleedNodes.push(ln);
    }

    runtimes.push({
      island,
      localNodeCount,
      totalVars,
      mna: new MnaMatrix(totalVars),
      x: new Float64Array(totalVars),
      xPrev: new Float64Array(totalVars),
      slots,
      isNonlinear,
      isDynamic,
      hasDigital,
      localBleedNodes,
      linearFactored: false
    });
  }

  return runtimes;
}
