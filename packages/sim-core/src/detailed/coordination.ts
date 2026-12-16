/**
 * Phase 6 protection-coordination report. Prospective bolted-fault current = pack open-circuit voltage / series resistance from
 * the cells to the fault (inductance and polarisation neglected, so the first instant). Resistances are read from a built plant;
 * wiring resistance (not in the netlist except the PV cable) is added from ASSUMED lengths below.
 */
import { defaultParams } from '../params';
import type { DesignParams } from '../types';
import { DcMotor } from './components/motor';
import { Fuse, LFP_OCV } from './components';
import { buildLoadPlant } from './plant';
import type { FaultNode } from './faults';

/** ASSUMED wiring: one-way length (m) and cross-section (mm2); the loop is twice the length. */
export const ASSUMED_WIRING: Record<string, { len_m: number; mm2: number }> = {
  battery: { len_m: 0.5, mm2: 6 }, bus: { len_m: 0.5, mm2: 6 }, loadBus: { len_m: 1, mm2: 4 }, branch: { len_m: 3, mm2: 1.5 }, control: { len_m: 1, mm2: 0.75 },
};

export interface DeviceTime { device: string; t_s: number }
export interface CoordinationRow {
  node: FaultNode; wiring: 'none' | 'assumed'; r_ohm: number; i_A: number;
  expected: string; devices: DeviceTime[]; first: string; t_s: number; i2t_A2s: number; selective: boolean;
}

/** Series devices and wiring from the battery to each fault node. Branch fuses come from the design (`LoadDef.fuse`), so editing a load's fuse changes the report. */
function pathsFor(d: DesignParams): { node: FaultNode; series: string[]; wires: string[]; expected: string }[] {
  const fuse = (id: string, dflt: string) => d.loads.find((l) => l.id === id)?.fuse ?? dflt;
  return [
    { node: 'BT1-terminal', series: [], wires: [], expected: 'BMS' },
    { node: 'F4-load-side', series: ['F4'], wires: ['battery'], expected: 'F4' },
    { node: 'BB1', series: ['F4', 'S3', 'Sh3'], wires: ['battery', 'bus'], expected: 'F4' },
    { node: 'load-bus', series: ['F4', 'S3', 'Sh3', 'LVD1', 'Sh4'], wires: ['battery', 'bus', 'loadBus'], expected: 'F4' },
    { node: 'control', series: ['F4', 'S3', 'Sh3', 'F6'], wires: ['battery', 'bus', 'control'], expected: 'F6' },
    ...([['L1', fuse('L1', 'F5')], ['L3', fuse('L3', 'F7')], ['L4', fuse('L4', 'F8')], ['F9-L5-L6', fuse('L5', 'F9')]] as const).map(([node, f]) => ({
      node: node as FaultNode, series: ['F4', 'S3', 'Sh3', 'LVD1', 'Sh4', f], wires: ['battery', 'bus', 'loadBus', 'branch'], expected: f,
    })),
  ];
}

/** `i2tScale` multiplies every fuse melting integral (sensitivity: the fuse model is only calibrated at 2 x rating). */
export function coordinationReport(o: { soc?: number; i2tScale?: number; design?: DesignParams; wiring?: Record<string, { len_m: number; mm2: number }> } = {}): CoordinationRow[] {
  const d = o.design ?? defaultParams().design;
  const p = buildLoadPlant(d);
  const PATHS = pathsFor(d);
  const wir = o.wiring ?? ASSUMED_WIRING;
  const rWire = (k: string): number => (2 * 0.0172 * wir[k].len_m) / wir[k].mm2; // both rails
  const bms = p.bms.p, pk = p.pack.p;
  const emf = pk.series * LFP_OCV.value(o.soc ?? 0.8);
  const rSrc = pk.series * pk.r0_ohm + 2 * bms.fetRon_ohm;
  const scale = o.i2tScale ?? 1;
  const rOf = (id: string): number => { const c = p.c.get(id) as unknown as { r_ohm?: number; rOn_ohm?: number }; return c.r_ohm ?? c.rOn_ohm ?? 0; };
  const rows: CoordinationRow[] = [];
  for (const wiring of ['none', 'assumed'] as const) {
    for (const path of PATHS) {
      const r = rSrc + path.series.reduce((a, id) => a + rOf(id), 0) + (wiring === 'assumed' ? path.wires.reduce((a, w) => a + rWire(w), 0) : 0) + 0.005;
      const i = emf / r;
      const devices: DeviceTime[] = path.series.filter((id) => /^F\d/.test(id)).map((id) => ({ device: id, t_s: (p.c.get(id) as Fuse).timeToBlow_s(i) * scale }));
      devices.push({ device: 'BMS', t_s: i > bms.shortCircuit_A ? bms.scDelay_s : i > bms.dsgOc_A ? 2 * bms.delay_s : Infinity });
      const first = devices.reduce((a, b) => (b.t_s < a.t_s ? b : a));
      const cleared = Number.isFinite(first.t_s);
      rows.push({ node: path.node, wiring, r_ohm: r, i_A: i, expected: path.expected, devices, first: cleared ? first.device : 'none', t_s: first.t_s, i2t_A2s: cleared ? i * i * first.t_s : Infinity, selective: first.device === path.expected && cleared });
    }
  }
  return rows;
}

/** The fuse shared by L5 (pump) and L6 (test bank), from the design: load factor, and what a stalled pump does. Nothing here is hard-coded: winding and L6 resistance are read from the built plant. */
export function sharedFuseF9(design?: DesignParams): { fuse: string; normal_A: number; loadingPct: number; stall_A: number; stallBlow_s: number; collateral: string } {
  const d = design ?? defaultParams().design;
  const p = buildLoadPlant(d);
  const id = p.fuseOf.L5;
  const f = p.c.get(id) as Fuse;
  const sharers = (['L1', 'L3', 'L4', 'L5', 'L6'] as const).filter((l) => p.fuseOf[l] === id);
  const v = d.battery.nominalV;
  const pump = p.c.get('L5') as DcMotor, bank = p.c.get('L6') as unknown as { r_ohm: number };
  const iNormal = (l: string): number => (l === 'L6' ? v / bank.r_ohm : l === 'L5' ? (v - pump.ke * pump.omega) / pump.r : d.loads.find((x) => x.id === l)!.powerW / v);
  // steady-state current of the pump at nominal voltage: solve ke (V - ke w)/r = k w^2 (same law as the motor model)
  const w = (-pump.ke * pump.ke / pump.r + Math.sqrt((pump.ke * pump.ke / pump.r) ** 2 + 4 * pump.k * (pump.ke * v) / pump.r)) / (2 * pump.k);
  pump.omega = w;
  const normal = sharers.reduce((a, l) => a + iNormal(l), 0);
  pump.omega = 0;
  const stall = v / pump.r + (sharers.includes('L6') ? v / bank.r_ohm : 0); // pump at standstill (V/r) plus the test bank
  return { fuse: id, normal_A: normal, loadingPct: (100 * normal) / f.rating_A, stall_A: stall, stallBlow_s: f.timeToBlow_s(stall), collateral: sharers.filter((l) => l !== 'L5').join(',') };
}
