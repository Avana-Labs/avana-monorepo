import { describe, expect, it } from "vitest"
import {
  parseFixed,
  simulateBorrow,
  simulateLiquidation,
  simulateRepay,
  simulateWithdraw,
} from "@sandbox/app/lib/credit-engine"
import {
  EXAMPLE_UNI_MARKET_ID,
  EXAMPLE_UNI_USDC_ASSET_ID,
  EXAMPLE_WALLET_1_DEBT_ID,
  makeExampleBorrowSystemState,
} from "./fixtures"

describe("borrow engine multi-user simulation", () => {

  it("simulates borrow with reduced capacity and health plus structured preview output", () => {
    const state = makeExampleBorrowSystemState()
    const preview = simulateBorrow(state, {
      type: "borrow",
      walletId: "wallet-1",
      marketId: EXAMPLE_UNI_MARKET_ID,
      assetId: EXAMPLE_UNI_USDC_ASSET_ID,
      amountUsd6: parseFixed("1200", 6),
    })

    expect(preview.allowed).toBe(true)
    expect(preview.actionType).toBe("borrow")
    expect(preview.after.metrics.totalBorrowedUsd6).toBeGreaterThan(preview.before.metrics.totalBorrowedUsd6)
    expect(preview.after.metrics.borrowCapacityUsd6).toBe(preview.before.metrics.borrowCapacityUsd6)
    expect(preview.after.metrics.availableBorrowCapacityUsd6).toBeLessThan(
      preview.before.metrics.availableBorrowCapacityUsd6,
    )
    expect(preview.after.metrics.healthFactorWad).toBeLessThan(preview.before.metrics.healthFactorWad)
    expect(preview.after.state.transactions.at(-1)?.kind).toBe("borrow")
    expect(preview.before.metrics).toMatchObject({
      collateralValueUsd6: expect.any(BigInt),
      totalBorrowedUsd6: expect.any(BigInt),
    })
  })

  it("warns when borrow leaves the position close to liquidation", () => {
    const state = makeExampleBorrowSystemState()
    state.accounts["wallet-1"]!.collateralPositions = state.accounts["wallet-1"]!.collateralPositions.filter(
      (position) => position.marketId === EXAMPLE_UNI_MARKET_ID,
    )

    const preview = simulateBorrow(state, {
      type: "borrow",
      walletId: "wallet-1",
      marketId: EXAMPLE_UNI_MARKET_ID,
      assetId: EXAMPLE_UNI_USDC_ASSET_ID,
      amountUsd6: parseFixed("4500", 6),
    })

    expect(preview.allowed).toBe(true)
    expect(preview.riskLabel).toBe("warning")
    expect(preview.warnings.length).toBeGreaterThan(0)
    expect(preview.after.metrics.healthFactorWad).toBeLessThan(parseFixed("1.5", 18))
  })

  it("rejects borrow simulations above the safe limit with validation feedback", () => {
    const state = makeExampleBorrowSystemState()
    const preview = simulateBorrow(state, {
      type: "borrow",
      walletId: "wallet-1",
      marketId: EXAMPLE_UNI_MARKET_ID,
      assetId: EXAMPLE_UNI_USDC_ASSET_ID,
      amountUsd6: parseFixed("20000", 6),
    })

    expect(preview.allowed).toBe(false)
    expect(preview.validationErrors.length).toBeGreaterThan(0)
    expect(preview.after.state).toBe(state)
  })

  it("simulates repay with lower debt, improved health, and full repayment support", () => {
    const state = makeExampleBorrowSystemState()
    const preview = simulateRepay(state, {
      type: "repay",
      walletId: "wallet-1",
      debtPositionId: EXAMPLE_WALLET_1_DEBT_ID,
      amountUsd6: parseFixed("6200", 6),
    })

    expect(preview.allowed).toBe(true)
    expect(preview.after.metrics.totalBorrowedUsd6).toBe(0n)
    expect(preview.after.metrics.healthFactorWad).toBeNull()
    expect(preview.after.state.accounts["wallet-1"]!.debtPositions).toHaveLength(0)
  })

  it("simulates withdraw with lower collateral and blocks unsafe withdrawals", () => {
    const state = makeExampleBorrowSystemState()
    const safePreview = simulateWithdraw(state, {
      type: "removeCollateral",
      walletId: "wallet-1",
      positionId: "wallet-1:weth-usdc",
      amountUsd6: parseFixed("1000", 6),
    })

    expect(safePreview.allowed).toBe(true)
    expect(safePreview.after.metrics.collateralValueUsd6).toBeLessThan(safePreview.before.metrics.collateralValueUsd6)
    expect(safePreview.after.metrics.healthFactorWad).toBeLessThan(safePreview.before.metrics.healthFactorWad)

    const blockedPreview = simulateWithdraw(state, {
      type: "removeCollateral",
      walletId: "wallet-1",
      positionId: "wallet-1:weth-usdc",
      percentBps: 10_000,
    })

    expect(blockedPreview.allowed).toBe(false)
    expect(blockedPreview.validationErrors.length).toBeGreaterThan(0)
  })

  it("simulates liquidation previews without mutating the source state", () => {
    const state = makeExampleBorrowSystemState()
    const debt = state.accounts["wallet-1"]!.debtPositions[0]!
    debt.principalBorrowedUsd6 = parseFixed("18000", 6)
    debt.debtSharesUsd6 = parseFixed("18000", 6)
    const originalDebt = debt.debtSharesUsd6
    const originalTransactions = state.transactions.length

    const preview = simulateLiquidation(state, {
      type: "liquidate",
      walletId: "wallet-1",
      positionId: "wallet-1:weth-usdc",
      debtPositionId: EXAMPLE_WALLET_1_DEBT_ID,
      repayAmountUsd6: parseFixed("2000", 6),
    })

    expect(preview.allowed).toBe(true)
    expect(preview.riskLabel).toBe("danger")
    expect(preview.after.metrics.totalBorrowedUsd6).toBeLessThan(preview.before.metrics.totalBorrowedUsd6)
    expect(preview.after.metrics.collateralValueUsd6).toBeLessThan(preview.before.metrics.collateralValueUsd6)
    expect(state.accounts["wallet-1"]!.debtPositions[0]!.debtSharesUsd6).toBe(originalDebt)
    expect(state.transactions).toHaveLength(originalTransactions)
  })
})
