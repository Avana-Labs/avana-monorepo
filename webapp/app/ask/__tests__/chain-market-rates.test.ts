import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { emptyBorrowSystemState, mergeConvexMarketSnapshots, type ConvexMarketSnapshot } from "@/app/lib/borrow-system/market-hydration"
import { selectBorrowableAssets } from "@/app/lib/borrow-system/selectors"
import { borrowApyFigures } from "@/app/lib/borrow-market-rows"
import { lendMarketFromSnapshot } from "@/app/lib/lend-system/market-hydration"
import { earnMarketApyFigures } from "@/app/lib/lend-system/earn-apy"
import { withPageRates } from "@/convex/lib/askAI/marketRates"
import { SANDBOX_SNAPSHOT_LIMITS, assertPageMarketsBounds, pageMarketsAnswer } from "@/convex/lib/askAI/sandboxSnapshot"
import { borrowPledgedUsd, chainMarketRows } from "../sandbox-market-rows"

/**
 * Ask AI quotes a chain's markets as its pages show them (a Sepolia answer said "4.90% APR" where
 * Borrow showed an APY with a green "+X%"). Two paths, both checked against the Borrow list's own selector:
 * - the tab sends its pages' rows (`chainMarketRows`), test-network figures included;
 * - the backend's own rows (`withPageRates`, services/convex) for a tab that sent none.
 */

/** A chain without test-network figures. */
const BASE_CHAIN = 8453
const HUB = "0x12a18a0000000000000000000000000000000000"
const SPOKE = "0x00000000000000000000000000000000000000aa"
const WALLET = "0x0000000000000000000000000000000000000001"

const spokeRow = (chainId: number, symbol: string, borrowAprPct: number): ConvexMarketSnapshot => ({
  slug: `${chainId}-stable-${symbol.toLowerCase()}`,
  scope: "asset",
  symbol,
  chainId,
  spokeId: SPOKE,
  hubId: HUB,
  hubAssetKey: `${chainId}:${HUB}:${symbol}`,
  hubLiquidityUsd: 1_000_000,
  suppliedUsd: 1_000_000,
  borrowedUsd: 40_000,
  availableUsd: 960_000,
  utilizationPct: 4,
  supplyApyPct: 0.1,
  borrowAprPct,
  reserveFactorPct: 10,
  tvlUsd: 0,
  volumeUsd: 0,
  feesUsd: 0,
})

const poolRow = (chainId: number, symbols: readonly [string, string], premiumBps: number): ConvexMarketSnapshot => ({
  slug: `${chainId}-${symbols.join("-").toLowerCase()}`,
  scope: "pool",
  name: symbols.join(" / "),
  chainId,
  spokeId: SPOKE,
  venueLabel: "Uniswap v3 Stable",
  visuals: symbols.map((symbol) => ({ symbol, shortLabel: symbol, bgClassName: "", textClassName: "" })),
  maxLtvPct: 90,
  premiumBps,
  suppliedUsd: 0,
  borrowedUsd: 0,
  availableUsd: 0,
  utilizationPct: 0,
  supplyApyPct: 0,
  borrowAprPct: 0,
  tvlUsd: 0,
  volumeUsd: 0,
  feesUsd: 0,
})

const lendRow = (chainId: number, symbol: string) => ({
  slug: `${chainId}-${symbol.toLowerCase()}`,
  scope: "lend",
  symbol,
  name: symbol,
  chainId,
  hubId: HUB,
  assetPriceUsd: 1,
  suppliedUsd: 1_000_000,
  borrowedUsd: 10_000,
  availableUsd: 990_000,
  utilizationPct: 1,
  supplyApyPct: 0.05,
  riskPremiumApyPct: 0.012,
  borrowAprPct: 4.9,
  reserveFactorPct: 10,
})

const listFor = (chainId: number) => [
  spokeRow(chainId, "USDT", 4.9),
  poolRow(chainId, ["USDC", "USDT"], 1_000),
  poolRow(chainId, ["DAI", "USDT"], 5_000),
  lendRow(chainId, "USDT"),
]

function borrowList(list: readonly unknown[]) {
  const state = mergeConvexMarketSnapshots(emptyBorrowSystemState(WALLET, 0), list as ConvexMarketSnapshot[])
  return { state, assets: selectBorrowableAssets(state, WALLET) }
}

describe("the market rows a Sepolia tab sends Ask AI", () => {
  const SEPOLIA = 11155111
  // The test-network figures the Sepolia pages show (lib/market-fixtures.ts), off in other tests.
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "on"))
  afterEach(() => vi.unstubAllEnvs())

  it("quote each Spoke at the Borrow list's APY and premium range, and each Hub at the Earn page's APY, never an APY", async () => {
    const list = listFor(SEPOLIA)
    const rows = await chainMarketRows("What does it cost to borrow USDT?", { list: async () => list, loops: async () => [] })
    const { assets } = borrowList(list)
    const usdt = assets.find((asset) => asset.symbol === "USDT")!
    const borrow = rows.find((row) => row.kind === "borrow")!
    expect(borrow).not.toHaveProperty("borrowAprPct")
    expect(borrow.borrowApyPct).toBe(borrowApyFigures(usdt.borrowApr, usdt.riskPremiumAprPct).apyPct)
    expect(usdt.riskPremiumRange).toBeDefined()
    expect([borrow.riskPremiumMinPct, borrow.riskPremiumMaxPct]).toEqual([usdt.riskPremiumRange!.minPct, usdt.riskPremiumRange!.maxPct])
    // The test-network rate the page shows (Aave's curve at Aave's usage), not the chain's 4.90% APR.
    expect(borrow.borrowApyPct).not.toBeCloseTo(Math.expm1(0.049) * 100, 2)

    const earn = rows.find((row) => row.kind === "earn")!
    const page = lendMarketFromSnapshot(lendRow(SEPOLIA, "USDT") as never, 0, 0)
    // The Earn headline: the base Deposit APY, the premium on top.
    expect(earn.supplyApyPct).toBe(earnMarketApyFigures(page).baseApyPct)
    expect(earn.utilizationPct).toBeCloseTo(page.utilization * 100, 10)
  })

  it("send every Earn market with the whole list's totals, and rank them by the base APY and premium together", async () => {
    const symbols = Array.from({ length: 16 }, (_, i) => `TK${i}`)
    const list = symbols.map((symbol, i) => ({ ...lendRow(BASE_CHAIN, symbol), suppliedUsd: 1_000_000 * (i + 1), supplyApyPct: 3 - i / 100, riskPremiumApyPct: i / 10 }))
    const read = { list: async () => list, loops: async () => [] }
    const rows = await chainMarketRows("total deposits in Earn?", read)
    expect(rows).toHaveLength(16)
    expect(rows[0]).toMatchObject({ listCount: 16, listSuppliedUsd: 136_000_000, listBorrowedUsd: 160_000 })
    const inAll = (await chainMarketRows("best deposit APY", read)).map((row) => row.supplyApyPct! + (row.riskPremiumPct ?? 0))
    expect(inAll).toEqual([...inAll].sort((a, b) => b - a))
    // Named tokens still carry the whole list's totals, never their own sum.
    expect((await chainMarketRows("TK1 deposit APY and total deposits in Earn", read)).every((row) => row.listSuppliedUsd === 136_000_000)).toBe(true)
  })

  it("name the LPs a Spoke takes when asked which LP to pledge, in any language", async () => {
    const read = { list: async () => listFor(BASE_CHAIN), loops: async () => [] }
    const rows = await chainMarketRows("what's the cheapest thing I can borrow here and what LP do I need?", read)
    expect(rows.find((row) => row.kind === "borrow")!.collaterals).toEqual(["USDC / USDT (Max LTV 81%)", "DAI / USDT (Max LTV 81%)"])
    expect((await chainMarketRows("Quel est le taux d'emprunt USDT ?", read)).some((row) => row.kind === "borrow")).toBe(true)
  })

  it("send the Borrow page's Collateral pledged on each Borrow row, its Leverage pools left out", async () => {
    const pledged = (slugEnd: string, tvlUsd: number, spokeId = SPOKE) => ({ ...poolRow(BASE_CHAIN, ["USDC", slugEnd], 1_000), spokeId, tvlUsd, suppliedUsd: tvlUsd })
    const list = [spokeRow(BASE_CHAIN, "USDT", 4.9), pledged("USDT", 30_000_000), pledged("DAI", 10_130_000), pledged("GHO", 5_000_000, "0x00000000000000000000000000000000000000bb")]
    const question = "What's the weather, and what is the total collateral pledged?"
    const rows = await chainMarketRows(question, { list: async () => list, loops: async () => [] })
    const borrow = rows.filter((row) => row.kind === "borrow")
    expect(borrow.length).toBeGreaterThan(0)
    expect(borrow.every((row) => row.listSuppliedUsd === 45_130_000)).toBe(true)
    expect(String(pageMarketsAnswer(rows, question).note)).toContain("$45,130,000 of collateral pledged")
    // A Leverage pool is listed on the Leverage page, and the Borrow header leaves it out (`borrowOnlyTotals`).
    expect(borrowPledgedUsd(list as never, new Set([`${BASE_CHAIN}-usdc-gho`]))).toBe(40_130_000)
    expect(borrowPledgedUsd([spokeRow(BASE_CHAIN, "USDT", 4.9)] as never)).toBeUndefined()
  })

  it("reads nothing for a question about no market", async () => {
    const list = vi.fn(async () => listFor(SEPOLIA))
    expect(await chainMarketRows("Hello there", { list, loops: async () => [] })).toEqual([])
    expect(list).not.toHaveBeenCalled()
  })
})

describe("the backend's own rows (withPageRates) read as the Borrow list does", () => {
  // A chain without test-network figures, so the backend's rows and the page's are the same figures.
  const BASE = 8453

  it("gives a Spoke its base borrow APY and the range of its collaterals' premiums", () => {
    const list = listFor(BASE)
    const { assets } = borrowList(list)
    const usdt = assets.find((asset) => asset.symbol === "USDT")!
    const shaped = withPageRates(list as never, list as never) as unknown as Array<Record<string, unknown>>
    const asset = shaped.find((row) => row.scope === "asset")!
    expect(asset).not.toHaveProperty("borrowAprPct")
    expect(asset.borrowApyPct).toBe(borrowApyFigures(usdt.borrowApr, usdt.riskPremiumAprPct).apyPct)
    expect([asset.riskPremiumMinPct, asset.riskPremiumMaxPct]).toEqual([usdt.riskPremiumRange!.minPct, usdt.riskPremiumRange!.maxPct])
  })

  it("gives a collateral market each debt's base APY and that collateral's exact premium, as its Borrow page does", () => {
    const list = listFor(BASE)
    const { state } = borrowList(list)
    const shaped = withPageRates(list as never, list as never) as unknown as Array<Record<string, unknown>>
    for (const pool of list.filter((row) => row.scope === "pool")) {
      const inMarket = selectBorrowableAssets(state, WALLET, pool.slug).find((asset) => asset.symbol === "USDT")!
      const page = borrowApyFigures(inMarket.borrowApr, inMarket.riskPremiumAprPct)
      const row = shaped.find((entry) => entry.slug === pool.slug)!
      const rate = (row.borrowRates as Array<{ symbol: string; borrowApyPct: number; riskPremiumPct?: number }>).find(
        (entry) => entry.symbol === "USDT",
      )!
      expect(rate.borrowApyPct + (rate.riskPremiumPct ?? 0)).toBeCloseTo(page.apyPct, 2)
      expect(rate.riskPremiumPct).toBeCloseTo(page.premiumApyPct, 2)
    }
  })
})

describe("Umbrella's rates on a chain", () => {
  const umbrella = async () => [
    { symbol: "GHO", apyPct: 5.13, active: true },
    { symbol: "USDC", apyPct: Number.NaN, active: true },
    { symbol: "WETH", apyPct: 3, active: false },
  ]
  const list = [spokeRow(BASE_CHAIN, "USDT", 5)]
  const read = { list: async () => list, loops: async () => [], umbrella }

  it("are the stake markets' own, sent and answered without an Earn row", async () => {
    const question = "What are Umbrella's rates?"
    const rows = await chainMarketRows(question, read)
    expect(rows).toEqual([{ kind: "umbrella", name: "GHO", slug: "umbrella-gho", supplyApyPct: 5.13 }])
    const answer = pageMarketsAnswer(rows, question)
    expect(answer.markets).toEqual([])
    expect(String(answer.note)).toContain("GHO 5.13%")
  })

  it("stand beside the markets when the question asks for both, and are read for no other question", async () => {
    const question = "Umbrella APY or the borrow APY for USDT?"
    const answer = pageMarketsAnswer(await chainMarketRows(question, read), question)
    expect(answer.markets.every((row) => row.kind !== "umbrella")).toBe(true)
    expect(answer.markets.length).toBeGreaterThan(0)
    expect(String(answer.note)).toContain("GHO 5.13%")
    expect((await chainMarketRows("What does it cost to borrow USDT?", read)).some((row) => row.kind === "umbrella")).toBe(false)
  })

  // "Best APY on GHO" ranked Earn alone and left out the Umbrella stake that pays more.
  it("are read for a question on where a token earns most, and ranked beside Earn", async () => {
    for (const question of ["Best APY on GHO", "Meilleur rendement pour le GHO ?"]) {
      const rows = await chainMarketRows(question, read)
      expect(rows.some((row) => row.kind === "umbrella" && row.name === "GHO"), question).toBe(true)
      expect(String(pageMarketsAnswer(rows, question).note), question).toMatch(/Umbrella is another place to earn on a token: .*GHO 5\.13%/)
    }
  })

  // "List every Earn market with its deposit APY" filled the 40 rows and 2 stakes went past them: the backend refused the rows, and the answer read none of the page's.
  it("take room within the row limit, so a full list and its stakes are still sent", async () => {
    const many = Array.from({ length: 45 }, (_, index) => lendRow(BASE_CHAIN, `T${index}`))
    const rows = await chainMarketRows("List every Earn market with its deposit APY", { list: async () => many, loops: async () => [], umbrella })
    expect(rows).toHaveLength(SANDBOX_SNAPSHOT_LIMITS.rows)
    expect(rows.at(-1)).toMatchObject({ kind: "umbrella", name: "GHO" })
    expect(() => assertPageMarketsBounds(rows)).not.toThrow()
  })
})
