import type { DesignParams } from './types';

export interface ManagerStep { changed: boolean; blocked: boolean; direction: 0 | 1 | 2; tier: number }

/**
 * ESP32 rule-based load manager. Shed thresholds with restore = shed + margin,
 * and a minimum dwell between any two state changes.
 */
export class EnergyManager {
  g1 = false; g2 = false; g3 = false; crit = false;
  lastChangeMin = -Infinity;

  tier(): number {
    return this.crit ? 4 : this.g3 ? 3 : this.g2 ? 2 : this.g1 ? 1 : 0;
  }

  update(socEst: number, vBat: number, nowMin: number, d: DesignParams): ManagerStep {
    const m = d.management;
    const next = {
      g1: this.g1 ? socEst < m.tier1Shed + m.restoreMargin : socEst < m.tier1Shed,
      g2: this.g2 ? socEst < m.tier2Shed + m.restoreMargin : socEst < m.tier2Shed,
      g3: this.g3 ? socEst < m.tier3Shed + m.restoreMargin : socEst < m.tier3Shed,
      crit: this.crit ? socEst < m.criticalSoc + m.restoreMargin : socEst <= m.criticalSoc || vBat <= d.battery.lvdOpenV,
    };
    const differs = next.g1 !== this.g1 || next.g2 !== this.g2 || next.g3 !== this.g3 || next.crit !== this.crit;
    if (!differs) return { changed: false, blocked: false, direction: 0, tier: this.tier() };
    if (nowMin - this.lastChangeMin < m.dwellMin) return { changed: false, blocked: true, direction: 0, tier: this.tier() };
    const before = this.tier();
    this.g1 = next.g1; this.g2 = next.g2; this.g3 = next.g3; this.crit = next.crit;
    this.lastChangeMin = nowMin;
    const after = this.tier();
    return { changed: true, blocked: false, direction: after > before ? 1 : 2, tier: after };
  }

  snapshot() { return { g1: this.g1, g2: this.g2, g3: this.g3, crit: this.crit, last: this.lastChangeMin }; }
  restore(s: { g1: boolean; g2: boolean; g3: boolean; crit: boolean; last: number }) {
    this.g1 = s.g1; this.g2 = s.g2; this.g3 = s.g3; this.crit = s.crit; this.lastChangeMin = s.last;
  }
}
