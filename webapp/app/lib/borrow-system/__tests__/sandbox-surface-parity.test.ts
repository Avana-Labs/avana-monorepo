import { describe, expect, it } from "vitest"
import { parseFixed, type BorrowSystemState } from "@sandbox/app/lib/credit-engine"
import { SandboxTransactionAdapter } from "@sandbox/app/lib/borrow-system/sandbox-transaction-adapter"
import { selectBorrowableAssets } from "@sandbox/app/lib/borrow-system/selectors"
import {
  EXAMPLE_UNI_MARKET_ID,
  EXAMPLE_UNI_USDC_ASSET_ID,
  EXAMPLE_WALLET_1_DEBT_ID,
  makeExampleBorrowSystemState,
} from "@sandbox/app/lib/credit-engine/__tests__/fixtures"
import { mapBorrowTransactionPreviewToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import {
  availableToBorrowUsd,
  selectPortfolioDebtRows,
  selectPortfolioSupplyRows,
} from "@/app/lib/borrow-system/dashboard-selectors"
import { buildRepayPreviewModel } from "@/app/lib/borrow-system/preview-builders"
import type { BorrowSystemState as AppBorrowSystemState } from "@/app/lib/borrow-system/model"

// SQ5 / SQ6 / SQ7: in Sandbox the borrow form, the repay review and Portfolio read one account per market (as on chain)
// and one borrow rate. A second pledged market on the same Spoke used to lift the form's health factor and "Available
// to borrow" above Portfolio's, and the form's rate (base + modelled premium) read above Portfolio's (base × (1 +
// the market's premium)).

const WALLET = "wallet-1"
const SECOND_MARKET_ID = "uni-v3-bluechip-wbtc-usdc"

function twoMarketsOnOneSpoke(): BorrowSystemState {
  const state = makeExampleBorrowSystemState()
  const uni = state.markets[EXAMPLE_UNI_MARKET_ID]!
  uni.listPremiumBps = 70
  state.markets[SECOND_MARKET_ID] = { ...structuredClone(uni), id: SECOND_MARKET_ID }
  state.accounts[WALLET]!.collateralPositions.push({
    id: `${WALLET}:wbtc-usdc`,
    marketId: SECOND_MARKET_ID,
    collateralShares: parseFixed("20", 18),
    principalTokenAmount: parseFixed("20", 18),
    collateralEnabled: true,
  })
  return state
}

function harness(state: BorrowSystemState) {
  let current = state
  const adapter = new SandboxTransactionAdapter({
    readState: () => current,
    writeState: (next) => {
      current = next
    },
    now: () => state.now,
    generateId: (() => {
      let count = 0
      return (prefix: string) => `${prefix}-${++count}`
    })(),
  })
  return Object.assign(adapter, { getState: () => current })
}

const app = (state: BorrowSystemState) => state as unknown as AppBorrowSystemState

describe("Sandbox borrow surfaces read one account and one rate", () => {
  it("gives the borrow form Portfolio's health factor, available to borrow and borrow APY", async () => {
    const state = twoMarketsOnOneSpoke()
    const adapter = harness(state)
    const preview = await adapter.previewTransaction(
      adapter.createIntent({
        type: "borrow",
        walletId: WALLET,
        marketId: EXAMPLE_UNI_MARKET_ID,
        assetId: EXAMPLE_UNI_USDC_ASSET_ID,
        amountUsd6: parseFixed("100", 6),
      }),
    )
    const row = selectPortfolioSupplyRows(app(state), WALLET).find((entry) => entry.pool.id === EXAMPLE_UNI_MARKET_ID)!

    // Health factor: the form's "before" is Portfolio's figure for the same market.
    expect(Number(preview.before.healthFactorWad) / 1e18).toBeCloseTo(row.healthFactor!, 6)

    // Available to borrow: the form's balance line (its Max) equals Portfolio's per-pool figure.
    const maxBorrowUsd = Number(preview.before.availableBorrowCapacityUsd6) / 1e6
    const ui = mapBorrowTransactionPreviewToActionUi(preview, {
      symbol: "USDC",
      amountUsd: 100,
      priceUsd: 1,
      marketLabel: "WETH / USDC",
      ratePct: 0,
      balanceLabel: "Available to borrow",
      balanceUsd: maxBorrowUsd,
      liquidationThresholdPct: 82,
      maxBorrowUsd,
      availableLiquidityUsd: null,
    })
    const portfolioAvailable = availableToBorrowUsd(app(state), WALLET, EXAMPLE_UNI_MARKET_ID)
    expect(row.remainingBorrowPowerUsd).toBe(portfolioAvailable)
    expect(portfolioAvailable).toBeGreaterThan(0)
    expect(ui.balanceValue).toBe(formatActionUsd(portfolioAvailable))

    // Borrow APR: the form's rate is Portfolio's debt-row rate and the repay receipt's.
    const formApr = selectBorrowableAssets(state, WALLET, EXAMPLE_UNI_MARKET_ID).find(
      (asset) => asset.id === EXAMPLE_UNI_USDC_ASSET_ID,
    )!.borrowApr
    const debtRow = selectPortfolioDebtRows(app(state), WALLET).find((entry) => entry.id === EXAMPLE_WALLET_1_DEBT_ID)!
    expect(formApr).toBeCloseTo(debtRow.borrowApr, 9)
    const repay = buildRepayPreviewModel(app(state), WALLET, EXAMPLE_WALLET_1_DEBT_ID, 1_000)
    expect(repay.yearlyInterestSavedUsd).toBeCloseTo((1_000 * aprToApyPct(formApr)) / 100, 6)
  })

  it("keeps a second market's collateral out of this market's repay preview", async () => {
    const state = twoMarketsOnOneSpoke()
    const adapter = harness(state)
    const preview = await adapter.previewTransaction(
      adapter.createIntent({
        type: "repay",
        walletId: WALLET,
        debtPositionId: EXAMPLE_WALLET_1_DEBT_ID,
        amountUsd6: parseFixed("100", 6),
      }),
    )
    const row = selectPortfolioSupplyRows(app(state), WALLET).find((entry) => entry.pool.id === EXAMPLE_UNI_MARKET_ID)!
    expect(Number(preview.before.healthFactorWad) / 1e18).toBeCloseTo(row.healthFactor!, 6)
  })

  it("keeps each market's debt and charges it the rate every surface shows", async () => {
    const state = twoMarketsOnOneSpoke()
    const adapter = harness(state)
    const intent = adapter.createIntent({
      type: "borrow",
      walletId: WALLET,
      marketId: SECOND_MARKET_ID,
      assetId: EXAMPLE_UNI_USDC_ASSET_ID,
      amountUsd6: parseFixed("100", 6),
    })
    await adapter.previewTransaction(intent)
    await adapter.executeTransaction(intent)
    const next = adapter.getState()
    const debts = next.accounts[WALLET]!.debtPositions
    // Another market's borrow of the same asset is its own debt, not merged into the first market's.
    expect(
      debts
        .filter((debt) => debt.assetId === EXAMPLE_UNI_USDC_ASSET_ID)
        .map((debt) => debt.marketId)
        .sort(),
    ).toEqual([EXAMPLE_UNI_MARKET_ID, SECOND_MARKET_ID].sort())
    for (const debt of debts) {
      const shown = selectPortfolioDebtRows(app(next), WALLET).find((row) => row.id === debt.id)
      if (shown) expect(Number(debt.borrowRateWad) / 1e16).toBeCloseTo(shown.borrowApr, 9)
    }
  })
})
