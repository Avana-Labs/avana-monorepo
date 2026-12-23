import { formatBorrowPairLabel, type BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { localizeFigureLabel } from "@/app/lib/currency/format"

/**
 * Pair label shown on the borrow page (e.g. "WETH / USDC"): the list's, its page's and search's (`formatBorrowPairLabel`),
 * so the action and Activity never read "weETH / ETH" for the list's "weETH / WETH" (R2#18).
 */
export function formatBorrowMarketLabel(market: Pick<BorrowPoolRow, "name">) {
  return formatBorrowPairLabel(market)
}

/** Pair label from engine market visuals (e.g. "WETH / USDC"). */
export function formatBorrowLpSymbolLabel(
  market?: { display?: { visuals?: Array<{ symbol: string }>; name?: string } } | null,
  fallback = "LP",
) {
  const name = market?.display?.name
  const visuals = market?.display?.visuals
  if (!visuals || visuals.length === 0) {
    return name ? formatBorrowPairLabel({ name }) : fallback
  }
  // Tri-token pools only carry two visuals, so the visual-derived label would
  // truncate (e.g. "WBTC / ETH" for "USDC / WBTC / ETH") and produce duplicate-
  // looking rows. Prefer the catalog name when it encodes more tokens.
  if (name && name.split(" / ").length > visuals.length) {
    return formatBorrowPairLabel({ name })
  }
  return formatBorrowPairLabel({ name: visuals.map((visual) => visual.symbol).join(" / ") })
}

/** Secondary context such as "Uniswap · 0.30%" ("Uniswap · 0,30%" in Portuguese: the tier in the viewer's digits). */
export function formatBorrowMarketContext(market: Pick<BorrowPoolRow, "venue" | "feeTier">) {
  const venueLabel = market.venue.split(" · ")[0]?.trim() ?? market.venue
  return market.feeTier ? `${venueLabel} · ${localizeFigureLabel(market.feeTier)}` : venueLabel
}
