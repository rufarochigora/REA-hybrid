# Architecture

```
hybrid-sim/
  packages/sim-core   Pure TypeScript simulation engine (no I/O). Used by the web app (in the browser) and the API (on the server).
  apps/api            Express + Prisma + Zod. Auth, allow-list, audit, scenarios, runs, design versions, PDF/CSV.
  apps/web            React + Vite + Tailwind + Recharts. Animated schematic, scenario builder, analysis, etc.
  docs/               Setup guides, architecture, method.
```

## Simulation engine (`packages/sim-core`)
| File | Role |
|---|---|
| `params.ts` | Defaults, presets, design-field descriptors, validation shared with the API |
| `solar.ts` / `weather.ts` | Meinel clear-sky, PV model, seeded Beta/Weibull weather (independent random streams per model) |
| `turbines.ts` | WT1 curve + six archetypes (Cp(λ), sizing rules, Weibull energy) |
| `battery.ts` | OCV(SoC), exact I·R current solutions |
| `management.ts` | ESP32 shed tiers, hysteresis, dwell |
| `engine.ts` | `Simulation.step()`: dispatch, charging, SoC, estimator, LVD; `runSimulation()` with indicators |
| `configs.ts` | Configurations A–E (+S), turbine comparison |
| `checks.ts` | Section 4.2 engineering design calculations |
| `telemetry.ts` | INA226 quantisation and ESP32-style log records |

Dispatch order per step: generation → management decision (estimated SoC) → loads in priority order → battery discharge limits →
charging (taper, current limit) → dump / curtail → SoC update → estimator (+ sensor offset, resync) → LVD state.
Energy is conserved exactly (tested).

## API
Routes under `/api`: `auth/*`, `me`, `users`, `scenarios`, `runs`, `reports/:runId.pdf`, `design-params`, `turbines`, `compare-turbines`, `audit`, `ingest/telemetry`.
Security: signed HttpOnly cookie, CSRF synchroniser token, Origin check, rate limits, Zod on every body, Helmet, central `can()` gate, audit on every mutation.

## Web
State: Zustand (theme, design, scenario, last run) + TanStack Query (server data). Simulation runs in the browser for responsiveness;
saved runs are re-run on the server (deterministic) for CSV/PDF.

## Decisions to review (see also About / Method in the app)
1. SQLite locally and Turso (hosted libSQL) in production through Prisma's libSQL adapter; JSON stored as text. CSV series: local folder in dev, private Vercel Blob in production.
2. Email one-time code, no passwords; stateless signed cookie (logout clears the cookie; deactivation is checked on every request).
3. CC2 efficiency applied to every turbine (WT1 curve is pre-controller).
4. Extra configuration “S” (solar + battery) as the baseline for the central question.
5. Loads are all-or-nothing in priority order; LVD1 also trips when the battery sits at the critical level and cannot serve a load.
6. Optional inverter S4 is drawn but not simulated.
