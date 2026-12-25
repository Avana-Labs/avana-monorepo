import { formatBorrowPairLabel, type BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { localizeFigureLabel } from "@/app/lib/currency/format"

/** Pair label shown on the borrow page (e.g. "WETH / USDC"): the list's, its page's and search's (`formatBorrowPairLabel`), so the action and Activity never read "weETH / ETH" for the list's "weETH / WETH". */
export function formatBorrowMarketLabel(market: Pick<BorrowPoolRow, "name">) {
  return formatBorrowPairLabel(market)
}

export function formatBorrowLpSymbolLabel(
  market?: { display?: { visuals?: Array<{ symbol: string }>; name?: string } } | null,
  fallback = "LP",
) {
  const name = market?.display?.name
  const visuals = market?.display?.visuals
  if (!visuals || visuals.length === 0) {
    return name ? formatBorrowPairLabel({ name }) : fallback
  }
  // Tri-token pools only carry two visuals, so the visual-derived label would truncate (e.g.
  if (name && name.split(" / ").length > visuals.length) {
    return formatBorrowPairLabel({ name })
  }
  return formatBorrowPairLabel({ name: visuals.map((visual) => visual.symbol).join(" / ") })
}

export function formatBorrowMarketContext(market: Pick<BorrowPoolRow, "venue" | "feeTier">) {
  const venueLabel = market.venue.split(" · ")[0]?.trim() ?? market.venue
  return market.feeTier ? `${venueLabel} · ${localizeFigureLabel(market.feeTier)}` : venueLabel
}
