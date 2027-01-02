import { describe, expect, it } from "vitest"
import { loopMarketsFromRows, type ServerLoopMarketRow } from "@/app/lib/loop-system/data"
import { loopMaxLeverage, loopOpeningLeverage, loopRulerMax } from "@/app/lib/loop-system/leverage-limits"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { actionCardFacts, withLoopLeverage } from "@/convex/lib/askAI/actionIntent"
import type { SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"
import { sandboxMarketRows, sandboxMarketRowsFor } from "../sandbox-market-rows"

// Ask AI quotes a Loop where the Loop page opens it (just under the Risky line) and stops its leverage at Max LTV.

const USDC = "0x00000000000000000000000000000000000000c1"
const USDT = "0x00000000000000000000000000000000000000c2"
const LIST = [{ scope: "pool", slug: "p1", symbol: "WETH/USDC", spokeId: "uni-v3-bluechip", venueLabel: "Uniswap v3 Blue-Chip LPs" }]

// A chain market at an 85% factor: Aave V4 liquidates at the same 85%, so Max LTV is 77.27%, shown as 77% (4.34x).
const CHAIN_ROW: ServerLoopMarketRow = {
  chainId: 11155111,
  integrationId: 4,
  marketId: "7",
  slug: "v4-usdc-usdt",
  name: "USDC / USDT",
  kind: "custom-range",
  active: true,
  poolId: `0x${"11".repeat(32)}`,
  hook: "0x00000000000000000000000000000000000000f4",
  pair: { tokens: [USDC, USDT], symbols: ["USDC", "USDT"], decimals: [6, 6] },
  feeType: "stable",
  tvlUsd: 1_000_000,
  swapFeeAprPct: 8,
  donations24hUsd: 0,
  borrow: [{ reserveId: "2", asset: USDC, symbol: "USDC", borrowApyPct: 5 }],
  borrowApyPct: 5,
  maxLtvPct: 85,
  band: { lower: -100, upper: 100 },
}

const snapshotWith = (markets: SandboxSnapshot["markets"]): SandboxSnapshot => ({
  asOf: 1,
  netValueUsd: 10_000,
  walletUsd: 10_000,
  suppliedUsd: 0,
  borrowedUsd: 0,
  availableToBorrowUsd: 0,
  prices: [{ symbol: "USDC", priceUsd: 1 }],
  wallet: [],
  lend: [],
  borrow: [],
  loops: [],
  markets,
})

function expectPageFigures(row: Record<string, unknown>, market: LoopMarket) {
  const opening = loopOpeningLeverage(market)
  expect(row).toMatchObject({
    targetLeverage: opening,
    openingLeverage: opening,
    netApyPct: Math.round(loopNetApy(market.swapFeeApr, market.debt.borrowApy, opening) * 10_000) / 100,
    maxLeverage: loopRulerMax(market),
  })
  expect(row.maxLeverage as number).toBeLessThanOrEqual(loopMaxLeverage(market.collateralFactor, market.liquidationThreshold))
}

describe("Ask AI's Loop figures", () => {
  it("on a chain network: an 85% market opens at 2.17x and stops at 4.34x, with the Net APY at 2.17x", () => {
    const market = loopMarketsFromRows([CHAIN_ROW]).find((entry) => entry.debt.symbol === "USDC")!
    const row = sandboxMarketRowsFor("Which loop pays the most?", LIST, [market], undefined, false).find((entry) => entry.kind === "loop")!
    expect(row.openingLeverage).toBe(2.17)
    expect(row.maxLeverage).toBe(4.34)
    expectPageFigures(row, market)

    const snapshot = snapshotWith([row])
    const card = withLoopLeverage({ type: "action", product: "loop", kind: "loop", marketId: row.slug, amount: "1000" }, snapshot)
    expect(card).toMatchObject({ leverage: "2.17" })
    // A multiple past Max LTV comes back as the market's highest.
    const capped = actionCardFacts({ type: "action", product: "loop", kind: "loop", marketId: row.slug, amount: "1000", leverage: "6" }, snapshot)
    expect(capped?.loop).toMatchObject({ leverage: 4.34, cappedAtMax: true })
  })

  it("on the Sandbox: every Loop row matches the Loop page's opening, Net APY and highest multiple", async () => {
    const rows = (await sandboxMarketRows("Which Loop market has the highest net APY?")).filter((row) => row.kind === "loop")
    const { resolveSnapshotQuery } = await import("@sandbox/app/lib/sandbox-data/snapshot-resolver")
    const { sandboxLoopMarkets } = await import("@/app/lib/sandbox-mode/loop-markets")
    const markets = sandboxLoopMarkets((await resolveSnapshotQuery("markets:listMultiplyMarketSnapshots")) as Parameters<typeof sandboxLoopMarkets>[0])
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expectPageFigures(row, markets.find((market) => market.id === row.slug)!)
  }, 60_000)
})
