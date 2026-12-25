import { describe, expect, it } from "vitest"
import { RAY, parseFixed } from "@sandbox/app/lib/credit-engine"
import {
  calculateCollateralValueUsd6,
  collateralInterestEarnedUsd6,
  currentCollateralValueUsd6,
  currentDebtValueUsd6,
  debtInterestOwedUsd6,
} from "@sandbox/app/lib/credit-engine/valuation"
import { makeExampleBorrowSystemState } from "./fixtures"

describe("borrow valuation helpers", () => {

  it("tracks accrued collateral yield through the supply index", () => {
    const state = makeExampleBorrowSystemState()
    const market = state.markets["uni-v3-bluechip-weth-usdc"]!
    const position = state.accounts["wallet-1"]!.collateralPositions[0]!

    market.snapshot.supplyIndexRay = RAY + parseFixed("0.05", 18) * (RAY / parseFixed("1", 18))

    expect(collateralInterestEarnedUsd6(position, market)).toBe(parseFixed("761.15325", 6))
  })

  it("values debt and interest from debt shares plus debt index", () => {
    const state = makeExampleBorrowSystemState()
    const debt = state.accounts["wallet-1"]!.debtPositions[0]!

    debt.debtIndexRay = RAY + parseFixed("0.08", 18) * (RAY / parseFixed("1", 18))

    expect(currentDebtValueUsd6(debt)).toBe(parseFixed("6696", 6))
    expect(debtInterestOwedUsd6(debt)).toBe(parseFixed("496", 6))
  })

  it("values multiple LP collateral positions independently and sums wallet total", () => {
    const state = makeExampleBorrowSystemState()
    const account = state.accounts["wallet-1"]!
    const uniPosition = account.collateralPositions.find(
      (position) => position.marketId === "uni-v3-bluechip-weth-usdc",
    )!
    const curvePosition = account.collateralPositions.find((position) => position.marketId === "curve-eth-usdt")!
    const uniMarket = state.markets["uni-v3-bluechip-weth-usdc"]!
    const curveMarket = state.markets["curve-eth-usdt"]!

    const expected =
      currentCollateralValueUsd6(uniPosition, uniMarket) + currentCollateralValueUsd6(curvePosition, curveMarket)

    expect(calculateCollateralValueUsd6(state, "wallet-1")).toBe(expected)
    expect(expected).toBe(parseFixed("20399.225", 6))
  })

  it("ignores disabled collateral positions when calculating wallet collateral value", () => {
    const state = makeExampleBorrowSystemState()
    state.accounts["wallet-1"]!.collateralPositions = state.accounts["wallet-1"]!.collateralPositions.map(
      (position, index) => ({
        ...position,
        collateralEnabled: index === 0,
      }),
    )

    const enabledPosition = state.accounts["wallet-1"]!.collateralPositions[0]!
    const enabledMarket = state.markets[enabledPosition.marketId]!

    expect(calculateCollateralValueUsd6(state, "wallet-1")).toBe(
      currentCollateralValueUsd6(enabledPosition, enabledMarket),
    )
  })
})
