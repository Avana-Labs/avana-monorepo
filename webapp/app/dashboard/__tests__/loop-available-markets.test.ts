import { describe, expect, it } from "vitest"
import { buildLoopAvailableMarketRows } from "@/app/dashboard/_rewards-components/account-sections-shared"
import { sandboxLoopMarkets } from "@/app/lib/sandbox-mode/loop-markets"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"

describe("Loop dashboard available markets", () => {
  const markets = sandboxLoopMarkets()

  it("maps a Sandbox available bucket to its concrete loop market", () => {
    const [row] = buildLoopAvailableMarketRows({
      sandboxBalances: [{ marketId: "wsteth-eth", assetId: "wsteth", amount: 2, valueUsd: 5_964.36 }],
      markets,
      priceFor: () => 2_982.18,
    })

    expect(row?.market.poolSlug).toBe("wsteth-eth")
    expect(row?.market.token0.symbol).toBe("wstETH")
    expect(row?.market.debt.symbol).toBe("ETH")
    expect(row?.amount).toBeCloseTo(2, 6)
    expect(row?.valueUsd).toBeCloseTo(5_964.36, 6)
  })

  it("does not treat a USD-denominated legacy bucket as token units", () => {
    const [row] = buildLoopAvailableMarketRows({
      sandboxBalances: [{ marketId: "wsteth-eth", assetId: "wsteth", amount: 41_666.67, valueUsd: 41_666.67 }],
      markets,
      priceFor: () => 2_982.18,
    })

    expect(row?.amount).toBeCloseTo(41_666.67 / 2_982.18, 6)
    expect(row?.valueUsd).toBeCloseTo(41_666.67, 6)
    expect(row?.amount).toBeLessThan(20)
  })

  it("does not duplicate an available bucket across every market sharing a token", () => {
    const usdcMarkets = markets.filter((market) => market.token0.symbol === "USDC")
    const rows = buildLoopAvailableMarketRows({
      sandboxBalances: [{ marketId: usdcMarkets[0]!.poolSlug, assetId: "usdc", amount: 1_000, valueUsd: 1_000 }],
      markets,
    })

    expect(rows).toHaveLength(1)
    expect(rows[0]?.valueUsd).toBe(1_000)
  })

  it("lists a pledged position without debt in the market a loop of it would borrow from", () => {
    const pool = (id: string, debt: string) =>
      ({ id, poolSlug: "usdc-usdt", pairLabel: "USDC / USDT", debt: { symbol: debt } }) as unknown as LoopMarket
    const chainMarkets = [pool("usdc-usdt-usdc", "USDC"), pool("usdc-usdt-gho", "GHO")]
    const position = (id: string, debtValueUsd: number) =>
      ({ id, marketSlug: "usdc-usdt", collateralValueUsd: 2_500, debtValueUsd }) as unknown as LoopPosition

    const rows = buildLoopAvailableMarketRows({
      positions: [position("free", 0), position("looped", 1_000)],
      markets: chainMarkets,
    })

    expect(rows).toEqual([{ market: chainMarkets[1], amount: null, valueUsd: 2_500, positionId: "free" }])
  })

  it("leaves out a bucket for a pool the wallet already loops (SQ22)", () => {
    const market = markets.find((candidate) => candidate.token0.symbol === "USDC")!
    const looped = {
      id: "loop-1",
      marketSlug: market.poolSlug,
      collateralValueUsd: 40_201.5,
      debtValueUsd: 13_400.5,
    } as unknown as LoopPosition

    const rows = buildLoopAvailableMarketRows({
      sandboxBalances: [{ marketId: market.poolSlug, assetId: "usdc", amount: 180.33, valueUsd: 180.33 }],
      positions: [looped],
      markets,
    })

    expect(rows).toEqual([])
  })
})
