export interface Solution {
  /** Node voltages in V, index = node id, v[0] = 0 (reference = BB2 / negative rail). */
  v: Float64Array;
  /** Branch currents in A (voltage-source-type branches), index = branch id. */
  br: Float64Array;
  iterations: number;
  /** max |KCL residual| over node rows at the converged point, A. */
  residual_A: number;
  converged: boolean;
  /** 'gmin' when homotopy was needed. */
  flags: string[];
}

export interface CircuitEvent { t_s: number; component: string; kind: string; detail?: string }

/** Energy bookkeeping for one component over one (sub)step, all in joules. */
export interface LedgerEntry {
  /** Energy entering the component through its terminals (negative when it delivers). */
  eIn_J: number;
  /** Energy supplied by an internal source (EMF work). */
  sourced_J: number;
  /** Heat dissipated. */
  loss_J: number;
  /** Useful energy consumed by a load. */
  consumed_J: number;
  /** Change of stored energy. */
  dStored_J: number;
}
export const zeroLedger = (): LedgerEntry => ({ eIn_J: 0, sourced_J: 0, loss_J: 0, consumed_J: 0, dStored_J: 0 });

export type Param = { value: number; unit: string; source: 'datasheet' | 'measured' | 'derived' | 'assumed'; uncertaintyPct?: number; reference?: string };
