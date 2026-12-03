import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { LOOP_CATEGORIES } from "@/app/lib/loop-system/categories"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import type { MarketPlacement } from "./borrow-groups"

/** The loops on one Spoke, riskiest first, with the lowest health factor among them. */
export type LoopSpokeGroup = MarketPlacement & {
  loops: DashboardLoopRow[]
  lowestHealthFactor: number | null
  equityUsd: number
}

export function loopEquityUsd(row: Pick<DashboardLoopRow, "position">) {
  return Math.max(0, row.position.collateralValueUsd - row.position.debtValueUsd)
}

/** "Stable Loop", "Blue-chip Loop"; plain "Loop" for a market in no category. */
export function loopKindLabel(market: Pick<LoopMarket, "category">) {
  const title = LOOP_CATEGORIES.find((entry) => entry.id === market.category)?.title
  return title ? title.replace(/s$/, "") : "Loop"
}

/** Groups the wallet's loops by the Spoke of their market's pool (a loop's market shares the Borrow pool's slug). */
export function groupLoopsBySpoke(
  rows: readonly DashboardLoopRow[],
  placementOf: (poolSlug: string) => MarketPlacement | undefined,
): LoopSpokeGroup[] {
  const groups = new Map<string, LoopSpokeGroup>()
  for (const row of rows) {
    const placement = placementOf(row.market.poolSlug) ?? {
      spokeId: `hub:${row.market.hubId ?? row.market.chainId}`,
      venue: row.market.hubLabel ?? "",
      hub: row.market.hubLabel ?? "",
    }
    let group = groups.get(placement.spokeId)
    if (!group) {
      group = { ...placement, loops: [], lowestHealthFactor: null, equityUsd: 0 }
      groups.set(placement.spokeId, group)
    }
    group.loops.push(row)
  }
  const hf = (row: DashboardLoopRow) => row.position.healthFactor ?? Number.POSITIVE_INFINITY
  for (const group of groups.values()) {
    group.loops.sort((left, right) => hf(left) - hf(right))
    const known = group.loops.map((row) => row.position.healthFactor).filter((value): value is number => value != null)
    group.lowestHealthFactor = known.length ? Math.min(...known) : null
    group.equityUsd = group.loops.reduce((sum, row) => sum + loopEquityUsd(row), 0)
  }
  return [...groups.values()].sort(
    (left, right) =>
      (left.lowestHealthFactor ?? Number.POSITIVE_INFINITY) - (right.lowestHealthFactor ?? Number.POSITIVE_INFINITY) ||
      right.equityUsd - left.equityUsd,
  )
}

/** Equity-weighted net APY of a set of loops, percent. */
export function loopsNetApyPct(rows: readonly Pick<DashboardLoopRow, "position" | "netApyPct">[]) {
  let weight = 0
  let weighted = 0
  for (const row of rows) {
    const equity = loopEquityUsd(row)
    if (!(equity > 0) || !Number.isFinite(row.netApyPct)) continue
    weight += equity
    weighted += equity * row.netApyPct
  }
  return weight > 0 ? weighted / weight : null
}
