import { describe, expect, it } from "vitest"
import { mapBorrowSupplyPreviewToActionUi, mapBorrowTransactionPreviewToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import {
  DUST_AMOUNT,
  mapLendDepositPreviewToActionUi,
  mapLendWithdrawPreviewToActionUi,
} from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { lpValueFeeToken } from "@/app/lib/fees/front-end-fee"

const snapshot = (collateralUsd6: bigint, debtUsd6 = 0n, healthFactorWad: bigint | null = null) => ({
  collateralValueUsd6: collateralUsd6,
  totalBorrowedUsd6: debtUsd6,
  availableBorrowCapacityUsd6: (collateralUsd6 * 9n) / 10n - debtUsd6,
  healthFactorWad,
  currentLtvWad: 0n,
})

const supplyOptions = {
  symbol: "LP",
  marketLabel: "crvUSD / USDC",
  poolLabel: "crvUSD / USDC",
  collateralSymbol: "crvUSD",
  borrowSymbol: "USDC",
  collateralFactorPct: 90,
  availableUsd: [0, 3_600] as const,
  borrowableAssetsLabel: "USDC",
  borrowableAssetSymbols: ["USDC"],
  walletBalanceUsd: 25_000,
}

describe("an LP's value and the fee's token", () => {
  it("names the pool's own token the Sandbox ledger takes a pledge's fee in, its stable side first", () => {
    expect(lpValueFeeToken([{ assetId: "usdc", amount: 10 }], 4, ["crvUSD", "USDC"])).toEqual({ symbol: "USDC", amount: 4, usd: 4 })
    // A WETH / USDT pledge read "6.34 USDC", a token the pool does not hold. USDC is never named.
    const wallet = [
      { assetId: "usdc", amount: 25_000, valueUsd: 25_000 },
      { assetId: "usdt", amount: 25_000, valueUsd: 25_000 },
      { assetId: "weth", amount: 10, valueUsd: 20_000 },
    ]
    expect(lpValueFeeToken(wallet, 6.34, ["WETH", "USDT"])).toEqual({ symbol: "USDT", amount: 6.34, usd: 6.34 })
    // No USDT: the pool's other token, at its own price.
    expect(lpValueFeeToken(wallet.filter((row) => row.assetId !== "usdt"), 6, ["WETH", "USDT"])).toEqual({
      symbol: "WETH",
      amount: 0.003,
      usd: 6,
    })
    // Neither pool token held: USDC, then GHO; none of them: no token is named (dollars only).
    expect(lpValueFeeToken([{ assetId: "usdc", amount: 50 }], 4, ["WETH", "USDT"])).toEqual({ symbol: "USDC", amount: 4, usd: 4 })
    expect(lpValueFeeToken([{ assetId: "gho", amount: 50 }], 4, ["WETH", "USDT"])).toEqual({ symbol: "GHO", amount: 4, usd: 4 })
    expect(lpValueFeeToken([{ assetId: "dai", amount: 50 }], 4, ["WETH", "USDT"])).toBeNull()
    expect(lpValueFeeToken(null, 4, ["WETH", "USDT"])).toBeNull()
  })

  it("a borrow that pledges first nets both fees in USDC when both are paid in it", () => {
    const ui = mapBorrowTransactionPreviewToActionUi(
      { intent: { id: "b" }, allowed: true, before: snapshot(0n), after: snapshot(4_000_000_000n, 2_000_000_000n, 1_900_000_000_000_000_000n), validationErrors: [], warnings: [] } as never,
      {
        symbol: "USDC",
        amountUsd: 2_000,
        priceUsd: 1,
        marketLabel: "crvUSD / USDC",
        ratePct: 5,
        balanceLabel: "Available to borrow",
        balanceUsd: 3_000,
        pledging: true,
        pledge: { pairLabel: "crvUSD / USDC", valueUsd: 4_000 },
        lpFeeHoldings: { rows: [{ assetId: "usdc", amount: 100 }], poolSymbols: ["crvUSD", "USDC"] },
      },
    )
    expect(ui.walletSends).toBe("crvUSD / USDC LP ($4,000.00)")
    expect(ui.walletReceives).toBe("1,994.00 USDC")
    expect(ui.platformFeeLabel).toBe("6.00 USDC")
  })
})

describe("a pledge reads the amount typed", () => {
  it("typing 4,000 shows $4,000.00 when the LP round trip credits $3,999.999999", () => {
    const ui = mapBorrowSupplyPreviewToActionUi(
      { intent: { id: "p" }, allowed: true, before: snapshot(0n), after: snapshot(3_999_999_999n), validationErrors: [], warnings: [] } as never,
      { ...supplyOptions, amountUsd: 4_000 },
    )
    expect(ui.amountUsd).toBe(4_000)
    expect(ui.amountLabel).toBe("$4,000.00")
  })
})

describe("the button and the health badge read one scale", () => {
  const borrowAt = (hf: number) =>
    mapBorrowTransactionPreviewToActionUi(
      {
        intent: { id: "b" },
        allowed: true,
        riskLabel: "safe",
        before: snapshot(4_000_000_000n),
        after: snapshot(4_000_000_000n, 2_000_000_000n, BigInt(Math.round(hf * 1e6)) * 1_000_000_000_000n),
        validationErrors: [],
        warnings: [],
      } as never,
      { symbol: "USDC", amountUsd: 2_000, priceUsd: 1, marketLabel: "m", ratePct: 5, balanceLabel: "Available to borrow", balanceUsd: 3_000 },
    )

  it("warns from Watch (under 1.50) down", () => {
    expect(borrowAt(1.6).risk).toBeNull()
    expect(borrowAt(1.5).risk).toBeNull()
    expect(borrowAt(1.45).risk?.level).toBe("warning")
    expect(borrowAt(1.1).risk?.level).toBe("danger")
  })
})

describe("blocked and dust amounts", () => {
  const lendSnapshot = (suppliedValueUsd: number) => ({ suppliedValueUsd, currentApy: 0.04, totalEarnedUsd: 0, rewardsEarnedUsd: 0 })

  it("a withdrawal over the deposit shows the typed 5,000 and no fee line, not $999.78 and $1.00", () => {
    const ui = mapLendWithdrawPreviewToActionUi(
      { intent: { id: "w" }, allowed: false, before: lendSnapshot(999.78), after: lendSnapshot(999.78), validationErrors: ["Insufficient USDC"], warnings: [] } as never,
      { symbol: "USDC", amount: 5_000, marketLabel: "USDC", balanceAmount: 999.78, assetPriceUsd: 1 },
    )
    expect(ui.allowed).toBe(false)
    expect(ui.amountUsd).toBe(5_000)
    expect(ui.platformFeeUsd).toBeUndefined()
    expect(ui.platformFeeLabel).toBe("")
  })

  it("a dust deposit is refused with a short reason", () => {
    const ui = mapLendDepositPreviewToActionUi(
      { intent: { id: "d" }, allowed: true, before: lendSnapshot(0), after: lendSnapshot(0.000001), validationErrors: [], warnings: [] } as never,
      { symbol: "USDC", amount: 0.000001, marketLabel: "USDC", balanceAmount: 1_000, rewardsApy: 0, assetPriceUsd: 1 },
    )
    expect(ui.allowed).toBe(false)
    expect(ui.blockedReason).toBe(DUST_AMOUNT)
  })
})
