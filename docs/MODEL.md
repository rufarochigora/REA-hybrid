# Detailed engine: model description (first issue)
Simulation only, not a certified design tool. No parameter here has been measured on the physical plant.
This covers the principal equations; it is not yet the complete per-component list the brief asks for.

## Solver (`detailed/solver/circuit.ts`)
Modified nodal analysis with Newton iteration, voltage limiting and line search; Levenberg-Marquardt and gmin homotopy as fallbacks. State transitions (fuse, switch, BMS) are located by bisection inside a step.

## PV1 (`components/pv.ts`)
Single diode per substring (De Soto et al. 2006 form): `I = Iph - I0 (exp(u/a) - 1) - u/Rsh`, `V = u - I Rs`.
`I0(T) = I0ref (T/Tref)^3 exp((Eg,ref/Tref - Eg/T)/k)`. Two series substrings with bypass diodes. Cell temperature: NOCT with first-order lag.

## CC1 (`components/cc1.ts`, average value, no switching ripple)
`Pout = Pin - Ploss`, with current and constant-voltage limits. The loss budget is assumed. P&O or incremental-conductance MPPT and a charge state machine run at the firmware sample rate.
A bounded numerical stabiliser draws current above Vref; its energy is reported as `cc1StabiliserWh`.

## WT1 and CC2 (`components/wind.ts`)
With `x = λ/λopt`: `Cp = Cpmax x² exp(2(1-x))` for λ ≤ λopt, `Cpmax (1 - ((λ-λopt)/w)²)` above (floored at 0), plus a low-speed torque term `λ cq0 exp(-(λ/λs)²)`. This curve family is assumed.
Rotor: implicit midpoint on `J dω/dt = Taero - Tgen - Tfriction`. Rectifier: table generated from a time-domain bridge simulation, in `r = R/(ωe L)` and `V* = (Vdc + 2Vf)/Epk`.
Brake torque: `Te = 1.5 p λf² ωe R / (R² + (ωe Ls)²)`.

## BT1 (`components/battery.ts`)
Equivalent circuit: OCV(SoC), series R0 and RC polarisation. Coulombic efficiency applies on charge only. OCV shape is an assumed generic LiFePO4 curve. See Plett, *Battery Management Systems*, Vol. 1.

## Protection (`components/passive.ts`)
Fuse: `dx/dt = (i² - Ihold²)/Kt` above hold current, `-x/τ` below; blows at x = 1. Assumed; comparison with ISO 8820 is to be verified.

## Stimulus (`stimulus.ts`)
Synthetic unless measured series are supplied: clear/broken/overcast Markov cloud model rescaled to the daily energy target; Ornstein-Uhlenbeck turbulence with Poisson gusts; diurnal plus seasonal temperature with AR(1) anomaly.

## Known simplifications
No switching-frequency behaviour. UI waveforms are reconstructed. Turbulence spectral slope is -2, not -5/3. Wiring lengths and fuse curves are assumed.
