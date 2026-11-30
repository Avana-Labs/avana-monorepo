# AvanaUmbrella design record

Avana Labs' decisions on deficit coverage for Avana's CDP Spokes: whose money pays a recorded deficit, in what order, when, and how it is held. The record gives the reasons, a worked example and Avana Labs' answer to each objection it considered.

## Thesis

AvanaUmbrella covers deficits with Aave's Umbrella model. It is Avana's fork of Aave's V4 `UmbrellaSpoke` (BGD Labs, aave-dao/aave-umbrella#4 at `b973d4f`) and lives in `contracts/src/umbrella/`. A recorded deficit is paid in this order, inside the liquidation that records it:

1. **The Avana Deficits Offset**, escrowed in the Umbrella as Hub supply.
2. **Umbrella stakers**, who stake the borrowed asset's `TokenizationSpoke` supply shares and are slashed for the eligible deficit above the offset.
3. **Aave's suppliers**, for whatever neither covers. It stays recorded on the Hub and is disclosed.

## Decisions and reasons

1. **One Umbrella, on Aave's model.** The deficit accounting (offset, pending deficit, slashable deficit), the stake token and the rewards controller are Aave's. Stakers, risk providers and the DAO read the same model they read for Aave Core. The stake token and rewards controller are Aave's code, unchanged. The Umbrella itself is Avana's, because the properties below cannot be added from outside it.
2. **The offset is escrowed, not promised.** In Aave's `UmbrellaSpoke` the offset is a number and the money sits in a treasury, for Aave the Collector. Avana's Umbrella holds the offset itself as Hub supply (`fundDeficitOffset`), and an offset increase reverts unless the covered Spokes' offsets fit in the escrow. Stakers can verify the first loss onchain, and the escrow earns the Hub supply rate while it waits.
3. **The offset grows from fees.** The 20% share of the liquidation bonus is routed to the offset wallet, converted into the debt asset and added to the escrow. The offset builds up with every liquidation and with interest, not as a one-time amount.
4. **Anyone can apply the escrow.** `coverDeficitOffsetFromEscrow` and `settle` are permissionless, so no operator has to act for Avana's first loss to be paid. The wallet-paid `coverDeficitOffset` remains for a coverage manager who pays from outside the escrow.
5. **A funded offset survives reconfiguration.** Aave's `UmbrellaSpoke` resets a Spoke's offset to its current deficit when the stake token is replaced or the Spoke is covered again, which hands a funded first loss to stakers. Avana's Umbrella only raises the offset to that deficit, never lowers it.
6. **Stakers get notice before their exposure grows.** An offset reduction, an escrow withdrawal and the slashing of a newly covered Spoke while stake exists wait `COVERAGE_NOTICE`, 22 days. That is longer than the 20-day cooldown plus the 2-day unstake window, so a staker who disagrees can leave first. An escrow withdrawal also reverts while a covered Spoke has a deficit its offset owes, and unless the remaining escrow still covers every offset.
7. **Stake is Aave supply, valued without an oracle.** Stakers stake the hub asset's `TokenizationSpoke` shares, as Aave's `UmbrellaSpoke` interface expects and as Aave's V3 Umbrella stakes waTokens. Stakers keep earning the supply rate, so rewards add to their return rather than make all of it. The Umbrella recognises that stake (`StakeKind.HubShares`, or `Underlying` for the hub asset itself) and slashes it by the share price, with no price feed in the path. Any other asset is slashed by oracle (`Priced`).
8. **A slash settles in the same call.** For `HubShares` and `Underlying` stakes the slashed funds go to the Umbrella, which redeems shares, adds the assets to the Hub and eliminates the deficit at once. The few wei of Hub share rounding are paid from the slashed stake. If the Hub cannot pay the shares out, they go to the slashed funds recipient and the amount stays pending until it is settled.
9. **The liquidation settles its own deficit.** The RiskModule names a debt reserve's Umbrella (`setDeficitSettler`, only one that covers the Spoke). After a liquidation that empties an account, the LiquidationModule calls `settle` with `SETTLEMENT_GAS` (1.5M). The liquidation reverts unless the liquidator leaves that much gas, so the call cannot be starved. A settlement that still fails emits `DeficitSettlementFailed` and never blocks the liquidation; anyone can retry `settle`.
10. **No Aave V4 code is compiled in.** Aave V4's licence permits test use only. The Umbrella reaches Aave V4 through Avana's interface mirrors in `src/dependencies/aave/` and reproduces the three arithmetic helpers it needs in `UmbrellaMath`.
11. **Coverage is optional.** Borrowing does not depend on it. A debt reserve without a deficit settler keeps its deficit recorded on the Hub.

## Worked example

A USDC Spoke has a 2,500 USDC escrowed offset and 250,000 USDC of staked supply shares. A liquidation empties an account and Aave records a 10,000 USDC deficit.

| Design | Who pays | When | Left on the Hub |
|---|---|---|---|
| AvanaUmbrella | Escrow 2,500, stakers 7,500 | In the liquidation | 0 |
| Aave's `UmbrellaSpoke` | Treasury 2,500 when an operator acts; stakers 7,500, slashed when someone calls `slash` and settled when the collector pays | Three separate transactions | 10,000 until the operator and the collector act |
| Avana's former First-Loss Reserve | Avana's reserve, then the DAO offset | When the coverage caller acts | The rest beyond both layers |

With Aave's `UmbrellaSpoke`, a staker inside their unstake window can withdraw between the liquidation and the slash, leaving the deficit to the remaining stakers or the Hub. In AvanaUmbrella no block separates them. `test_umbrellaSettlesTheDeficitInTheLiquidation` (`test/integration/LiquidationEconomics.AaveV4.integration.t.sol`) runs the whole sequence on Aave V4 inside one liquidation.

## Objections considered

- **"Forking Aave's code moves Avana away from the DAO."** The accounting model, events, stake token and rewards are Aave's. Each change is small, listed in `IAvanaUmbrella` and offered upstream with the tests that show it.
- **"Settlement inside a liquidation makes liquidations more expensive."** Only liquidations that empty an account with debt left over call it, and those are the ones that create bad debt. Gas is capped and failure never blocks the liquidation.
- **"Supply shares can be illiquid exactly when they are slashed."** Then the shares go to the slashed funds recipient and the amount stays pending. Nothing is lost; settlement waits for liquidity. Covering from the escrow burns supply shares and needs no liquidity at all.
- **"A 22-day notice delays protection for a newly covered Spoke."** Only when stake already exists. Covering a Spoke before stake arrives needs no notice.
- **"An escrow can be drained when it is needed."** A withdrawal waits 22 days, reverts while a covered Spoke has a deficit its offset owes, and never leaves an offset unfunded.
