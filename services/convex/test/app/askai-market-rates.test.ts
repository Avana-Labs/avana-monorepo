// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI quotes every market figure in the unit and with the premium its page shows, on Sepolia and
// in Sandbox ("4.90% APR" for a Spoke the Borrow list shows at 5.02% APY with a green "+0.51–2.54%").

import { describe, expect, test } from "vitest"
import { MARKET_RATES_NOTE, compactMarketContext } from "../../convex/askAIAgent"
import { borrowApyParts, collateralPremiumApyPct, withPageRates } from "../../convex/lib/askAI/marketRates"
import { sandboxMarkets, sandboxPortfolio, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"
import { shownMaxLtvPct, withShownMaxLtv } from "../../convex/lib/askAI/maxLtv"

const apy = (aprPct: number) => Math.round(Math.expm1(aprPct / 100) * 10_000) / 100

describe("withPageRates (Sepolia's market rows)", () => {
  const spoke = "0xspoke"
  const rows = [
    { scope: "asset", slug: "s:usdc", symbol: "USDC", chainId: 11155111, spokeId: spoke, borrowAprPct: 4.9 },
    { scope: "pool", slug: "cbbtc-weth", symbol: "cbBTC/WETH", chainId: 11155111, spokeId: spoke, premiumBps: 1_000, supplyApyPct: 12.3, borrowAprPct: 5.39 },
    { scope: "pool", slug: "weth-usdc", symbol: "WETH/USDC", chainId: 11155111, spokeId: spoke, premiumBps: 5_000, supplyApyPct: 8 },
    { scope: "lend", slug: "usdc", symbol: "USDC", chainId: 11155111, supplyApyPct: 2.84, riskPremiumApyPct: 0.4987 },
  ]
  const rated = withPageRates(rows, rows) as Array<Record<string, unknown>>

  test("a Spoke row carries the base APY and the range of its collaterals' premiums, never its APY", () => {
    const usdc = rated.find((row) => row.slug === "s:usdc")!
    expect(usdc).not.toHaveProperty("borrowAprPct")
    expect(usdc.borrowApyPct).toBe(apy(4.9))
    expect(usdc.riskPremiumMinPct).toBe(collateralPremiumApyPct(4.9, 1_000))
    expect(usdc.riskPremiumMaxPct).toBe(collateralPremiumApyPct(4.9, 5_000))
    // The premium is what the collateral adds: APY at the base × (1 + risk) less the base APY, each to the cent.
    expect(collateralPremiumApyPct(4.9, 1_000)).toBe(Math.round((apy(4.9 * 1.1) - apy(4.9)) * 100) / 100)
  })

  test("one premium when every collateral pays the same, none with no premium", () => {
    const same = [rows[0]!, { ...rows[1]!, premiumBps: 1_000 }, { ...rows[2]!, premiumBps: 1_000 }]
    const one = withPageRates([rows[0]!], same)[0] as Record<string, unknown>
    expect(one.riskPremiumPct).toBe(collateralPremiumApyPct(4.9, 1_000))
    expect(one).not.toHaveProperty("riskPremiumMinPct")
    const none = withPageRates([rows[0]!], [rows[0]!])[0] as Record<string, unknown>
    expect(none).not.toHaveProperty("riskPremiumPct")
  })

  test("a collateral row names each asset it can borrow at its own premium, and its fee APY as a fee APY", () => {
    const pool = rated.find((row) => row.slug === "cbbtc-weth")!
    expect(pool.borrowRates).toEqual([{ symbol: "USDC", borrowApyPct: apy(4.9), riskPremiumPct: collateralPremiumApyPct(4.9, 1_000) }])
    expect(pool.lpFeeApyPct).toBeCloseTo(Math.expm1(0.123) * 100, 10)
    expect(pool).not.toHaveProperty("supplyApyPct")
    expect(pool).not.toHaveProperty("borrowAprPct")
  })

  test("an Earn row carries its premium share to the cent", () => {
    expect(rated.find((row) => row.slug === "usdc" && row.scope === "lend")).toMatchObject({ supplyApyPct: 2.84, riskPremiumPct: 0.5 })
  })

  test("borrowApyParts adds up: the base and the premium make the rate shown", () => {
    const parts = borrowApyParts(5.39, 0.49)
    expect(parts.apyPct).toBe(apy(5.39))
    expect(Math.round((parts.apyPct - parts.premiumApyPct) * 100) / 100).toBe(apy(4.9))
  })

  test("the model is told the APY, the premium and the fee APY, and how to say them", () => {
    const context = compactMarketContext({ markets: rated, providerData: [] }) as { markets: Array<Record<string, unknown>> }
    const usdc = context.markets.find((row) => row.slug === "s:usdc")!
    expect(usdc).toMatchObject({ borrowApyPct: apy(4.9), riskPremiumMaxPct: collateralPremiumApyPct(4.9, 5_000) })
    expect(usdc.borrowAprPct).toBeUndefined()
    expect(context.markets.find((row) => row.slug === "cbbtc-weth")).toMatchObject({ lpFeeApyPct: expect.closeTo(Math.expm1(0.123) * 100, 10), borrowRates: expect.any(Array) })
    expect(MARKET_RATES_NOTE).toMatch(/never an APY/)
    expect(MARKET_RATES_NOTE).toMatch(/deposit APY/)
    expect(MARKET_RATES_NOTE).toMatch(/riskPremiumMinPct/)
  })
})

const BASE: SandboxSnapshot = {
  asOf: 1,
  netValueUsd: 0,
  walletUsd: 0,
  suppliedUsd: 0,
  borrowedUsd: 0,
  availableToBorrowUsd: 0,
  wallet: [],
  lend: [],
  borrow: [],
  loops: [],
}

describe("sandboxMarkets: the Sandbox's own figures", () => {
  const markets: NonNullable<SandboxSnapshot["markets"]> = [
    { kind: "borrow", name: "USDC", slug: "a:usdc", spoke: "Uniswap v3 Blue-Chip", borrowApyPct: 5.02, riskPremiumMinPct: 0.51, riskPremiumMaxPct: 2.54 },
    { kind: "borrow", name: "USDC", slug: "a:usdc", spoke: "Uniswap v3 Blue-Chip", collateral: "cbBTC/WETH", borrowApyPct: 5.02, riskPremiumPct: 0.88, maxLtvPct: 73.5, liquidationThresholdPct: 78.5 },
    { kind: "earn", name: "USDC", slug: "usdc", supplyApyPct: 2.84, riskPremiumPct: 0.5 },
    { kind: "loop", name: "ETH / GHO", slug: "eth-gho--gho", netApyPct: 71.23, targetLeverage: 2.4, borrowApyPct: 5.02, riskPremiumPct: 1.3 },
  ]
  const shot = { ...BASE, markets }

  test("borrowing against a named LP leads with that collateral's rate, Max LTV and liquidation threshold", () => {
    const result = sandboxMarkets(shot, "What does borrowing USDC against my cbBTC/WETH LP cost?")!
    expect(result.markets[0]).toMatchObject({
      collateral: "cbBTC/WETH",
      venueLabel: "Uniswap v3 Blue-Chip · cbBTC/WETH",
      borrowApyPct: 5.02,
      riskPremiumPct: 0.88,
      // The Borrow page's Max LTV: min(73.5, 78.5 / 1.10) rounded down, never the raw factor; "Liquidation at" stays 78.5.
      maxLtvPct: 71,
      liquidationThresholdPct: 78.5,
    })
  })

  test("a Max LTV already shown as the page shows it comes back unchanged", () => {
    expect(shownMaxLtvPct(75, 85)).toBe(75)
    expect(shownMaxLtvPct(75)).toBe(68)
    expect(shownMaxLtvPct(90, 90)).toBe(81)
    expect(shownMaxLtvPct(shownMaxLtvPct(73.5, 78.5), 78.5)).toBe(71)
    expect(withShownMaxLtv({ maxLtvPct: 71, liquidationThresholdPct: 78.5 })).toEqual({ maxLtvPct: 71, liquidationThresholdPct: 78.5 })
    // No threshold: the row is left as it came.
    expect(withShownMaxLtv({ maxLtvPct: 77 })).toEqual({ maxLtvPct: 77 })
    expect(shownMaxLtvPct(0)).toBeUndefined()
  })

  test("a Spoke row keeps its premium range, an Earn row and a Loop row their premium", () => {
    const result = sandboxMarkets(shot, "USDC rates")!
    expect(result.markets.find((row) => row.kind === "borrow" && !("collateral" in row))).toMatchObject({ riskPremiumMinPct: 0.51, riskPremiumMaxPct: 2.54 })
    expect(result.markets.find((row) => row.kind === "earn")).toMatchObject({ supplyApyPct: 2.84, riskPremiumPct: 0.5 })
    const loops = sandboxMarkets(shot, "which loop pays most")!
    expect(loops.markets.find((row) => row.kind === "loop")).toMatchObject({ borrowApyPct: 5.02, riskPremiumPct: 1.3 })
    expect(String(loops.note)).toMatch(/never an APY/)
  })
})

describe("sandboxPortfolio: Borrow and Loop apart", () => {
  test("Borrow is the pledged LPs less their debt, Loop the loops' equity, and the parts add up to net value", () => {
    const shot: SandboxSnapshot = {
      ...BASE,
      netValueUsd: 31_899 - 1_000 + 25_000,
      borrow: [{ venue: "Uniswap v3", pair: "WETH/USDC", collateralUsd: 31_899, debtUsd: 1_000, availableUsd: 0, debts: [{ symbol: "GHO", usd: 1_000 }] }],
      loops: [{ pair: "ETH / USDT", collateralUsd: 281_891.64, debtUsd: 256_891.64, debtSymbol: "USDT" }],
    }
    const { totals } = sandboxPortfolio(shot)
    expect(totals).toMatchObject({ borrowCollateralUsd: 31_899, borrowDebtUsd: 1_000, borrowNetValueUsd: 30_899, loopNetValueUsd: 25_000, liquidNetValueUsd: 0 })
  })
})
