import { venuePoolHref } from "@/app/lib/detail-page/collateral-bands"
import type { LoopMarket } from "./types"

type Translate = (key: string) => string

/** Where a wallet without an LP in a Loop market gets one (already translated). */
export type LoopLpSourceLink = { label: string; href: string; external?: boolean }

/**
 * The next step for a wallet that holds no LP in a Loop market's pool: the pool's Uniswap page to add liquidity
 * where Uniswap lists the chain, else the app's Swap page for the pool's tokens (a local chain has no venue page).
 */
export function loopLpSourceLink(market: LoopMarket, t: Translate, returnHref: string): LoopLpSourceLink {
  const venue = venuePoolHref("uniswap-v4", market.chainId, market.poolId)
  if (venue) {
    return { label: t("Add liquidity on {venue}").replace("{venue}", "Uniswap"), href: venue, external: true }
  }
  const query = new URLSearchParams({ to: market.token0.symbol.toLowerCase(), return: returnHref })
  return { label: t("Swap for {symbol}").replace("{symbol}", market.pairLabel), href: `/swap?${query.toString()}` }
}
