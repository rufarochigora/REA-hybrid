# Phase 4 (part C): sensor chain, plausibility, OCV correction, comms loss, watchdog. Closes Phase 4 for sim-core.

117/117 sim-core tests, typecheck, build, eslint clean. Web and API untouched and not re-tested. All in `detailed/plant.ts`.

Added (all ASSUMED): ADS1115 on a 1:5 bus divider (125 uV LSB, 0.2 % gain error); DS18B20 at 0.5 C; anemometer pulse counter (3 s window, 3 % calibration error, whole pulses only, so it reads low by up to 0.42 m/s); plausibility flag after 30 s of INA226-vs-ADS1115 bus disagreement above 0.3 V or Sh1+Sh2+Sh3 vs Sh4 current-balance error above 0.8 A (0.15 A allowed for control power); rested OCV correction (900 s at < 0.3 A, applied only below 15 % and above 90 % SoC, half-gain); comms loss (K1-K3 loads drop, shedding suspended, L3 holds as it had no relay in v1); firmware lock-up (relays hold, 8 s watchdog, reboot 2 s).

Tests (6 new): quantisers; a 3 A INA226 offset on Sh3 is flagged and the estimate frozen; OCV correction moves a wrong 15 % estimate to within 6 % of a true 5 %; comms loss; watchdog sequence; LVD1 stays open for 5 min after a trip (the rebound concern, below).

Limits
- On a sensor fault the fallback is only "hold the estimate and flag it"; it does not switch to an alternative estimate. The current-balance check cannot tell which sensor is wrong.
- Conversion times (DS18B20 750 ms, INA226 averaging), I2C faults, EKF, Wi-Fi bursts, relay flyback and GPIO failure are not modelled.
- LVD reclose concern: for this load set the pack cannot sag far enough at useful SoC to rebound above 12.8 V (it would need about 40 A at 20 % SoC, above the 20 A continuous rating). At 4 % SoC it stays open. It could still happen with a fault current; not tested.
- Fixed-dt stepping only; adaptive stepping is Phase 5.

Run: `npm install && npm test -w packages/sim-core`
