import { describe, expect, it } from "vitest"
import {
  mapBorrowRemovePreviewToActionUi,
  mapBorrowSupplyPreviewToActionUi,
  mapBorrowTransactionPreviewToActionUi,
} from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import {
  DUST_AMOUNT,
  mapLendDepositPreviewToActionUi,
  mapLendWithdrawPreviewToActionUi,
} from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { walletFlowUi } from "@/app/lib/action-system/wallet-flow"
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

describe("F3: an LP's value and the fee's token", () => {
  it("states the LP's dollar value beside its pair", () => {
    expect(walletFlowUi({ lpSent: "crvUSD / USDC", lpSentUsd: 4_000, feesUsd: 4 }).walletSends).toBe(
      "crvUSD / USDC LP ($4,000.00)",
    )
    expect(walletFlowUi({ lpReceived: "WETH / USDC", lpReceivedUsd: 996.01 }).walletReceives).toBe(
      "WETH / USDC LP ($996.01)",
    )
    // No value known: the pair alone, as before.
    expect(walletFlowUi({ lpSent: "A / B" }).walletSends).toBe("A / B LP")
  })

  it("names the pool's own token the Sandbox ledger takes a pledge's fee in, its stable side first", () => {
    expect(lpValueFeeToken([{ assetId: "usdc", amount: 10 }], 4, ["crvUSD", "USDC"])).toEqual({ symbol: "USDC", amount: 4, usd: 4 })
    // Owner, 24 Dec: a WETH / USDT pledge read "6.34 USDC", a token the pool does not hold. USDC is never named.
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

  it("a WETH / USDT pledge and Remove name USDT, never USDC", () => {
    const holdings = { rows: [{ assetId: "usdc", amount: 25_000 }, { assetId: "usdt", amount: 25_000 }], poolSymbols: ["WETH", "USDT"] }
    const pledge = mapBorrowSupplyPreviewToActionUi(
      { intent: { id: "p" }, allowed: true, before: snapshot(0n), after: snapshot(4_000_000_000n), validationErrors: [], warnings: [] } as never,
      { ...supplyOptions, marketLabel: "WETH / USDT", poolLabel: "WETH / USDT", collateralSymbol: "WETH", amountUsd: 4_000, lpFeeHoldings: holdings },
    )
    expect(pledge.platformFeeLabel).toBe("4.00 USDT")
    const remove = mapBorrowRemovePreviewToActionUi(
      { intent: { id: "r" }, allowed: true, before: snapshot(4_000_000_000n), after: snapshot(0n), validationErrors: [], warnings: [] } as never,
      { percent: 100, safePercent: 100, removeUsd: 4_000, marketLabel: "WETH / USDT", poolLabel: "WETH / USDT", lpFeeHoldings: holdings },
    )
    expect(remove.platformFeeLabel).toBe("4.00 USDT")
  })

  it("a pledge review names the fee's token and the LP's value", () => {
    const ui = mapBorrowSupplyPreviewToActionUi(
      { intent: { id: "p" }, allowed: true, before: snapshot(0n), after: snapshot(4_000_000_000n), validationErrors: [], warnings: [] } as never,
      { ...supplyOptions, amountUsd: 4_000, lpFeeHoldings: { rows: [{ assetId: "usdc", amount: 25_000 }], poolSymbols: ["crvUSD", "USDC"] } },
    )
    // The LP alone: the fee's 4 USDC is on its own row, never said twice.
    expect(ui.walletSends).toBe("crvUSD / USDC LP ($4,000.00)")
    expect(ui.platformFeeLabel).toBe("4.00 USDC")
  })

  it("a Remove of the whole position states the LP's value it returns", () => {
    const ui = mapBorrowRemovePreviewToActionUi(
      { intent: { id: "r" }, allowed: true, before: snapshot(4_000_000_000n), after: snapshot(0n), validationErrors: [], warnings: [] } as never,
      { percent: 100, safePercent: 100, removeUsd: 4_000, marketLabel: "crvUSD / USDC", poolLabel: "crvUSD / USDC", lpFeeHoldings: { rows: [{ assetId: "usdc", amount: 10 }], poolSymbols: ["crvUSD", "USDC"] } },
    )
    expect(ui.walletReceives).toBe("crvUSD / USDC LP ($4,000.00)")
    expect(ui.platformFeeLabel).toBe("4.00 USDC")
  })

  // QA #15, #50: a Sandbox Remove of 25% read "You receive WBTC + WETH" with no amounts; the wallet got the LP back.
  it("a part Remove names what comes back: the LP and its value in Sandbox, the tokens and amounts on chain", () => {
    const base = { intent: { id: "r" }, allowed: true, before: snapshot(4_000_000_000n), after: snapshot(3_000_000_000n), validationErrors: [], warnings: [] }
    const options = { percent: 25, safePercent: 100, removeUsd: 1_000, marketLabel: "WBTC / WETH", poolLabel: "WBTC / WETH", lpFeeHoldings: { rows: [{ assetId: "usdc", amount: 10 }], poolSymbols: ["WBTC", "WETH"] } }
    const sandbox = mapBorrowRemovePreviewToActionUi(base as never, options)
    expect(sandbox.walletReceives).toBe("WBTC / WETH LP ($1,000.00)")
    const chain = mapBorrowRemovePreviewToActionUi(
      { ...base, receives: [{ symbol: "WBTC", amount: 0.005, usd: 0 }, { symbol: "WETH", amount: 0.2, usd: 0 }] } as never,
      options,
    )
    expect(chain.walletReceives).toBe("0.005 WBTC + 0.20 WETH")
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

describe("F11: a pledge reads the amount typed", () => {
  it("typing 4,000 shows $4,000.00 when the LP round trip credits $3,999.999999", () => {
    const ui = mapBorrowSupplyPreviewToActionUi(
      { intent: { id: "p" }, allowed: true, before: snapshot(0n), after: snapshot(3_999_999_999n), validationErrors: [], warnings: [] } as never,
      { ...supplyOptions, amountUsd: 4_000 },
    )
    expect(ui.amountUsd).toBe(4_000)
    expect(ui.amountLabel).toBe("$4,000.00")
  })

  it("rounds a credited figure that is not the typed one, never cuts it", () => {
    const ui = mapBorrowSupplyPreviewToActionUi(
      { intent: { id: "p" }, allowed: true, before: snapshot(0n), after: snapshot(43_749_446_000n), validationErrors: [], warnings: [] } as never,
      { ...supplyOptions, amountUsd: 1_000 },
    )
    expect(ui.amountUsd).toBe(43_749.45)
  })
})

describe("F12: the button and the health badge read one scale", () => {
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

  it("no risk warning at a Moderate 1.90", () => {
    expect(borrowAt(1.9).risk ?? null).toBeNull()
  })

  it("warns from Watch (under 1.75) down", () => {
    expect(borrowAt(1.6).risk?.level).toBe("warning")
    expect(borrowAt(1.1).risk?.level).toBe("danger")
  })
})

describe("F13: blocked and dust amounts", () => {
  const lendSnapshot = (suppliedValueUsd: number) => ({ suppliedValueUsd, currentApy: 0.04, totalEarnedUsd: 0, rewardsEarnedUsd: 0 })

  it("a withdrawal over the deposit shows the typed 5,000 and no fee line (P12), not $999.78 and $1.00", () => {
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

  it("a dust pledge is refused with the same reason", () => {
    const ui = mapBorrowSupplyPreviewToActionUi(
      { intent: { id: "p" }, allowed: true, before: snapshot(0n), after: snapshot(1n), validationErrors: [], warnings: [] } as never,
      { ...supplyOptions, amountUsd: 0.000001 },
    )
    expect(ui.allowed).toBe(false)
    expect(ui.blockedReason).toBe(DUST_AMOUNT)
  })
})
