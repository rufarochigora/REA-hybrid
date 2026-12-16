/**
 * Phase 6 fault primitives. `injectFault` changes a built plant and returns a function that removes the fault again
 * (blown fuses and latched BMS trips stay, as on real hardware). All fault magnitudes are ASSUMED.
 */
import type { Fault } from '../types';
import { Diode, Switch } from './components';
import type { buildLoadPlant, LoadId } from './plant';

export type Plant = ReturnType<typeof buildLoadPlant>;

export type FaultNode = 'BT1-terminal' | 'F4-load-side' | 'BB1' | 'load-bus' | 'control' | 'L1' | 'L3' | 'F9-L5-L6' | 'L4' | 'PV-input' | 'wind-DC';

/** Fuse that sits in front of a load-branch fault node (from the plant's design). 'F9-L5-L6' is the node behind the fuse shared by the pump and the test bank. */
const fusedNodeOf = (p: Plant, n: FaultNode): string | undefined => ({ L1: p.fuseOf.L1, L3: p.fuseOf.L3, L4: p.fuseOf.L4, 'F9-L5-L6': p.fuseOf.L5 } as Partial<Record<FaultNode, string>>)[n];

export function faultNodeIndex(p: Plant, n: FaultNode): number {
  const N = p.nodes;
  const fuse = fusedNodeOf(p, n);
  const idx = fuse ? N.fused[fuse] : ({ 'BT1-terminal': N.bt, 'F4-load-side': N.a, BB1: N.bus, 'load-bus': N.lb, control: N.ctl, 'PV-input': N.pvIn, 'wind-DC': N.wind } as Record<string, number>)[n];
  if (!idx) throw new Error(`fault node ${n} is not present in this plant`);
  return idx;
}

export type FaultSpec =
  | { kind: 'short'; node: FaultNode; r_ohm?: number }
  | { kind: 'groundFault'; r_ohm?: number }
  | { kind: 'highResistance'; device: 'S3' | 'Sh3' | 'F4'; r_ohm: number }
  | { kind: 'batteryOpen' }
  | { kind: 'batteryReverse' }
  | { kind: 'windOpen' }
  | { kind: 'pvShade'; fraction: number; substrings?: 1 | 2 }
  | { kind: 'soiling'; factor: number }
  | { kind: 'cc1StuckOn' } | { kind: 'cc1StuckOff' } | { kind: 'cc1MpptLost'; vref_V?: number }
  | { kind: 'cc2StuckOn' } | { kind: 'cc2StuckOff' }
  | { kind: 'inaOffset'; channel: 3 | 4; amps: number }
  | { kind: 'espHang' }
  | { kind: 'commsLoss' }
  | { kind: 'relayWelded'; load: Exclude<LoadId, 'L1'> } | { kind: 'relayStuckOpen'; load: Exclude<LoadId, 'L1'> }
  | { kind: 'lvdStuckClosed' }
  | { kind: 'batteryTemp'; t_C: number }
  | { kind: 'bearing'; factor: number };

let uid = 0;

/** Add an extra switched branch (short, reversed junction, bypass). The circuit keeps it (open) after clearing. */
function branch(p: Plant, make: (id: string) => Switch): () => void {
  const sw = make(`FLT${++uid}`);
  p.c.eventLog.push({ t_s: p.c.t_s, component: sw.id, kind: 'fault-applied' });
  return () => { sw.set(false); };
}

export function injectFault(p: Plant, f: FaultSpec): () => void {
  const c = p.c;
  const need = <T>(x: T | null, what: string): T => { if (!x) throw new Error(`fault ${f.kind} needs the ${what} branch`); return x; };
  switch (f.kind) {
    case 'short': return branch(p, (id) => c.add(new Switch(id, faultNodeIndex(p, f.node), 0, true, f.r_ohm ?? 0.005)));
    case 'groundFault': return branch(p, (id) => c.add(new Switch(id, p.nodes.bus, 0, true, f.r_ohm ?? 2)));
    case 'batteryReverse': {
      // Electrically a reversed battery = the bus protection / body diodes forward biased across the pack.
      const x = c.node();
      const off = branch(p, (id) => c.add(new Switch(id, p.nodes.bus, x, true, 0.005)));
      c.add(new Diode(`FLTD${uid}`, x, 0));
      return off;
    }
    case 'highResistance': {
      const d = c.get(f.device) as unknown as { rOn_ohm?: number; r_ohm?: number };
      const key = d.rOn_ohm !== undefined ? 'rOn_ohm' : 'r_ohm';
      const was = d[key]!;
      d[key] = was + f.r_ohm;
      return () => { d[key] = was; };
    }
    case 'batteryOpen': { const was = p.s3.closed; p.s3.set(false); return () => { p.s3.set(was); }; }
    case 'windOpen': { const w = need(p.wt, 'wind'); const was = w.gen.s2Closed; w.gen.setS2(false); return () => { w.gen.setS2(was); }; }
    case 'pvShade': { const a = need(p.pv, 'PV').arr; const was = a.shade; a.shade = [f.fraction, (f.substrings ?? 1) === 2 ? f.fraction : 0]; return () => { a.shade = was; }; }
    case 'soiling': { const a = need(p.pv, 'PV').arr; const was = a.soiling; a.soiling = f.factor; return () => { a.soiling = was; }; }
    case 'cc1StuckOn': {
      // high-side MOSFET shorted: PV input tied to the CC1 output, the controller has no say any more
      const v = need(p.pv, 'PV');
      const halt = override(v.fw, 'update', () => { v.cc1.enabled = false; return []; });
      const off = branch(p, (id) => c.add(new Switch(id, p.nodes.pvIn, p.nodes.pvOut, true, 0.05)));
      return () => { off(); halt(); };
    }
    case 'cc1StuckOff': { const v = need(p.pv, 'PV'); return override(v.fw, 'update', () => { v.cc1.enabled = false; return []; }); }
    case 'cc1MpptLost': { const v = need(p.pv, 'PV'); const step = v.fw.p.pnoStep_V; v.fw.p.pnoStep_V = 0; v.cc1.vref_V = f.vref_V ?? 21; return () => { v.fw.p.pnoStep_V = step; }; }
    case 'cc2StuckOn': case 'cc2StuckOff': {
      const w = need(p.wt, 'wind');
      const duty = f.kind === 'cc2StuckOn' ? 1 : 0;
      w.fw.dump.duty = duty;
      return override(w.fw, 'update', () => { w.fw.dump.duty = duty; return []; });
    }
    case 'inaOffset': {
      const ina = p.ina3;
      const sh = c.get(f.channel === 3 ? 'Sh3' : 'Sh4') as unknown as { r_ohm: number };
      // channel 3 = Sh3 (battery), channel 4 = Sh4 (load): add a shunt-referred offset to that reading only
      const orig = ina.current_A.bind(ina);
      const rm = override(ina, 'current_A', (trueA: number, r: number) => orig(trueA, r) + (f.channel === 3 && r === sh.r_ohm ? f.amps : 0));
      if (f.channel === 4) throw new Error('inaOffset: only channel 3 (Sh3) is wired in this release');
      return rm;
    }
    case 'espHang': { p.st.hung = true; p.st.hungT = 0; return () => { p.st.hung = false; }; }
    case 'commsLoss': { p.st.comms = true; return () => { p.st.comms = false; }; }
    case 'relayWelded': case 'relayStuckOpen': {
      const relay = p.coils[f.load];
      return override(relay, 'contactClosed', () => f.kind === 'relayWelded');
    }
    case 'lvdStuckClosed': { p.lvd.set(true); return override(p.lvd, 'set', () => []); }
    case 'batteryTemp': {
      const wasTa = p.pack.ta_C;
      p.pack.t_C = f.t_C; p.pack.ta_C = f.t_C;
      return () => { p.pack.ta_C = wasTa; p.pack.t_C = wasTa; };
    }
    case 'bearing': {
      const q = need(p.wt, 'wind').gen.p;
      const was = { s: q.tStatic_Nm, c: q.tCoul_Nm, b: q.b_Nmsrad };
      q.tStatic_Nm *= f.factor; q.tCoul_Nm *= f.factor; q.b_Nmsrad *= f.factor;
      return () => { q.tStatic_Nm = was.s; q.tCoul_Nm = was.c; q.b_Nmsrad = was.b; };
    }
  }
}

/** Shadow a method on one instance; the returned function restores the prototype behaviour. */
function override<T extends object, K extends keyof T>(obj: T, key: K, fn: T[K]): () => void {
  const had = Object.prototype.hasOwnProperty.call(obj, key);
  const was = obj[key];
  obj[key] = fn;
  return () => { if (had) obj[key] = was; else delete obj[key]; };
}

/** Map the v1 scenario fault list onto detailed-engine fault primitives (used by DetailedRun). */
export function fromScenarioFault(f: Fault, p: Plant, brakeTripSpeed: number): { apply: () => () => void } | null {
  const one = (s: FaultSpec) => ({ apply: () => injectFault(p, s) });
  switch (f.type) {
    case 'batteryDisconnected': return one({ kind: 'batteryOpen' });
    case 'cc1Failure': return p.pv ? one({ kind: 'cc1StuckOff' }) : null;
    case 'cc2Failure': return p.wt ? { apply: () => { const w = p.wt!; const was = w.gen.swBBrake; w.gen.setSwB(true); return () => { w.gen.setSwB(was); }; } } : null;
    case 'pvShading': return p.pv ? one({ kind: 'pvShade', fraction: f.magnitude ?? 0.5, substrings: 2 }) : null;
    case 'sensorOffset': return one({ kind: 'inaOffset', channel: 3, amps: f.magnitude ?? 0.5 });
    case 'commsLoss': return one({ kind: 'commsLoss' });
    case 'batteryOverTemp': return { apply: () => { p.pack.t_C += 25; return () => { p.pack.t_C = Math.max(p.pack.ta_C, p.pack.t_C - 25); }; } };
    case 'overspeed': return p.wt ? { apply: () => { const w = p.wt!; return override(w.fw, 'update', ((t: number, m: { vdc: number; idc: number; vWind: number }) => Object.getPrototypeOf(w.fw).update.call(w.fw, t, { ...m, vWind: Math.max(m.vWind, brakeTripSpeed + 1) })) as typeof w.fw.update); } } : null;
  }
}
