/** LiFePO4 open-circuit voltage vs SoC for a 12.8 V (4S) pack. ASSUMED curve. */
const OCV: [number, number][] = [
  [0, 11.0], [0.05, 11.8], [0.1, 12.0], [0.2, 12.5], [0.25, 12.8], [0.3, 13.2], [0.9, 13.3], [0.95, 13.4], [1, 13.6],
];

export function ocvAt(soc: number): number {
  const s = Math.min(1, Math.max(0, soc));
  for (let i = 1; i < OCV.length; i++) {
    if (s <= OCV[i][0]) {
      const [x0, y0] = OCV[i - 1];
      const [x1, y1] = OCV[i];
      return y0 + ((y1 - y0) * (s - x0)) / (x1 - x0);
    }
  }
  return OCV[OCV.length - 1][1];
}

/** Current (A) for a charging power P into the terminals: P = i(ocv + iR). */
export function chargeCurrentFor(P: number, ocv: number, R: number): number {
  if (P <= 0) return 0;
  return (-ocv + Math.sqrt(ocv * ocv + 4 * R * P)) / (2 * R);
}
/** Current (A) for a discharging power P out of the terminals: P = i(ocv - iR). */
export function dischargeCurrentFor(P: number, ocv: number, R: number): number {
  if (P <= 0) return 0;
  const disc = ocv * ocv - 4 * R * P;
  if (disc < 0) return ocv / (2 * R);
  return (ocv - Math.sqrt(disc)) / (2 * R);
}
