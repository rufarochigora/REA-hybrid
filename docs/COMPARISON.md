# v1 and detailed engine comparison

Default scenario, 3 day(s)

| Energy (Wh) | v1 | detailed |
|---|---|---|
| PV delivered | 1205.803 | 151.055 |
| Wind delivered | 1114.710 | 1635.208 |
| Loads served | 675.000 | 663.411 |

Detailed closure error 1.54e-10, non-converged steps 0.

Notes: v1 "PV delivered" is available generation before curtailment (v1 curtailed about 796 Wh in this run); the detailed figure is what CC1 actually delivered, so the two PV rows are not like for like.
With wind disabled, detailed PV is 742 Wh against v1's 1206 Wh available less 549 Wh curtailed (657 Wh).
The detailed model also delivers more wind energy, much of it dumped (about 883 Wh), which limits PV uptake. Neither engine is validated against measurement.
