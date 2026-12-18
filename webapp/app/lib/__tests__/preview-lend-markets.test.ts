import { describe, expect, it } from "vitest"
import { emptyLendSystemState, mergeConvexLendSnapshots } from "@/app/lib/lend-system/market-hydration"
import { withLendPreviewSupplyApy } from "@/app/lib/lend-detail/detail-base"
import { buildLendPageData } from "@/app/lib/lend-system/read-model"
import {
  lendPreviewApy,
  lendPreviewSupplyApy,
  previewUtilizationPct,
  withLendMarketPreview,
  withLendMarketsPreview,
} from "../preview-series"

const snap = (slug: string, symbol: string, supplyApyPct: number, utilizationPct: number) => ({
  slug,
  symbol,
  name: symbol,
  scope: "lend",
  chainId: 11155111,
  assetPriceUsd: 1,
  suppliedUsd: 50_000,
  borrowedUsd: utilizationPct * 500,
  availableUsd: 50_000 - utilizationPct * 500,
  supplyApyPct,
  utilizationPct,
})
const stateOf = (...snaps: ReturnType<typeof snap>[]) =>
  mergeConvexLendSnapshots(emptyLendSystemState("wallet"), snaps as unknown as Parameters<typeof mergeConvexLendSnapshots>[1])
const rowsOf = (state: ReturnType<typeof stateOf>) =>
  buildLendPageData("wallet", state).assetGroups.flatMap((group) => group.rows) as Array<{
    symbol: string
    preview?: boolean
    supplyApyValue?: number
    utilizationValue?: number
    totalDepositsSortValue?: number
  }>

// Preview (M34): the Earn list on a new chain.
describe("Lend markets preview", () => {
  it("gives a market nobody borrows from its preview supply APY and utilization, and keeps its deposits", () => {
    const state = stateOf(snap("usdt", "USDT", 0, 0), snap("usdc", "USDC", 4.2, 61))
    const shown = withLendMarketsPreview(state)
    const usdt = shown.markets.usdt!
    expect(usdt.preview).toBe(true)
    expect(usdt.supplyApy).toBeCloseTo(lendPreviewSupplyApy("USDT", "usdt")!, 12)
    expect(usdt.supplyApy).toBeGreaterThan(0)
    expect(usdt.totalApy).toBeCloseTo(usdt.supplyApy + usdt.rewardsApy, 12)
    expect(usdt.utilization).toBeCloseTo(previewUtilizationPct("usdt") / 100, 12)
    expect(usdt.totalSuppliedUsd).toBe(50_000)
    // A market already earning is the same object, and the state passed in is not changed.
    expect(shown.markets.usdc).toBe(state.markets.usdc)
    expect(state.markets.usdt!.supplyApy).toBe(0)
    expect(state.markets.usdt!.preview).toBeUndefined()
  })

  it("gives the Deposit card the preview total APY on a chain, and nothing in the Sandbox or for an earning market", () => {
    const state = stateOf(snap("usdt", "USDT", 0, 0), snap("usdc", "USDC", 4.2, 61))
    const usdt = state.markets.usdt!
    expect(lendPreviewApy(usdt, false)).toBeCloseTo(lendPreviewSupplyApy("USDT", "usdt")! + usdt.rewardsApy, 12)
    expect(lendPreviewApy(usdt, true)).toBeUndefined()
    expect(lendPreviewApy(state.markets.usdc!, false)).toBeUndefined()
  })

  it("leaves a market without a configured rate as it is", () => {
    const market = stateOf(snap("zzz", "ZZZ", 0, 0)).markets.zzz!
    expect(withLendMarketPreview(market)).toBe(market)
  })

  it("marks the list row of a preview market, and no other", () => {
    const rows = rowsOf(withLendMarketsPreview(stateOf(snap("usdt", "USDT", 0, 0), snap("usdc", "USDC", 4.2, 61))))
    const usdt = rows.find((row) => row.symbol === "USDT")!
    expect(usdt.preview).toBe(true)
    expect(usdt.supplyApyValue).toBeGreaterThan(0)
    expect(usdt.utilizationValue).toBeGreaterThan(0)
    expect(usdt.totalDepositsSortValue).toBe(50_000)
    expect(rows.find((row) => row.symbol === "USDC")!.preview).toBeUndefined()
    // The Sandbox reads the state as it is: no row is a preview.
    expect(rowsOf(stateOf(snap("usdt", "USDT", 0, 0))).some((row) => row.preview)).toBe(false)
  })

  it("shows the market page's Supply APY at the preview figure, marked, and leaves a real one alone", () => {
    const stats = [
      { id: "available", label: "Available Liquidity", value: "$50.0K" },
      { id: "supplyApy", label: "Supply APY", value: "0.00%" },
    ]
    const shown = withLendPreviewSupplyApy(stats, { supplyApy: 0.0321, preview: true })
    expect(shown[1]).toMatchObject({ value: "3.21%", preview: true })
    expect(shown[0]).toBe(stats[0])
    expect(withLendPreviewSupplyApy(stats, { supplyApy: 0 })).toEqual(stats)
  })
})
