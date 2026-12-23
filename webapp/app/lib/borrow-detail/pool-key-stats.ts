import { formatCompactUsd } from "@/app/lib/borrow-market-rows"
import { formatPct } from "./allocation"
import type { QuickStat } from "./types"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"

/**
 * The Key Statistics grid of a Borrow pool page, in this order. services/convex `getBorrowPoolDetail.keyStats` serves
 * the figures over the pool's band markets (lib/poolKeyStats.ts); the price is the pair rate the page already shows.
 * Only the Borrow pool page reads these: the shared `quickStats` stay as they are for Loop and the other products.
 */
export const POOL_KEY_STAT_IDS = ["price", "poolTvl", "feeApr24h", "totalPledged", "totalBorrowed", "capacityUsed"] as const
export type PoolKeyStatId = (typeof POOL_KEY_STAT_IDS)[number]

/** `getBorrowPoolDetail.keyStats`. */
export type PoolKeyStatsSource = {
  poolTvlUsd: number | null
  feeApr24hPct: number | null
  pledgedUsd: number
  borrowedUsd: number
  capacityUsedPct: number | null
  uncapped: boolean
}

const UNAVAILABLE = "—"

/**
 * The market's governance borrow cap (services/convex `borrowCap`, shown as "Borrow capacity" among the risk
 * parameters): a ceiling on total borrows, not what the pledged collateral can borrow, so it can sit far above Total
 * Pledged. Key Statistics names it a cap and says so, instead of "Borrow capacity" next to a smaller Total Pledged.
 */
export const BORROW_CAP_STAT = {
  label: "Borrow cap",
  tooltip:
    "The most this market lets borrowers draw in total. It is a ceiling, so it can exceed Total Pledged: what can be borrowed is also limited by the collateral pledged.",
} as const

export const POOL_KEY_STAT_TOOLTIPS: Readonly<Record<Exclude<PoolKeyStatId, "price">, string>> = {
  poolTvl: "Total value of the tokens in the Uniswap or Aerodrome pool, in USD.",
  feeApr24h:
    "Annualized swap fees a full-range position in this pool earned over the last 24 hours, from the pool's indexed swaps.",
  totalPledged: "USD value of the LP collateral pledged in this market, across its bands.",
  totalBorrowed: "USD value of the debt drawn against this market's collateral.",
  capacityUsed: "Total Pledged as a share of the market's pledge capacity (its supply cap).",
}

/**
 * The one capacity figure on Borrow pages: pledged collateral over the deposit capacity (services/convex
 * lib/poolKeyStats.ts). The tables' ring is the market's utilization and the bands show their debt and borrow
 * room, each under its own name.
 */
const CAPACITY_LABEL = "Pledge capacity used"

const usdOrUnavailable = (value: number | null | undefined) =>
  value != null && Number.isFinite(value) ? formatCompactUsd(value) : UNAVAILABLE

const pctOrUnavailable = (value: number | null | undefined) =>
  value != null && Number.isFinite(value) ? formatPct(value, 2) : UNAVAILABLE

/** The six Key Statistics; each figure without a source is "—", an uncapped market's capacity "No cap". */
export function buildPoolKeyStatistics(price: QuickStat | undefined, source: PoolKeyStatsSource | null | undefined): QuickStat[] {
  const capacity: QuickStat = source?.uncapped
    ? { id: "capacityUsed", label: CAPACITY_LABEL, value: "No cap", translateValue: true }
    : source?.capacityUsedPct != null && Number.isFinite(source.capacityUsedPct)
      ? {
          id: "capacityUsed",
          label: CAPACITY_LABEL,
          // A pledge far below a large cap is not "0.00%".
          value:
            source.capacityUsedPct > 0 && source.capacityUsedPct < 0.005
              ? "<0.01%"
              : formatPct(source.capacityUsedPct, 2),
          progressPct: Math.min(100, Math.max(0, source.capacityUsedPct)),
        }
      : { id: "capacityUsed", label: CAPACITY_LABEL, value: UNAVAILABLE }
  return [
    price ?? { id: "price", label: "Price", value: UNAVAILABLE },
    { id: "poolTvl", label: "Total Liquidity", value: usdOrUnavailable(source?.poolTvlUsd) },
    { id: "feeApr24h", label: "Fee APY (24h)", value: pctOrUnavailable(source?.feeApr24hPct == null ? source?.feeApr24hPct : aprToApyPct(source.feeApr24hPct)) },
    { id: "totalPledged", label: "Total Pledged", value: usdOrUnavailable(source?.pledgedUsd) },
    { id: "totalBorrowed", label: "Total Borrowed", value: usdOrUnavailable(source?.borrowedUsd) },
    { ...capacity, tooltip: POOL_KEY_STAT_TOOLTIPS.capacityUsed },
  ].map((stat) =>
    stat.id !== "price" && !stat.tooltip
      ? { ...stat, tooltip: POOL_KEY_STAT_TOOLTIPS[stat.id as Exclude<PoolKeyStatId, "price">] }
      : stat,
  )
}

/**
 * Key Statistics as the Borrow pool page shows them: without the price (Oracle Configuration shows it), Total Pledged
 * and Total Borrowed at the chart's latest values so the two never disagree, and the market's Borrow capacity last.
 */
export function poolPageKeyStatistics(
  stats: readonly QuickStat[],
  options: {
    pledgedUsd?: number | null
    borrowedUsd?: number | null
    borrowCapacity?: string | null
    /** The Fee APR (percent) the list shows, when it is not the pool's indexed one (lib/market-fixtures). */
    feeAprPct?: number | null
  } = {},
): QuickStat[] {
  const finite = (value: number | null | undefined): value is number => value != null && Number.isFinite(value)
  // The chart's last point only when it has one above zero: a series with no recorded debt yet ends at $0 while
  // Convex's own figure has the live debt (Total Borrowed $0 with 49.98 GHO owed, Sepolia 17 Dec).
  const charted = (value: number | null | undefined): value is number => finite(value) && value > 0
  const shown = stats
    .filter((stat) => stat.id !== "price" && stat.id !== "borrowCapacity")
    .map((stat) => {
      if (stat.id === "totalPledged" && charted(options.pledgedUsd)) return { ...stat, value: formatCompactUsd(options.pledgedUsd) }
      if (stat.id === "totalBorrowed" && charted(options.borrowedUsd)) return { ...stat, value: formatCompactUsd(options.borrowedUsd) }
      if (stat.id === "feeApr24h" && finite(options.feeAprPct)) return { ...stat, value: formatPct(options.feeAprPct, 2) }
      return stat
    })
  const capacity = options.borrowCapacity?.trim()
  return capacity && capacity !== UNAVAILABLE
    ? [...shown, { id: "borrowCapacity", label: BORROW_CAP_STAT.label, value: capacity, tooltip: BORROW_CAP_STAT.tooltip }]
    : shown
}
