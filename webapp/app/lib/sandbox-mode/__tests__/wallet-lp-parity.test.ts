import { describe, expect, it } from "vitest"
import { applyBorrowAction } from "@sandbox/app/lib/credit-engine/actions"
import { parseFixed, usd6ToNumber, type BorrowSystemState } from "@sandbox/app/lib/credit-engine"
import { mergeConvexMarketSnapshots, type ConvexMarketSnapshot } from "@sandbox/app/lib/borrow-system/market-hydration"
import { walletLpFromBorrowRows } from "@sandbox/app/lib/borrow-system/wallet-lp-balances"
import { EXAMPLE_UNI_MARKET_ID, makeExampleBorrowSystemState } from "@sandbox/app/lib/credit-engine/__tests__/fixtures"
import { sandboxBalanceRows } from "../wallet-balances"

/**
 * SQ10: the Pledge form's "available LP" (the credit engine's `walletLpBalancesUsd6`) and Portfolio's unpledged LP row
 * (the engine's `productBalances.borrow` row, which the engine reprices at its live pool price) must read the same
 * figure, before and after the pool's LP price moves.
 */

const WALLET = "wallet-1"
const MARKET = EXAMPLE_UNI_MARKET_ID
const LP_TOKENS = 12.3456

function snapshot(lpPriceUsd: number): ConvexMarketSnapshot {
  return {
    slug: MARKET,
    scope: "pool",
    suppliedUsd: 1_000_000,
    borrowedUsd: 100_000,
    availableUsd: 900_000,
    utilizationPct: 10,
    supplyApyPct: 5,
    borrowAprPct: 0,
    tvlUsd: 1_000_000,
    volumeUsd: 0,
    feesUsd: 0,
    maxLtvPct: 70,
    lpPriceUsd,
  }
}

/** Portfolio's unpledged LP value: the engine row for that pool, as `sandboxBalanceRows` maps it. */
function portfolioLpUsd(lpPriceUsd: number, tokens = LP_TOKENS) {
  const row = { _id: "b1", marketId: MARKET, symbol: "WETH/USDC", amount: tokens, valueUsd: tokens * lpPriceUsd, state: "poolAvailable" }
  const rows = sandboxBalanceRows({ liquid: [], lend: [], multiply: [], borrow: [row] }, WALLET)
  return { row, valueUsd: rows.find((entry) => entry.sourceType === "borrow_collateral_unpledged")!.valueUsd }
}

function hydrate(state: BorrowSystemState, rows: Parameters<typeof walletLpFromBorrowRows>[0]): BorrowSystemState {
  const account = state.accounts[WALLET]!
  return { ...state, accounts: { ...state.accounts, [WALLET]: { ...account, ...walletLpFromBorrowRows(rows, state.markets) } } }
}

const pledgeFormUsd = (state: BorrowSystemState) => usd6ToNumber(state.accounts[WALLET]!.walletLpBalancesUsd6[MARKET] ?? 0n)

describe("wallet LP parity between the Pledge form and Portfolio", () => {
  it("agrees at hydration and again after the pool's LP price moves, without a new hydration", () => {
    let state = mergeConvexMarketSnapshots(makeExampleBorrowSystemState(), [snapshot(2_618.53)])
    const atHydration = portfolioLpUsd(2_618.53)
    state = hydrate(state, [atHydration.row])
    expect(pledgeFormUsd(state)).toBeCloseTo(atHydration.valueUsd, 2)

    // The engine's 10-minute LP reprice: Portfolio's row moves, and so does the session's pool price.
    state = mergeConvexMarketSnapshots(state, [snapshot(2_624.14)])
    expect(pledgeFormUsd(state)).toBeCloseTo(portfolioLpUsd(2_624.14).valueUsd, 2)
  })

  it("keeps repricing what is left after a pledge", () => {
    let state = mergeConvexMarketSnapshots(makeExampleBorrowSystemState(), [snapshot(2_000)])
    state = hydrate(state, [portfolioLpUsd(2_000).row])
    // Pledge a quarter of the LP: 3.0864 tokens' worth at $2,000.
    state = applyBorrowAction(state, {
      type: "supplyCollateral",
      walletId: WALLET,
      marketId: MARKET,
      amountUsd6: parseFixed((LP_TOKENS * 0.25 * 2_000).toFixed(6), 6),
    })
    expect(pledgeFormUsd(state)).toBeCloseTo(LP_TOKENS * 0.75 * 2_000, 2)
    state = mergeConvexMarketSnapshots(state, [snapshot(2_100)])
    expect(pledgeFormUsd(state)).toBeCloseTo(portfolioLpUsd(2_100, LP_TOKENS * 0.75).valueUsd, 2)
  })

  it("keeps a row whose amount still holds dollars at its dollars", () => {
    const state = mergeConvexMarketSnapshots(makeExampleBorrowSystemState(), [snapshot(2_000)])
    const lp = walletLpFromBorrowRows([{ marketId: MARKET, amount: 500, valueUsd: 500, state: "poolAvailable" }], state.markets)
    expect(usd6ToNumber(lp.walletLpBalancesUsd6[MARKET]!)).toBe(500)
    expect(lp.walletLpTokens[MARKET]).toBeUndefined()
  })
})
