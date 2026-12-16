/** Dense LU with partial pivoting. Solves A x = b in place on copies; n is small (< 40 nodes + branches). */
export function luSolve(A: Float64Array, b: Float64Array, n: number): Float64Array {
  return luSolveInto(A, b, n, new Float64Array(A.length), new Float64Array(n));
}

/** Same as luSolve but works in caller-provided scratch buffers (a: n*n, x: n); no allocation. Returns x. */
export function luSolveInto(A: Float64Array, b: Float64Array, n: number, a: Float64Array, x: Float64Array): Float64Array {
  a.set(A);
  x.set(b);
  for (let k = 0; k < n; k++) {
    let p = k;
    let max = Math.abs(a[k * n + k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(a[i * n + k]);
      if (v > max) { max = v; p = i; }
    }
    if (max < 1e-300) throw new Error('singular matrix');
    if (p !== k) {
      for (let j = 0; j < n; j++) { const t = a[k * n + j]; a[k * n + j] = a[p * n + j]; a[p * n + j] = t; }
      const t = x[k]; x[k] = x[p]; x[p] = t;
    }
    const piv = a[k * n + k];
    for (let i = k + 1; i < n; i++) {
      const f = a[i * n + k] / piv;
      if (f === 0) continue;
      for (let j = k; j < n; j++) a[i * n + j] -= f * a[k * n + j];
      x[i] -= f * x[k];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= a[i * n + j] * x[j];
    x[i] = s / a[i * n + i];
  }
  return x;
}
