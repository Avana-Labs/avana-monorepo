# liquidator

Avana's own liquidation bot, the **LiquidationBot**, outside the protocol and its audit. It is the first committed operator: it liquidates every Avana account below health factor 1, whether or not the bonus pays.

## How it works

Every pass, the bot:

1. Reads every account the AaveAdapter has deployed, from its `AccountCreated` events.
2. Reads each account's health factor on its Spoke.
3. For an account below 1, picks the debt reserve with the largest debt and funds the liquidation one of two ways ([`decide.ts`](bot/src/decide.ts)):
   - **Flash** ([`FlashLiquidator`](src/FlashLiquidator.sol)): borrows the debt asset from the chain's Aave V3 Pool, calls `LiquidationModule.liquidate` with itself as receiver, sells each pool token through one Uniswap Universal Router call along a multi-hop v3 and v4 route ([`swaps.ts`](bot/src/swaps.ts), [`routes.ts`](bot/src/routes.ts)), repays the loan and sends the profit to the bot, all in one transaction. Used first while the Aave DAO has granted the contract `FLASH_BORROWER` (no premium, as the ARFC asks). Otherwise used only when the bot's own funds do not cover the debt. A sale that falls short is topped up from the bot, up to `LIQUIDATION_BOT_MAX_TOP_UP`.
   - **Direct**: the bot repays from its own balance through `LiquidationModule.liquidate` and receives both pool tokens (liquidation in kind). Once the liquidation is confirmed, the CoW inventory ([`cow.ts`](bot/src/cow.ts)) sells each pool token that is not the debt asset back to the debt asset through a CoW Protocol order, refilling the balance the direct path uses.
4. Simulates every transaction before sending it. The flash path's `minProfit` is the simulated profit less `LIQUIDATION_BOT_PROFIT_SLIPPAGE_BPS`.

The routes, the Permit2 step and the CoW inventory are described in [`services/keeper/DESIGN.md`](../../services/keeper/DESIGN.md#flash-path-sales).

An account the bot cannot fund (no balance and no flash path) is logged as an `ALERT`.

## Signer

The bot signs only from an **encrypted Foundry keystore**:

```sh
cast wallet new ~/.foundry/keystores avana-liquidator    # or: cast wallet import avana-liquidator --interactive
```

`LIQUIDATION_BOT_KEYSTORE` points to the keystore. The password comes from the file at `LIQUIDATION_BOT_PASSWORD_FILE` (kept outside the repository, mode 600), or from a hidden prompt on the terminal when that variable is unset.

The bot refuses to start if the environment holds anything named like a private key, mnemonic, seed phrase or password. No key is in the source, tests, `.env` files, CI or command lines; the tests generate their keys at run time.

The `FlashLiquidator` contract accepts calls only from its `OPERATOR`, the keystore's address, which is set at deployment.

## Settings

| Variable | Meaning |
|---|---|
| `LIQUIDATION_BOT_RPC_URL`, `LIQUIDATION_BOT_CHAIN_ID` | The chain |
| `LIQUIDATION_BOT_ADAPTER`, `LIQUIDATION_BOT_LIQUIDATION_MODULE` | Avana's AaveAdapter and LiquidationModule; the RiskModule and LPVault are read from the module |
| `LIQUIDATION_BOT_DEBT_RESERVES` | Debt reserve ids to check, comma-separated |
| `LIQUIDATION_BOT_FLASH_LIQUIDATOR`, `LIQUIDATION_BOT_UNIVERSAL_ROUTER` | Optional flash path: the contract and the chain's Universal Router |
| `LIQUIDATION_BOT_V4_EXACT_INPUT` | The v4 `ExactInputParams` the router decodes: `periphery-1.0` or `min-hop-price`; required with the router |
| `LIQUIDATION_BOT_SWAP_ROUTES` | Routes set per token pair, comma-separated: `0xIn>v3:500>0xMid>v4:100:1>0xOut` (a v4 hop is `v4:fee:tickSpacing[:hooks]`) |
| `LIQUIDATION_BOT_V4_QUOTER`, `LIQUIDATION_BOT_ROUTE_CONNECTORS` | The V4Quoter that finds a route no setting gives, and extra tokens a found route may pass through |
| `LIQUIDATION_BOT_COW_ENABLED` | `true` turns the CoW inventory sales on (refused on a chain CoW does not trade on) |
| `LIQUIDATION_BOT_COW_API_URL` | The CoW order book; by default `https://api.cow.fi/<network>` of the chain |
| `LIQUIDATION_BOT_COW_SLIPPAGE_BPS`, `LIQUIDATION_BOT_COW_MAX_FEE_BPS` | Share of the quoted output an order may give up, and most network cost a sale may carry (both default 100) |
| `LIQUIDATION_BOT_COW_MIN_SELL` | Least amount sold per token, `token:amount` in token units, comma-separated |
| `LIQUIDATION_BOT_COW_VALIDITY_SECONDS`, `LIQUIDATION_BOT_COW_RETRY_MS` | How long an order stays valid (default 1800), and the wait before a sale that could not be placed is tried again (default 300000) |
| `LIQUIDATION_BOT_MAX_TOP_UP` | Most debt asset added to a flash liquidation that sells at a loss (default 0) |
| `LIQUIDATION_BOT_PROFIT_SLIPPAGE_BPS` | Share of the simulated profit the sent transaction may lose (default 50) |
| `LIQUIDATION_BOT_FROM_BLOCK`, `LIQUIDATION_BOT_POLL_MS` | Where discovery starts, and the pause between passes |
| `LIQUIDATION_BOT_KEYSTORE`, `LIQUIDATION_BOT_PASSWORD_FILE` | The signer (see above) |

```sh
npm start --workspace liquidator
```

## Layout and tests

- `src/`, `test/`: Foundry contracts. They compile against `../../contracts/src` (remapped as `avana/`) and its dependencies, so run `forge soldeer install` in `contracts/` first. The swap step reuses the periphery's `SwapCalls`, with a Permit2 allowance of each swap's target for the sale only. Run `forge test -j 2` here (CI: the `liquidator` job in `contracts.yml`).
- `bot/`: the TypeScript runner and its vitest suite. Run `npm test --workspace liquidator` (CI: `services.yml`).

The bot runner (`services/keeper`) hosts the LiquidationBot in production: one instance per integration of a release manifest, accounts from the indexer's bot stream, alerts and a heartbeat to the monitor, the kill switch. Deploy step `09_ListMarkets` registers the bot's address as a keeper in each RiskModule (`addKeeper`), and `11-fund-keepers` refills its gas from the keeper top-up wallet.
