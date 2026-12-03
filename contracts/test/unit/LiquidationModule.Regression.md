# LiquidationModule regression tests

File: `test/unit/LiquidationModule.Regression.unit.t.sol`. Run: `forge test --match-contract LiquidationModuleRegressionTest -vv`.

| Test | Objective | Expected on current code | Result |
| --- | --- | --- | --- |
| `test_emptyingLiquidation_preservesExcessLiquidity` | One liquidation seizes the whole supply of a Custom range position `[-100, 100]` in band `[-1000, 1000]` | Only dust above the seized worth is unwound | PASS after the dust sweep: the borrower keeps the excess |
| `test_emptyingAfterPartialLiquidation_preservesExcessLiquidity` | A partial liquidation, then one that empties the account | Credit can exceed supply after the first; the second does not take the stranded liquidity | PASS after the dust sweep |
| `test_reportsCapacityToCreditAcrossCustomRangePrices` | cap / credit on the test band (±10%) across shapes and prices | Between 1.00x and about 1.09x | Observed up to 1.0874x |
| `test_reportsCapacityToCreditAcrossVolatileBandTicks` | cap / credit on the production Volatile band (ticks ±10,640) | Well above 1x for sub-band positions | Observed 1.28x to 1.34x at the center, up to 2.44x for an edge position after the price crosses the band |
| `test_reportsUnitDecimalsForEqualPrice18DecimalTokens` | Unit decimals of 18/18 $1 pairs under `MIN_UNIT_VALUE = $1` | Custom range bands cannot list | Stable, Correlated and Volatile return 0 (`UnitValueTooLow`); Full range returns 18 ($2) |

## Fix check

The dust sweep is in `LiquidationModule._plan`. `forge test --match-contract LiquidationModuleRegressionTest` passes:
the borrower keeps the excess. `LiquidationModuleUnitTest` (24) and `LiquidationEconomics` were run with it. The
"always `r.seized`" variant was not kept: it leaves about 1e3 wei of Full range credit pledged and fails three tests.
