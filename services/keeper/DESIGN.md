# Bot runner design

`services/keeper` is Avana's **bot runner**: the long-running process that hosts Avana's own bots against one chain's release manifest. Today it runs one kind of bot, the **LiquidationBot** (`packages/liquidator/bot`, the TypeScript half of the `packages/liquidator/` package from step 8), once per AMM integration.

## Naming

- **LiquidationBot** is the liquidation logic: it reads health factors, decides how to fund a liquidation (own funds or the `FlashLiquidator`'s Aave V3 flash loan) and sends `LiquidationModule.liquidate` or `FlashLiquidator.flashLiquidate`. Its class, settings (`LIQUIDATION_BOT_*`) and docs carry that name.
- **Keeper** stays the name of what is generic to running bots: this package (`@avana/keeper`, the `keeper` image and compose service), its `KEEPER_*` settings (manifest, stream, monitor, kill switch, metrics), the monitor's keeper feed (`/v1/keeper/*`, `MONITOR_KEEPER_INSTANCES`) and the keeper wallets. It is also the contracts' own word: the RiskModules' **keeper registry** (`addKeeper`, `getKeepers`, `NoActiveKeeper`) lists the bots whose presence lets borrowing run, and `11-fund-keepers` refills their gas from the keeper top-up wallet.

## Process

`src/main.ts` starts in this order, and any step that fails stops the process before it can sign:

1. Configuration (`config.ts`): the release manifest (`AVANA_MANIFEST`, ABI hash checked), the LiquidationBot's shared settings (`loadSettings`; its chain must be the manifest's), the optional bot stream, monitor and kill-switch sets, each all or nothing, and the supply sync mode (`KEEPER_SUPPLY_SYNC`). Secrets come from files only: the encrypted Foundry keystore and its password file, the stream key file, the monitor token file.
2. The signer (`loadSigner`), then one LiquidationBot per integration: that integration's AaveAdapter and LiquidationModule, the debt reserves of each CDP Spoke from the manifest, and the integration's `FlashLiquidator` only when its `OPERATOR` is this signer. A signer missing from the manifest's keeper registry is logged.
3. The halt flag from `KEEPER_HALT_STATE_PATH` (an unreadable file counts as halted), the mutual-TLS kill switch (`killSwitch.ts`) and the metrics endpoint.
4. One pass per `LIQUIDATION_BOT_POLL_MS`.

## The pass

`runner.ts`, for the head block:

1. **Accounts.** The indexer's bot stream (`stream.ts`, `/keeper/v1/events`): `AaveAdapter.AccountCreated` adds an account (one proxy per wallet and market) to its AaveAdapter's set, kept across passes. While the stream fails (a 503 from a store still indexing, or an indexed block more than two minutes of blocks behind the head) or after a reorg answer, the pass uses each bot's own RPC scan of `AccountCreated` instead (`AccountSet`), and logs one `ALERT` per outage.
2. **Bots.** Unless halted, each LiquidationBot runs its pass over its accounts: health factor on the market's Spoke, the debt reserve with the largest debt, the funding decision, a simulation, then the transaction. Liquidation is in kind: the bot receives both pool tokens (or, through the FlashLiquidator, sells them to repay the loan).
3. **Supply sync** (see below): accounts seen liquidated, and a few known accounts in turn, are checked for a remint entitlement, and `AaveAdapter.syncSupply` is sent when it would mint.
4. **Inventory.** With `LIQUIDATION_BOT_COW_ENABLED`, the CoW inventory that every bot of the runner shares (one wallet) follows its open orders and places new ones for the pool tokens of confirmed direct liquidations (see below).
5. **Alerts** to the monitor (`monitorSink.ts`) and the log: `M-16` pages for a liquidatable account no bot can fund; `M-10` warns for a liquidation that failed, per market; `M-09` warns once an account stays liquidatable for 60 s of block time and pages at 300 s; `M-38` warns for an inventory sale that could not be placed, expired or was cancelled.
6. **Heartbeat**: the head is reported processed; the monitor pages when an instance falls 3 blocks behind.
7. **Health report** (with `KEEPER_HEALTH_URL` and `KEEPER_HEALTH_SECRET_FILE`, `healthSink.ts`): the health factors the bots read this pass, for the accounts below 2, are posted to Convex (`POST /keeper/v1/health`, at most every 30 s), signed with the shared secret as the hex HMAC-SHA256 of `<timestamp>.<body>`. More than 1,000 accounts go as several posts, each naming the `range` of accounts it covers. Convex turns them into the wallets' health notifications. The post is not awaited by the pass; a failure is logged and the next pass sends a fresh report.
8. **Uptime heartbeat** (with `KEEPER_UPTIME_HEARTBEAT_URL_FILE`, `uptimeHeartbeat.ts`): a GET to the Better Stack heartbeat URL after a completed pass, at most once a minute, so Better Stack alerts when the runner stalls or stops. The URL is read once from its file and never logged; the beat is not awaited and a failure is only logged.

Halted, the runner keeps discovering, alerting, following open CoW orders and sent supply syncs, and posting its heartbeat, and sends and places nothing.

## Supply sync

A liquidation that seizes more vault tokens than the credit it unwinds (a narrow LP position) leaves the account a remint entitlement in the LiquidationModule. Until `AaveAdapter.syncSupply(wallet, marketId)` re-mints and re-supplies those vault tokens, Aave counts less collateral than the account's retained credit backs, so its next liquidation comes sooner and Aave's dust rule can empty it earlier. `syncSupply` is permissionless, and the runner calls it (`supplySync.ts`):

- **Trigger.** An account is queued when this runner's liquidation of it is confirmed, and when the stream serves a `LiquidationModule.Liquidated` record whose `seized` exceeds its `creditUnwound` (only such a liquidation adds entitlement), whoever liquidated. Each pass also queues the next 8 known accounts of each integration in turn while the queue is short, so a liquidation the runner did not see (RPC discovery, a restart) is synced too.
- **Check.** The account's `remintEntitlement` is read; with one, `syncSupply` is simulated from the runner's signer with the wallet from the account's `AccountProxy.OWNER`. The transaction is sent only when the simulation mints more than zero, so a sync that was already done sends nothing. After a confirmed sync the account is checked once more, since a mint capped by the market's backing headroom can leave entitlement behind.
- **Bounds.** At most 16 checks or receipt reads and 4 sends per pass; accounts seen liquidated go before the sweep's. The transactions go out after the bots' in the same pass, one at a time, from the same wallet. A failed check, a reverted transaction or one with no receipt after 64 blocks waits 2, 4, 8 … up to 256 blocks and is dropped after 8 failures in a row.
- **Modes.** `KEEPER_SUPPLY_SYNC=on` (the default) sends; `dry-run` simulates and logs what it would send; `off` turns it off. Each event is logged (`supply sync`), and `/metrics` counts confirmed syncs, failures and the queue.

## Flash-path sales

The FlashLiquidator stays atomic: inside one Aave V3 flash loan it liquidates, sells the pool tokens and repays. The loan stays on Aave V3 because a Uniswap v4 flash loan would hold the PoolManager unlocked for the whole liquidation, and the Universal Router cannot swap inside it.

Each pool token that is not the debt asset is sold in one Universal Router `execute` call (`packages/liquidator/bot/src/swaps.ts`) along a route of Uniswap v3 and v4 hops, so GHO debt and pairs such as cbBTC/WBTC are reachable:

- **Route.** A route set for the pair in `LIQUIDATION_BOT_SWAP_ROUTES` is used as it is. Otherwise the bot finds one with the chain's V4Quoter (`LIQUIDATION_BOT_V4_QUOTER`), as the app's routed Loops do: the best quote among the direct hop and every two-hop path through a connector (the market's tokens, the Spoke's debt assets, `LIQUIDATION_BOT_ROUTE_CONNECTORS`) over Uniswap's hookless v4 fee tiers and the market's own v4 pool. GHO therefore routes through the GHO/USDC or GHO/USDT v4 pool. A found route is kept for 10 minutes. A token with no route is not sold and goes to the bot with the profit.
- **Encoding.** Consecutive hops of one kind form a segment: `V3_SWAP_EXACT_IN` over a packed path, or `V4_SWAP` with `SWAP_EXACT_IN`. The first segment pays from the FlashLiquidator through Permit2 with the amount the contract writes into the calldata once the liquidation has paid out; the offset is found by encoding the call with a marker amount and is checked to be a single aligned word. Every later segment spends the router's own balance (`CONTRACT_BALANCE`, `SETTLE` then `OPEN_DELTA`), and only the last segment pays out to the caller. The router's minimum outputs are zero: the contract's `minProfit`, from a simulation of the whole transaction, bounds the sale.
- **Router version.** v4-periphery changed `ExactInputParams` (a `minHopPriceX36` array before `amountIn`). `LIQUIDATION_BOT_V4_EXACT_INPUT` names the struct of the configured router (`periphery-1.0` or `min-hop-price`) and is required with `LIQUIDATION_BOT_UNIVERSAL_ROUTER`, so a router upgrade is a configuration change, never a guess.
- **Permit2.** The Universal Router pulls its input through Permit2. The FlashLiquidator, built with the chain's Permit2, allows each swap's target through Permit2 for the swap's input during the sale only (an allowance for the current block) and clears both allowances before the loan is repaid; Permit2 is a forbidden swap target. The contract keeps its operator gate, top-up bound and profit floor.

On a local chain the Universal Router stand-in (`contracts/script/deploy/local/UniversalRouterStandIn.sol`) runs the same calldata: `V3_SWAP_EXACT_IN` over the world's v3 pools, and `V4_SWAP` with `SETTLE`, `SETTLE_ALL`, `TAKE`, `TAKE_ALL` and the router-balance sentinels.

## Inventory sales

A direct liquidation pays the bot both pool tokens. Once it is confirmed, the bot sells each one that is not the debt asset back to the debt asset through a CoW Protocol order (`packages/liquidator/bot/src/cow.ts`), so its balance refills and later liquidations take the direct path more often. A sale is not time-critical and a CoW batch auction settles it without MEV exposure. The liquidation itself never goes through CoW.

- The amount sold is the simulated payout of the liquidation, capped by the wallet's balance, summed per token pair.
- The VaultRelayer is approved once per token. Each order is a sell order of the quoted amount, at the quote's price less `LIQUIDATION_BOT_COW_SLIPPAGE_BPS`, valid for `LIQUIDATION_BOT_COW_VALIDITY_SECONDS`, signed EIP-712 by the bot's keystore, with appCode `avana-keeper` and no partner fee.
- One order per token pair is open at a time. The runner follows it every pass; an expired or cancelled order goes back in the queue. A sale below its token's `LIQUIDATION_BOT_COW_MIN_SELL`, or whose network cost exceeds `LIQUIDATION_BOT_COW_MAX_FEE_BPS` of it, waits for more of the token; a sale that could not be placed is retried after `LIQUIDATION_BOT_COW_RETRY_MS`.
- The inventory is off unless `LIQUIDATION_BOT_COW_ENABLED=true`, and the bot refuses to start with it on a chain whose order book it does not know (a local chain) unless `LIQUIDATION_BOT_COW_API_URL` names one.

## What it no longer does

The replaced keeper's jobs went with the contracts they served: pending settlement and breaker pokes (Collateralization, MarketRegistry), Lens previews, swap routes through LPVaultSwap, the operator helper and its funding Safe, KMS signing, per-class gas budgets and code checks of upgradeable contracts (the core is immutable). Keeper gas is the monitor's `M-35` and the `11-fund-keepers` step.
