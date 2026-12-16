/** Piecewise-linear table with exact integral; flat extrapolation outside the range. */
export class Pwl {
  private cum: number[] = [0];
  constructor(readonly x: number[], readonly y: number[]) {
    for (let i = 1; i < x.length; i++) this.cum.push(this.cum[i - 1] + 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]));
  }
  value(v: number): number {
    const { x, y } = this;
    if (v <= x[0]) return y[0];
    if (v >= x[x.length - 1]) return y[y.length - 1];
    let i = 1;
    while (v > x[i]) i++;
    return y[i - 1] + ((y[i] - y[i - 1]) * (v - x[i - 1])) / (x[i] - x[i - 1]);
  }
  /** Mean value over [a, b]; midpoint value for tiny intervals (avoids cancellation in integral(b) - integral(a)). */
  mean(a: number, b: number): number {
    return Math.abs(b - a) < 1e-4 ? this.value(0.5 * (a + b)) : (this.integral(b) - this.integral(a)) / (b - a);
  }
  /** Exact integral from x[0] to v. */
  integral(v: number): number {
    const { x, y } = this;
    const n = x.length;
    if (v <= x[0]) return y[0] * (v - x[0]);
    if (v >= x[n - 1]) return this.cum[n - 1] + y[n - 1] * (v - x[n - 1]);
    let i = 1;
    while (v > x[i]) i++;
    const yv = this.value(v);
    return this.cum[i - 1] + 0.5 * (y[i - 1] + yv) * (v - x[i - 1]);
  }
}
