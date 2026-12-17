# Phase 7a: circuit-level Live view
Added `apps/web/src/pages/DetailedLive.tsx`; `App.tsx` now routes `/` to it (the old view is one button away).
Done: detailed engine live, both rails and three phases, flow by solved current, component readings, inspector with trend, S1-S4/SW-B, S2 hazard warning.
Added in 7b: fault injection, event log, load overrides, voltage probe, PV I-V/P-V curve.
Added in 7c: Component Lab (PV, fuse, battery), battery voltage plot, reconstructed WT1 waveforms, fuse and switch symbols.
Added in 7d-7e: CC2 and wind branch wiring, display fixes, BB2 net labels, view-only look-back.
Still open: provenance badges, return-current animation, true rewind, Web Worker, full IEC symbols, converter lab and CC1 ripple.
Assumption: electrical step capped at 10 s in this view.
Checked: web typecheck and production build. Not checked in a browser.
Run: `npm install && npm run build -w packages/sim-core && npm run dev`
