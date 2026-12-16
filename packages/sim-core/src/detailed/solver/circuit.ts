import { Component } from '../components/base';
import { luSolveInto } from './lu';
import { System } from './system';
import type { CircuitEvent, LedgerEntry, Solution } from './types';
import { zeroLedger } from './types';

export interface SolveOptions { gmin: number; maxIter: number; vLimit_V: number; tolAbs: number; tolRel: number; resTol: number }
const DEFAULTS: SolveOptions = { gmin: 1e-12, maxIter: 80, vLimit_V: 3, tolAbs: 1e-11, tolRel: 1e-10, resTol: 1e-10 };

export interface StepResult {
  t_s: number;
  dt_s: number;
  /** Solution of the last sub-interval of the step. */
  sol: Solution;
  events: CircuitEvent[];
  maxResidual_A: number;
  maxIterations: number;
  flags: string[];
}

export class Circuit {
  readonly comps: Component[] = [];
  readonly byId = new Map<string, Component>();
  t_s = 0;
  nNodes = 1;
  private nBranches = 0;
  readonly ledger = new Map<string, LedgerEntry>();
  readonly eventLog: CircuitEvent[] = [];
  opts: SolveOptions = { ...DEFAULTS };
  /**
   * Alternative starting points tried (in order) when the Newton solve from the previous solution fails and before the costly gmin
   * homotopy. A hook edits x in place for variant k and returns false when it has no variant k.
   */
  guessHooks: ((x: Float64Array, k: number) => boolean)[] = [];
  /** Debug hook: called once per Newton iteration with (iteration, residual at x, accepted damping). */
  trace: ((it: number, f0: number, lam: number, x: Float64Array) => void) | null = null;
  private x: Float64Array | null = null;

  /** Allocate a new node id (0 is ground). */
  node(): number { return this.nNodes++; }
  add<T extends Component>(c: T): T {
    if (this.byId.has(c.id)) throw new Error(`duplicate component id ${c.id}`);
    c.branch0 = this.nBranches;
    this.nBranches += c.nBranches;
    this.comps.push(c);
    this.byId.set(c.id, c);
    this.ledger.set(c.id, zeroLedger());
    this.x = null;
    return c;
  }
  get<T extends Component>(id: string): T {
    const c = this.byId.get(id);
    if (!c) throw new Error(`unknown component ${id}`);
    return c as T;
  }

  private anyNonlinear(): boolean { return this.comps.some((c) => c.nonlinear); }

  private unpack(x: Float64Array, iterations: number, residual: number, converged: boolean, flags: string[]): Solution {
    const v = new Float64Array(this.nNodes);
    for (let i = 1; i < this.nNodes; i++) v[i] = x[i - 1];
    const br = x.slice(this.nNodes - 1);
    return { v, br, iterations, residual_A: residual, converged, flags };
  }

  // scratch buffers: reused across Newton iterations and steps (no per-iteration allocation)
  private sysA: System | null = null;
  private sysB: System | null = null;
  private scr: { a: Float64Array; a2: Float64Array; xn: Float64Array; d: Float64Array; xt: Float64Array; f: Float64Array; dl: Float64Array; cur: Solution } | null = null;
  private scratch(): NonNullable<Circuit['scr']> {
    const nu = this.nNodes - 1 + this.nBranches;
    if (!this.scr || this.scr.xn.length !== nu || this.scr.cur.v.length !== this.nNodes) {
      this.scr = { a: new Float64Array(nu * nu), a2: new Float64Array(nu * nu), xn: new Float64Array(nu), d: new Float64Array(nu), xt: new Float64Array(nu), f: new Float64Array(nu), dl: new Float64Array(nu),
        cur: { v: new Float64Array(this.nNodes), br: new Float64Array(this.nBranches), iterations: 0, residual_A: 0, converged: false, flags: [] } };
      this.sysA = new System(this.nNodes, this.nBranches);
      this.sysB = new System(this.nNodes, this.nBranches);
    }
    return this.scr;
  }

  /** Stamp every component at iterate x into sys (gmin on node diagonals). */
  private stampAt(sys: System, x: Float64Array, gmin: number, dt: number, it: number): void {
    const cur = this.scr!.cur;
    const nr = this.nNodes - 1;
    for (let i = 0; i < nr; i++) cur.v[i + 1] = x[i];
    for (let k = 0; k < this.nBranches; k++) cur.br[k] = x[nr + k];
    cur.iterations = it;
    sys.clear();
    for (let n = 0; n < nr; n++) sys.A[n * sys.nUnknown + n] += gmin;
    for (const c of this.comps) c.stamp(sys, cur, dt);
  }

  private newton(dt: number, gmin: number, x0: Float64Array): { x: Float64Array; it: number; res: number; ok: boolean; sys: System } {
    const S = this.scratch();
    let sysA = this.sysA!, sysB = this.sysB!;
    const nonlin = this.anyNonlinear();
    const x = x0.slice();
    const nu = x.length;
    let it = 0;
    let ok = false;
    const nNodeRows = this.nNodes - 1;
    const resMax = (sys: System, xx: Float64Array) => { const r = sys.residual(xx); return Math.max(r.node_A, r.branch_V); };
    this.stampAt(sysA, x, gmin, dt, 0);
    let stampedAtX = true; // sysA holds the stamp at the current x
    for (; it < this.opts.maxIter; it++) {
      if (!stampedAtX) { this.stampAt(sysA, x, gmin, dt, it); stampedAtX = true; }
      const xn = luSolveInto(sysA.A, sysA.b, nu, S.a, S.xn);
      let finite = true;
      for (let i = 0; i < nu; i++) if (!Number.isFinite(xn[i])) { finite = false; break; }
      if (!finite) return { x, it, res: Infinity, ok: false, sys: sysA };
      // Newton direction with per-node voltage limiting
      const d = S.d;
      let lim = 1;
      for (let i = 0; i < nu; i++) {
        d[i] = xn[i] - x[i];
        if (nonlin && i < nNodeRows && Math.abs(d[i]) > this.opts.vLimit_V) lim = Math.min(lim, this.opts.vLimit_V / Math.abs(d[i]));
      }
      let lam = lim;
      let stampedAtTrial = false;
      let lmUsed = false;
      if (nonlin) {
        // backtracking line search on the true nonlinear residual F(x) = A(x) x - b(x) (max norm); f0 comes free from the stamp at x
        if (resMax(sysA, x) < this.opts.resTol) { ok = true; break; } // already converged (KCL residual below tolerance)
        const f0 = sysA.residualNorm2(x); // line search merit: Euclidean norm (smoother than the max norm, which stalled at CV-limit kinks)
        let armijo = false;
        for (let k = 0; k < 10; k++) {
          const xt = S.xt;
          for (let i = 0; i < nu; i++) xt[i] = x[i] + lam * d[i];
          this.stampAt(sysB, xt, gmin, dt, it);
          stampedAtTrial = true;
          const ft = sysB.residualNorm2(xt);
          if (ft <= f0 * (1 - 1e-4 * lam) || ft < 1e-12) { armijo = true; break; }
          lam *= 0.5;
          stampedAtTrial = false;
        }
        if (!armijo) {
          // Levenberg-Marquardt rescue: (J + mu I) d = -F with J = A (companion matrices are exact Jacobians). Takes over where the damped
          // Newton direction is not a descent direction (regime switches such as a PV node that must jump to Voc when the converter limits).
          const F = S.f; sysA.residualVec(x, F);
          for (let mu = 1e-2; mu <= 1e5; mu *= 10) {
            S.a.set(sysA.A);
            for (let i = 0; i < nu; i++) S.a[i * nu + i] += mu;
            for (let i = 0; i < nu; i++) S.d[i] = -F[i];
            const dl = luSolveInto(S.a, S.d, nu, S.a2, S.dl);
            const xt = S.xt;
            for (let i = 0; i < nu; i++) xt[i] = x[i] + dl[i];
            this.stampAt(sysB, xt, gmin, dt, it);
            if (sysB.residualNorm2(xt) <= f0 * (1 + 1e-9)) { for (let i = 0; i < nu; i++) d[i] = dl[i]; lam = 1; stampedAtTrial = true; lmUsed = true; break; }
            stampedAtTrial = false;
          }
        }
      }
      if (this.trace) this.trace(it, nonlin ? resMax(sysA, x) : 0, lam, x);
      let conv = lam === 1 && !lmUsed;
      for (let i = 0; i < nu; i++) {
        const nv = x[i] + lam * d[i];
        if (Math.abs(lam * d[i]) > this.opts.tolAbs + this.opts.tolRel * Math.abs(nv)) conv = false;
        x[i] = nv;
      }
      if (stampedAtTrial) { const t = sysA; sysA = sysB; sysB = t; stampedAtX = true; } else stampedAtX = false;
      if (!nonlin) { ok = true; it++; break; }
      if (conv) { ok = true; it++; break; }
    }
    // residual at the converged point
    if (!stampedAtX) this.stampAt(sysA, x, gmin, dt, it);
    const res = sysA.residual(x).node_A;
    this.sysA = sysA; this.sysB = sysB;
    return { x, it, res, ok, sys: sysA };
  }

  /** Solve the circuit for a sub-interval of length dt using current component states. */
  solve(dt: number): Solution {
    const nu = this.nNodes - 1 + this.nBranches;
    const flags: string[] = [];
    const x0: Float64Array = this.x && this.x.length === nu ? this.x : new Float64Array(nu);
    let r = this.newton(dt, this.opts.gmin, x0);
    if (!r.ok) {
      for (const h of this.guessHooks) {
        for (let k = 0; k < 6 && !r.ok; k++) {
          const xs = x0.slice();
          if (!h(xs, k)) break;
          const r2 = this.newton(dt, this.opts.gmin, xs);
          if (r2.ok) { r = r2; flags.push('guess'); }
        }
        if (r.ok) break;
      }
    }
    if (!r.ok) {
      // gmin homotopy: start with a heavy shunt to ground and relax it by decades
      flags.push('gmin');
      let x: Float64Array = new Float64Array(nu);
      r = { x, it: 0, res: Infinity, ok: false, sys: r.sys };
      for (let g = 1e-2; g >= this.opts.gmin * 0.99; g /= 10) {
        r = this.newton(dt, g, x);
        x = r.x;
      }
      r = this.newton(dt, this.opts.gmin, x);
    }
    if (!r.ok) flags.push('nonconverged');
    this.x = r.x;
    return this.unpack(r.x, r.it, r.res, r.ok, flags);
  }

  private snapshotAll(): unknown[] { return this.comps.map((c) => c.snapshot()); }
  private restoreAll(s: unknown[]): void { this.comps.forEach((c, i) => c.restore(s[i])); }
  private advanceAll(dt: number, sol: Solution): void { for (const c of this.comps) c.advance(dt, sol); }
  private anyPending(): boolean { return this.comps.some((c) => c.pending()); }

  /** Operator command applied at the current time (a step boundary). */
  command(id: string, fn: (c: Component) => CircuitEvent[]): void {
    const evs = fn(this.get(id));
    for (const e of evs) this.eventLog.push({ ...e, t_s: this.t_s });
  }

  /**
   * Advance by dt. If a component reports a state transition inside the interval, the exact time is located by
   * bisection, the topology is changed at that instant and the remainder is re-solved: no event is applied late.
   */
  step(dt: number): StepResult {
    let remaining = dt;
    const events: CircuitEvent[] = [];
    let maxRes = 0, maxIt = 0;
    const flags: string[] = [];
    let last: Solution | null = null;
    let guard = 0;
    while (remaining > 1e-12 * Math.max(1, dt)) {
      if (++guard > 200) { flags.push('event-storm'); break; }
      const snap = this.snapshotAll();
      const sol = this.solve(remaining);
      const led = this.comps.map((c) => c.ledger(remaining, sol));
      this.advanceAll(remaining, sol);
      if (!this.anyPending()) {
        this.accumulate(led);
        last = sol; this.t_s += remaining; remaining = 0;
        maxRes = Math.max(maxRes, sol.residual_A); maxIt = Math.max(maxIt, sol.iterations); flags.push(...sol.flags);
        break;
      }
      // bisection for the earliest transition time in (0, remaining]
      let lo = 0, hi = remaining;
      for (let k = 0; k < 60 && hi - lo > 1e-9 * remaining; k++) {
        const mid = 0.5 * (lo + hi);
        this.restoreAll(snap);
        const s = this.solve(mid);
        this.advanceAll(mid, s);
        if (this.anyPending()) hi = mid; else lo = mid;
      }
      this.restoreAll(snap);
      const tEv = Math.max(hi, 1e-9 * remaining);
      const s = this.solve(tEv);
      const led2 = this.comps.map((c) => c.ledger(tEv, s));
      this.advanceAll(tEv, s);
      this.accumulate(led2);
      this.t_s += tEv; remaining -= tEv;
      for (const c of this.comps) if (c.pending()) for (const e of c.commit(this.t_s)) { const ev = { ...e, t_s: this.t_s }; events.push(ev); this.eventLog.push(ev); }
      last = s;
      maxRes = Math.max(maxRes, s.residual_A); maxIt = Math.max(maxIt, s.iterations); flags.push(...s.flags);
    }
    return { t_s: this.t_s, dt_s: dt, sol: last ?? this.solve(0), events, maxResidual_A: maxRes, maxIterations: maxIt, flags: [...new Set(flags)] };
  }

  private accumulate(led: LedgerEntry[]): void {
    this.comps.forEach((c, i) => {
      const a = this.ledger.get(c.id)!;
      const l = led[i];
      a.eIn_J += l.eIn_J; a.sourced_J += l.sourced_J; a.loss_J += l.loss_J; a.consumed_J += l.consumed_J; a.dStored_J += l.dStored_J;
    });
  }

  /** Global energy closure: sources - consumed - stored - losses, relative to total source energy. */
  closure(): { sourced_J: number; consumed_J: number; loss_J: number; dStored_J: number; tellegen_J: number; relError: number; perComponentMax_J: number } {
    let sourced = 0, consumed = 0, loss = 0, stored = 0, tell = 0, perMax = 0;
    for (const c of this.comps) {
      const l = this.ledger.get(c.id)!;
      sourced += l.sourced_J; consumed += l.consumed_J; loss += l.loss_J; stored += l.dStored_J; tell += l.eIn_J;
      perMax = Math.max(perMax, Math.abs(l.eIn_J + l.sourced_J - l.loss_J - l.consumed_J - l.dStored_J));
    }
    const ref = Math.max(sourced, Math.abs(stored), consumed, loss, 1e-9);
    return { sourced_J: sourced, consumed_J: consumed, loss_J: loss, dStored_J: stored, tellegen_J: tell, relError: Math.abs(sourced - consumed - loss - stored) / ref, perComponentMax_J: perMax };
  }
}
