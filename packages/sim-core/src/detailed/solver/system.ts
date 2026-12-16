import type { Solution } from './types';

/** Modified-nodal-analysis matrix with helper stamps. Node 0 is ground and has no row. */
export class System {
  readonly nUnknown: number;
  A: Float64Array;
  b: Float64Array;
  constructor(readonly nNodes: number, readonly nBranches: number) {
    this.nUnknown = nNodes - 1 + nBranches;
    this.A = new Float64Array(this.nUnknown * this.nUnknown);
    this.b = new Float64Array(this.nUnknown);
  }
  clear(): void { this.A.fill(0); this.b.fill(0); }
  private nr(n: number): number { return n - 1; }
  private br(k: number): number { return this.nNodes - 1 + k; }
  private add(r: number, c: number, v: number): void { this.A[r * this.nUnknown + c] += v; }
  /** Conductance g (S) between nodes a and b. */
  g(a: number, b: number, g: number): void {
    if (a > 0) this.add(this.nr(a), this.nr(a), g);
    if (b > 0) this.add(this.nr(b), this.nr(b), g);
    if (a > 0 && b > 0) { this.add(this.nr(a), this.nr(b), -g); this.add(this.nr(b), this.nr(a), -g); }
  }
  /** Transconductance: current i = gm*(V(cp)-V(cn)) flowing from node a to node b through the element. */
  gm(a: number, b: number, cp: number, cn: number, gm: number): void {
    const stamp = (row: number, sign: number) => {
      if (row <= 0) return;
      if (cp > 0) this.add(this.nr(row), this.nr(cp), sign * gm);
      if (cn > 0) this.add(this.nr(row), this.nr(cn), -sign * gm);
    };
    stamp(a, 1); stamp(b, -1);
  }
  /** Independent current i (A) flowing from node a to node b through the element. */
  cur(a: number, b: number, i: number): void {
    if (a > 0) this.b[this.nr(a)] -= i;
    if (b > 0) this.b[this.nr(b)] += i;
  }
  /** Branch k: V(a) - V(b) - r*i_k = e, with i_k the current flowing a -> b inside the element. */
  vs(k: number, a: number, b: number, e: number, r = 0): void {
    const row = this.br(k);
    if (a > 0) { this.add(this.nr(a), row, 1); this.add(row, this.nr(a), 1); }
    if (b > 0) { this.add(this.nr(b), row, -1); this.add(row, this.nr(b), -1); }
    this.add(row, row, -r);
    this.b[row] += e;
  }
  /** Max |A x - b| over node rows (KCL residual in amps) and branch rows (volts). */
  /** Euclidean norm of the full residual F(x) = A x - b (merit function of the Newton line search). */
  residualNorm2(x: Float64Array): number {
    const n = this.nUnknown;
    let q = 0;
    for (let r = 0; r < n; r++) {
      let s = -this.b[r];
      for (let c = 0; c < n; c++) s += this.A[r * n + c] * x[c];
      q += s * s;
    }
    return Math.sqrt(q);
  }
  /** F(x) = A x - b into out. */
  residualVec(x: Float64Array, out: Float64Array): void {
    const n = this.nUnknown;
    for (let r = 0; r < n; r++) { let s = -this.b[r]; for (let c = 0; c < n; c++) s += this.A[r * n + c] * x[c]; out[r] = s; }
  }
  residual(x: Float64Array): { node_A: number; branch_V: number } {
    const n = this.nUnknown;
    let node = 0, branch = 0;
    for (let r = 0; r < n; r++) {
      let s = -this.b[r];
      for (let c = 0; c < n; c++) s += this.A[r * n + c] * x[c];
      if (r < this.nNodes - 1) node = Math.max(node, Math.abs(s)); else branch = Math.max(branch, Math.abs(s));
    }
    return { node_A: node, branch_V: branch };
  }
}

export function vd(sol: Solution, a: number, b: number): number { return sol.v[a] - sol.v[b]; }
