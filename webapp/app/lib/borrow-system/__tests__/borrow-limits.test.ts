import { getAddress } from "viem"
import { describe, expect, it } from "vitest"
import { mapBorrowTransactionPreviewToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { borrowLimits, borrowRiskZone, liquidationValueUsd, maxBorrowLtv } from "@/app/lib/borrow-system/borrow-limits"
import type { ChainBorrowRefs } from "@/app/lib/borrow-system/chain-refs"
import type { TransactionMetricsSnapshot, TransactionPreview } from "@/app/lib/borrow-system/contracts"
import { planCurrentBorrowAction } from "@/app/lib/borrow-system/current-actions"
import { emptyBorrowSystemState } from "@/app/lib/borrow-system/market-hydration"
import { DEFAULT_FEE_RULES } from "@/convex/lib/fees"

// $9,950.61 of collateral at a 90% collateral factor showed a Max of $8,955.55, which
// leaves a health factor of exactly 1.00. Max and "Maximum safe borrow" stop at 1.10, and Max is the limit:
// any amount past it is refused, with no checkbox to go further.
const COLLATERAL = 9_950.61
const LIQUIDATION_VALUE = 8_955.549 // 90%
const SAFE = LIQUIDATION_VALUE / 1.1 // 8,141.41
// The form knows the collateral: its Max stops at the Max LTV the tables show, 81% (81.82% rounded down).
const FORM_MAX = COLLATERAL * 0.81 // 8,059.99

describe("borrow limits", () => {
  it("stops Max at a health factor of 1.10, and the borrow there too", () => {
    const limits = borrowLimits({
      liquidationValueUsd: LIQUIDATION_VALUE,
      debtUsd: 0,
      borrowPowerUsd: LIQUIDATION_VALUE,
      liquidityUsd: null,
    })
    expect(limits.safeUsd).toBeCloseTo(SAFE, 2)
    expect(limits.maxUsd).toBeCloseTo(LIQUIDATION_VALUE, 2)
    expect(limits.limitedBy).toBe("health")
    expect(borrowRiskZone(8_000, limits)).toBe("safe")
    expect(borrowRiskZone(limits.safeUsd, limits)).toBe("safe")
    expect(borrowRiskZone(limits.safeUsd + 0.004, limits)).toBe("safe")
    expect(borrowRiskZone(8_500, limits)).toBe("blocked")
    expect(borrowRiskZone(8_955.55, limits)).toBe("blocked")
    expect(borrowRiskZone(9_000, limits)).toBe("blocked")
  })

  // A 90% market read "Max LTV 81%" while Available was $814.99 of $996.09, 81.82%: Max stops at the Max LTV shown.
  it("with the collateral's value, stops at the Max LTV the tables show", () => {
    const at = (debtUsd: number) =>
      borrowLimits({ liquidationValueUsd: 996.09 * 0.9, debtUsd, borrowPowerUsd: 996.09 * 0.9 - debtUsd, liquidityUsd: null, collateralUsd: 996.09 })
    expect(at(0).safeUsd).toBeCloseTo(996.09 * 0.81, 6)
    expect(at(0).limitedBy).toBe("health")
    expect(at(500).safeUsd).toBeCloseTo(996.09 * 0.81 - 500, 6)
    // A 75% market's 68.18% reads "68%", and Max stops there.
    expect(
      borrowLimits({ liquidationValueUsd: 7_500, debtUsd: 0, borrowPowerUsd: 7_500, liquidityUsd: null, collateralUsd: 10_000 }).safeUsd,
    ).toBeCloseTo(6_800, 6)
    // The Sandbox's markets, a collateral factor under the threshold over 1.10: 75% stays 75%.
    expect(
      borrowLimits({ liquidationValueUsd: 8_500, debtUsd: 0, borrowPowerUsd: 7_500, liquidityUsd: null, collateralUsd: 10_000 }),
    ).toEqual({ safeUsd: 7_500, maxUsd: 7_500, limitedBy: "borrowPower" })
  })

  it("Max LTV is the collateral factor, or the liquidation threshold over 1.10 where that is lower", () => {
    expect(maxBorrowLtv(85)).toBeCloseTo(77.27, 2)
    expect(maxBorrowLtv(0.85)).toBeCloseTo(0.7727, 4)
    expect(maxBorrowLtv(0.75, 0.9)).toBe(0.75)
    expect(maxBorrowLtv(0)).toBe(0)
  })

  it("counts the debt already drawn, and lets liquidity or the borrowing power set a lower Max", () => {
    const withDebt = borrowLimits({
      liquidationValueUsd: 11_000,
      debtUsd: 4_000,
      borrowPowerUsd: 7_000,
      liquidityUsd: null,
    })
    expect(withDebt.safeUsd).toBeCloseTo(6_000, 6)
    expect(
      borrowLimits({ liquidationValueUsd: 11_000, debtUsd: 4_000, borrowPowerUsd: 7_000, liquidityUsd: 2_500 }),
    ).toEqual({
      safeUsd: 2_500,
      maxUsd: 2_500,
      limitedBy: "liquidity",
    })
    // A liquidation threshold above the collateral factor (the Sandbox's markets): the borrowing power is the tighter limit.
    expect(borrowLimits({ liquidationValueUsd: 8_500, debtUsd: 0, borrowPowerUsd: 7_500, liquidityUsd: null })).toEqual(
      {
        safeUsd: 7_500,
        maxUsd: 7_500,
        limitedBy: "borrowPower",
      },
    )
    // Past a health factor of 1.10 already: nothing more is safe.
    expect(
      borrowLimits({ liquidationValueUsd: 10_500, debtUsd: 10_000, borrowPowerUsd: 500, liquidityUsd: null }).safeUsd,
    ).toBe(0)
  })

  it("reads the liquidation value from the Spoke, else from the health factor and debt, else the threshold", () => {
    const usd6 = (usd: number) => BigInt(Math.round(usd * 1e6))
    expect(
      liquidationValueUsd({ liquidationValueUsd6: usd6(8_955.55), totalBorrowedUsd6: 0n, healthFactorWad: null }),
    ).toBeCloseTo(8_955.55, 6)
    expect(
      liquidationValueUsd({ totalBorrowedUsd6: usd6(4_000), healthFactorWad: 2_750_000_000_000_000_000n }),
    ).toBeCloseTo(11_000, 6)
    expect(
      liquidationValueUsd({ collateralValueUsd6: usd6(10_000), totalBorrowedUsd6: 0n, healthFactorWad: null }, 85),
    ).toBeCloseTo(8_500, 6)
    expect(
      liquidationValueUsd({ borrowCapacityUsd6: usd6(7_500), totalBorrowedUsd6: 0n, healthFactorWad: null }),
    ).toBeCloseTo(7_500, 6)
    expect(liquidationValueUsd({})).toBeNull()
  })
})

const usd6 = (usd: number) => BigInt(Math.round(usd * 1e6))

function snapshot(debtUsd: number, collateralUsd = COLLATERAL): TransactionMetricsSnapshot {
  const liquidation = usd6(collateralUsd * 0.9)
  const debt = usd6(debtUsd)
  return {
    collateralValueUsd6: usd6(collateralUsd),
    borrowCapacityUsd6: liquidation,
    availableBorrowCapacityUsd6: liquidation > debt ? liquidation - debt : 0n,
    totalBorrowedUsd6: debt,
    currentLtvWad: (debt * 10n ** 18n) / usd6(collateralUsd),
    healthFactorWad: debt > 0n ? (liquidation * 10n ** 18n) / debt : null,
    liquidationValueUsd6: liquidation,
  }
}

function preview(amountUsd: number, allowed = true): TransactionPreview {
  return {
    intent: { id: "borrow" },
    allowed,
    warnings: [],
    validationErrors: allowed ? [] : ["Exceeds available borrowing power."],
    riskLabel: "safe",
    before: snapshot(0),
    after: allowed ? snapshot(amountUsd) : snapshot(0),
  } as unknown as TransactionPreview
}

const options = (amountUsd: number) => ({
  symbol: "USDC",
  priceUsd: 1,
  amountUsd,
  marketLabel: "WETH / USDC",
  ratePct: 5,
  balanceLabel: "Available to borrow",
  balanceUsd: 8_955.55,
  maxBorrowUsd: 8_955.55,
  liquidationThresholdPct: 90,
  availableLiquidityUsd: 1_000_000,
})

describe("the borrow form's Max is the limit", () => {
  it("refuses a borrow between 1.10 and 1.00, naming the safe maximum in one line, with no checkbox", () => {
    const ui = mapBorrowTransactionPreviewToActionUi(preview(8_500), options(8_500))
    expect(ui.allowed).toBe(false)
    expect(ui).not.toHaveProperty("riskAcknowledgement")
    expect(ui.blockedReason).toBe("Maximum safe borrow is $8,059.99, limited by a health factor of 1.10.")
  })

  it("allows Max itself", () => {
    const ui = mapBorrowTransactionPreviewToActionUi(preview(8_059.99), options(8_059.99))
    expect(ui.allowed).toBe(true)
    expect(ui.blockedReason).toBeNull()
  })

  it("blocks a borrow below a health factor of 1.00, naming the safe maximum", () => {
    const ui = mapBorrowTransactionPreviewToActionUi(preview(9_000, false), options(9_000))
    expect(ui.allowed).toBe(false)
    expect(ui.blockedReason).toBe("Maximum safe borrow is $8,059.99, limited by a health factor of 1.10.")
  })
})

describe("Risky starts below a health factor of 1.50", () => {
  const at = (healthFactor: number) => {
    const debt = (COLLATERAL * 0.9) / healthFactor
    return mapBorrowTransactionPreviewToActionUi(preview(debt), options(debt))
  }

  it("1.50 and up is no risk; under it the button reads Risky; under 1.20 it is danger", () => {
    expect(at(2.6).risk).toBeNull()
    expect(at(1.75).risk).toBeNull()
    expect(at(1.5).risk).toBeNull()
    expect(at(1.49).risk?.level).toBe("warning")
    expect(at(1.19).risk?.level).toBe("danger")
  })
})

// Home Borrow with a WBTC/WETH LP still in the wallet read "Maximum safe borrow is $0.00" and asked
// for the risk checkbox: the safe maximum was read before the pledge the same batch sends.
describe("a borrow that pledges a wallet LP in the same batch", () => {
  const pledging = (amountUsd: number) =>
    ({
      ...preview(amountUsd),
      before: snapshot(0, 0.000001),
      after: snapshot(amountUsd),
    }) as TransactionPreview

  it("counts the pledged LP in the safe maximum: a safe amount is allowed", () => {
    const ui = mapBorrowTransactionPreviewToActionUi(pledging(100), { ...options(100), pledging: true })
    expect(ui.maxAmount).toBeCloseTo(FORM_MAX, 2)
    expect(ui.allowed).toBe(true)
    expect(ui.blockedReason).toBeNull()
  })
})

describe("the chain preview's borrowing power", () => {
  const WALLET = getAddress("0x00000000000000000000000000000000000000c1")
  const SPOKE = getAddress("0x00000000000000000000000000000000000000aa")
  const PROXY = getAddress("0x00000000000000000000000000000000000000bb")
  const USDC = getAddress("0x00000000000000000000000000000000000000e1")
  const refs: ChainBorrowRefs = {
    wallet: WALLET,
    adapters: [{ chainId: 31337, integrationId: 1, aaveAdapter: SPOKE, lpVault: SPOKE, riskModule: SPOKE }],
    accounts: [
      { chainId: 31337, integrationId: 1, marketId: "7", spoke: SPOKE, proxy: PROXY, poolSlug: "weth-usdc-30" },
    ],
    markets: [{ chainId: 31337, integrationId: 1, marketId: "7", spoke: SPOKE, poolSlug: "weth-usdc-30" }],
    debtReserves: [
      {
        chainId: 31337,
        spoke: SPOKE,
        reserveId: "1",
        asset: USDC,
        assetSlug: "usdc",
        decimals: 6,
        priceUsd8: "100000000",
      },
    ],
  }

  it("uses the Spoke's own collateral factor for this account, not the market's configured one", async () => {
    const state = emptyBorrowSystemState(WALLET)
    // The market's current config says 50%; the account's positions hold a 90% dynamic config.
    state.markets["weth-usdc-30"] = {
      riskConfig: { collateralFactorWad: 5n * 10n ** 17n, liquidationThresholdWad: 5n * 10n ** 17n },
      snapshot: { lpTokenPriceUsd6: 1_000_000n },
    } as never
    const chain = {
      readContract: async ({ functionName }: { functionName: string }) => {
        if (functionName !== "getUserAccountData") throw new Error(`unexpected read ${functionName}`)
        return {
          totalCollateralValue: 9_950_610_000n * 10n ** 20n,
          totalDebtValueRay: 0n,
          healthFactor: (1n << 256n) - 1n,
          avgCollateralFactor: 9n * 10n ** 17n,
        }
      },
    }
    const plan = await planCurrentBorrowAction(
      { state: () => state, lps: () => [], chain: () => chain as never, rules: DEFAULT_FEE_RULES },
      {
        id: "i",
        actionType: "borrow",
        walletId: WALLET,
        marketId: "weth-usdc-30",
        assetId: "usdc",
        amountUsd6: 1_000_000_000n,
        requestedAt: 0,
        simulated: false,
      },
      refs,
    )
    expect(plan.before.borrowCapacityUsd6).toBe(8_955_549_000n)
    expect(plan.before.liquidationValueUsd6).toBe(8_955_549_000n)
    expect(plan.after.healthFactorWad).toBe((8_955_549_000n * 10n ** 18n) / 1_000_000_000n)
  })

  // Aave rounds new debt up 1-2 units, so the debt on chain is above the amount borrowed (mainnet fork).
  it("a Repay all pulls the debt the chain reports now, with room for its interest, not the amount borrowed", async () => {
    const state = emptyBorrowSystemState(WALLET)
    state.markets["weth-usdc-30"] = {
      riskConfig: { collateralFactorWad: 9n * 10n ** 17n, liquidationThresholdWad: 9n * 10n ** 17n },
      snapshot: { lpTokenPriceUsd6: 1_000_000n },
    } as never
    const borrowed = 1_000_000_000n
    const owedNow = borrowed + 2n
    const chain = {
      readContract: async ({ functionName }: { functionName: string }) => {
        if (functionName === "getUserTotalDebt") return owedNow
        if (functionName === "balanceOf") return 5_000_000_000n
        if (functionName !== "getUserAccountData") throw new Error(`unexpected read ${functionName}`)
        return {
          totalCollateralValue: 9_950_610_000n * 10n ** 20n,
          totalDebtValueRay: owedNow * 10n ** 47n,
          healthFactor: 8n * 10n ** 18n,
          avgCollateralFactor: 9n * 10n ** 17n,
        }
      },
    }
    const plan = await planCurrentBorrowAction(
      { state: () => state, lps: () => [], chain: () => chain as never, rules: DEFAULT_FEE_RULES },
      {
        id: "i",
        actionType: "repay",
        walletId: WALLET,
        marketId: "weth-usdc-30",
        assetId: "usdc",
        // The form's Max: the amount the user borrowed, read a moment ago.
        amountUsd6: borrowed,
        requestedAt: 0,
        simulated: false,
      },
      refs,
    )
    if (plan.call.kind !== "repay") throw new Error("expected a repay")
    expect(plan.call.amount).toBeGreaterThan(owedNow)
    expect(plan.call.amount).toBe(owedNow + owedNow / 200n + 1n)
  })

  it("a part Repay's health factor after is the chain's own, moved by the debt repaid", async () => {
    const state = emptyBorrowSystemState(WALLET)
    state.markets["weth-usdc-30"] = {
      riskConfig: { collateralFactorWad: 9n * 10n ** 17n, liquidationThresholdWad: 9n * 10n ** 17n },
      snapshot: { lpTokenPriceUsd6: 1_000_000n },
    } as never
    // $1,000 owed against $5,000 of collateral; the Spoke reads 4.4849, its average factor alone would say 4.5.
    const owed = 1_000_000_000n
    const chainHf = 4_484_900_000_000_000_000n
    const chain = {
      readContract: async ({ functionName }: { functionName: string }) => {
        if (functionName === "getUserTotalDebt") return owed
        if (functionName === "balanceOf") return 5_000_000_000n
        if (functionName !== "getUserAccountData") throw new Error(`unexpected read ${functionName}`)
        return {
          totalCollateralValue: 5_000_000_000n * 10n ** 20n,
          totalDebtValueRay: owed * 10n ** 47n,
          healthFactor: chainHf,
          avgCollateralFactor: 9n * 10n ** 17n,
        }
      },
    }
    const plan = await planCurrentBorrowAction(
      { state: () => state, lps: () => [], chain: () => chain as never, rules: DEFAULT_FEE_RULES },
      {
        id: "i",
        actionType: "repay",
        walletId: WALLET,
        marketId: "weth-usdc-30",
        assetId: "usdc",
        amountUsd6: 500_000_000n,
        requestedAt: 0,
        simulated: false,
      },
      refs,
    )
    expect(plan.before.healthFactorWad).toBe(chainHf)
    expect(plan.after.healthFactorWad).toBe(chainHf * 2n)
  })
})
