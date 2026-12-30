import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { loopCandidate } from "@/app/components/hot-markets/hot-market-candidates"
import {
  REAL_UTILIZATION_PCT,
  fixtureFeeAprPct,
  fixtureLine,
  fixtureUtilizationPct,
  marketFixturesOn,
} from "@/app/lib/market-fixtures"
import { loopMarketForBand, loopMarketsFromRows, type ServerLoopMarketRow } from "@/app/lib/loop-system/data"
import { buildLoopPageData, loopNetApy } from "@/app/lib/loop-system/read-model"
import { installMarketAddresses } from "@/app/lib/market-address/book"

const SEPOLIA = 11155111
const token = (n: string) => `0x00000000000000000000000000000000000000${n}`

function row(symbols: readonly [string, string], maxLtvPct: number, chainId = SEPOLIA): ServerLoopMarketRow {
  return {
    chainId,
    integrationId: 3,
    marketId: "4",
    slug: `sepolia-${symbols.join("-").toLowerCase()}`,
    name: symbols.join(" / "),
    kind: "full-range",
    active: true,
    poolId: `0x${"11".repeat(32)}`,
    hook: token("f4"),
    pair: { tokens: [token("c1"), token("c2")], symbols, decimals: [6, 6] },
    feeType: "stable",
    tvlUsd: 0,
    // A test pool nobody trades in: no fees, and a borrow rate that is real.
    swapFeeAprPct: 0,
    donations24hUsd: 0,
    borrow: [{ reserveId: "2", asset: token("c1"), symbol: symbols[0], borrowApyPct: 5.36 }],
    borrowApyPct: 5.36,
    maxLtvPct,
    band: { lower: -887272, upper: 887272 },
  } as ServerLoopMarketRow
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "on"))
afterEach(() => vi.unstubAllEnvs())

describe("the test networks' stand-in figures", () => {
  it("act on test chains only, and one switch turns them off", () => {
    for (const chainId of [11155111, 84532, 31337]) expect(marketFixturesOn(chainId)).toBe(true)
    for (const chainId of [1, 8453, 10, 42161, 101, undefined]) {
      expect(marketFixturesOn(chainId)).toBe(false)
      expect(fixtureFeeAprPct(chainId, "USDC", "USDT")).toBeNull()
      expect(fixtureUtilizationPct(chainId, "USDC", 0)).toBeNull()
    }
    vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "off")
    expect(marketFixturesOn(SEPOLIA)).toBe(false)
    expect(fixtureFeeAprPct(SEPOLIA, "USDC", "USDT")).toBeNull()
  })

  it("give a pair one fee APY, whichever way round it is named", () => {
    expect(fixtureFeeAprPct(SEPOLIA, "USDC", "WETH")).toBe(fixtureFeeAprPct(SEPOLIA, "ETH", "USDC"))
    expect(fixtureFeeAprPct(SEPOLIA, "USDC", "PYUSD")).toBeGreaterThan(0)
    // Each version of a pair reads a figure of its own, v2 the lowest; the same pool always reads the same one.
    const [v2, v3, v4] = ["Uniswap v2", "Uniswap v3", "Uniswap v4"].map((venue) => fixtureFeeAprPct(SEPOLIA, "GHO", "USDC", venue)!)
    expect(v2).toBeLessThan(v3!)
    expect(v3).toBeLessThan(v4!)
    expect(fixtureFeeAprPct(SEPOLIA, "USDC", "GHO", "Uniswap v3")).toBe(v3)
  })

  it("give way to a real utilization once people borrow", () => {
    expect(fixtureUtilizationPct(SEPOLIA, "WETH", 0.03)).toBe(fixtureUtilizationPct(SEPOLIA, "ETH", 0))
    expect(fixtureUtilizationPct(SEPOLIA, "USDC", REAL_UTILIZATION_PCT)).toBeNull()
  })

  it("draw a line that ends at the market's own figure, the same on every render", () => {
    const line = fixtureLine("m", 17.4, 1_000_000)
    expect(line.values.at(-1)).toBeCloseTo(17.4, 9)
    expect(line.timestamps.at(-1)).toBe(1_000_000)
    expect(fixtureLine("m", 17.4, 1_000_000)).toEqual(line)
  })
})

describe("one Net APY for a Loop market", () => {
  const rows = [row(["USDC", "USDT"], 90), { ...row(["USDC", "WETH"], 85), poolId: `0x${"22".repeat(32)}` }]

  it("the list, the Featured card, Hot markets, Portfolio and the review agree at the same leverage", () => {
    // The list page reads the Borrow figures; Hot markets and the session build the same rows with others or none.
    const listed = loopMarketsFromRows(rows, () => ({
      assets: [{ symbol: "USDC", borrowApr: 5.22, availableUsd: 1e6, utilization: 66 }],
    }))
    const session = loopMarketsFromRows(rows, () => ({
      assets: [{ symbol: "USDC", borrowApr: 5.61, availableUsd: 1e6, utilization: 66 }],
    }))
    const hot = loopMarketsFromRows(rows)
    installMarketAddresses(listed.map((market) => ({ kind: "loop" as const, id: market.id, path: `/leverage/sepolia/test/${market.id}` })))
    const page = buildLoopPageData(listed)
    for (const market of listed) {
      const pct = market.netApyAtMax * 100
      const label = `${pct.toFixed(2)}%`
      expect(page.rows.find((entry) => entry.href.endsWith(market.id))?.apy).toBe(label)
      expect(page.featured.find((card) => card.marketId === market.id)?.netApyPct).toBe(pct)
      expect(loopCandidate(hot.find((entry) => entry.id === market.id)!, () => 1).apyPct).toBeCloseTo(pct, 9)
      const held = session.find((entry) => entry.id === market.id)!
      expect(held.netApyAtMax).toBeCloseTo(market.netApyAtMax, 12)
      // The review (lib/loop-system/chain.ts) quotes the NFT's band with `loopNetApy` at the chosen leverage.
      const band = loopMarketForBand(held, held.bands[0]!.marketId)!
      expect(loopNetApy(band.swapFeeApr, band.debt.borrowApy, market.targetLeverage!) * 100).toBeCloseTo(pct, 9)
      expect(pct).toBeGreaterThan(10)
      expect(pct).toBeLessThan(25)
    }
  })

  it("shows the chain's own loss when the stand-ins are off or the chain is a mainnet", () => {
    const [mainnet] = loopMarketsFromRows([row(["USDC", "USDT"], 90, 1)])
    expect(mainnet!.swapFeeApr).toBe(0)
    expect(mainnet!.netApyAtMax).toBeLessThan(0)
    vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "off")
    expect(loopMarketsFromRows([row(["USDC", "USDT"], 90)])[0]!.netApyAtMax).toBeLessThan(0)
  })
})
