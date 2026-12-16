import type { System } from '../solver/system';
import type { CircuitEvent, LedgerEntry, Solution } from '../solver/types';
import { zeroLedger } from '../solver/types';

/** Uniform component interface (brief Section 4.1). */
export abstract class Component {
  /** Assigned by the circuit. */
  branch0 = 0;
  constructor(readonly id: string, readonly nodes: number[], readonly nBranches = 0, readonly nonlinear = false) {}
  /** Add this component's (linearised) contribution at iterate `sol` for a step of length dt (s). */
  abstract stamp(sys: System, sol: Solution, dt: number): void;
  /** Integrate internal states over dt using the converged solution; may mark an event pending. */
  advance(_dt: number, _sol: Solution): void { /* stateless by default */ }
  /** Energy bookkeeping for the step that `advance` just integrated (called with the pre-advance solution). */
  ledger(_dt: number, _sol: Solution): LedgerEntry { return zeroLedger(); }
  /** True when `advance` found a state transition inside the interval. */
  pending(): boolean { return false; }
  /** Apply the pending transition (topology change) and report it. */
  commit(_t_s: number): CircuitEvent[] { return []; }
  snapshot(): unknown { return null; }
  restore(_s: unknown): void { /* nothing */ }
  /** All displayable values with units in the names. */
  abstract readings(sol: Solution): Record<string, number>;
}
