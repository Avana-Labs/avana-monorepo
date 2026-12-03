# AvanaUmbrella operations

The operator tool builds wallet-reviewable calls for AvanaUmbrella (`contracts/design/umbrella.md`). Run it from the repository root with `npm run umbrella -w @avana/protocol -- <operation> ...`. It prints ordered transactions by default and never signs public-chain transactions; use the reviewed calls together in a Safe batch. `--execute-local` is available only on loopback Anvil, chain 31337 or 31338.

Every operation takes `--deployments <umbrella.json> --rpc-env <RPC_VARIABLE> --asset <GHO|USDC|USDT> --sender <wallet>`; `--rpc <loopback-url>` is also accepted. `allocate`, `settle` and `settle-pending` also need `--spoke <borrowing-spoke>`: an asset name alone must never pick which debt ledger to change.

| Operation | Who | What it does |
|---|---|---|
| `fund --amount` | anyone | Adds the debt asset to the Umbrella's offset escrow as Hub supply, with an exact approval cleared afterwards. Convert liquidation receipts (paid in the pool's two tokens) to the debt asset first; a WETH receipt funds nothing until converted. |
| `allocate --amount` | `OFFSET_MANAGER_ROLE` | Sets the Spoke's offset (the new value, not an increment). An increase must fit the escrow together with the other covered Spokes' offsets. A reduction is scheduled and applies 22 days later through `executeDeficitOffsetReduction`. |
| `settle` | anyone | Covers the Spoke's offset deficit from the escrow, then slashes and settles the rest. The LiquidationModule already does this in the liquidation; use it to retry after a `DeficitSettlementFailed` event. |
| `settle-pending --amount` | slashed funds recipient | Pays a pending deficit the slashing call could not settle (a stake of another asset, or supply shares the Hub could not pay out). Redeems forwarded supply shares first. The amount is a maximum spend; a tiny explicit margin covers Hub rounding, for example `10.000001` USDC to settle 10 USDC. |
| `withdraw-request --amount [--to]` | `OFFSET_MANAGER_ROLE` | Schedules an escrow withdrawal to `--to` (default the sender). |
| `withdraw-execute` | `OFFSET_MANAGER_ROLE` | Executes it 22 days later, only while no covered Spoke has a deficit its offset owes and the remaining escrow still covers every offset. |

Example proposals, substituting actual wallets and a deployment file:

```sh
npm run umbrella -w @avana/protocol -- fund --deployments /path/umbrella.json --rpc-env RPC_SEPOLIA --asset USDC --sender 0xTREASURY --amount 1000
npm run umbrella -w @avana/protocol -- allocate --deployments /path/umbrella.json --rpc-env RPC_SEPOLIA --asset USDC --sender 0xGOVERNANCE --spoke 0xBORROWING_SPOKE --amount 1000
npm run umbrella -w @avana/protocol -- settle --deployments /path/umbrella.json --rpc-env RPC_SEPOLIA --asset USDC --sender 0xANYONE --spoke 0xBORROWING_SPOKE
npm run umbrella -w @avana/protocol -- settle-pending --deployments /path/umbrella.json --rpc-env RPC_SEPOLIA --asset USDC --sender 0xSLASH_RECIPIENT --spoke 0xBORROWING_SPOKE --amount 10.000001
```

Review the chain, Hub, debt asset, Spoke, sender and spending amount before approving a batch. Plans read one block; regenerate them after a deficit, role, funding or Hub configuration changes. The local executor also clears allowances if a step fails. The tool does not sell collateral, raise Aave borrowing caps, deploy the Umbrella or turn coverage on for a market.
