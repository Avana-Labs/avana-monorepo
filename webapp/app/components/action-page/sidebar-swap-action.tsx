"use client"

import { SWAP_ASSETS } from "@/app/lib/swap-system"
import { SwapPageClient } from "@/app/swap/swap-page-client"
import { FreshOnEachVisit } from "@/app/components/action-page/fresh-on-each-visit"

/** The Swap asset a token symbol names, when the Swap form trades it (an LP token never). */
export function swapAssetIdForSymbol(symbol: string | null | undefined): string | undefined {
  if (!symbol) return undefined
  const wanted = symbol.toLowerCase()
  return SWAP_ASSETS.find((asset) => asset.isSwapEnabled && !asset.isLpToken && asset.symbol.toLowerCase() === wanted)
    ?.id
}

/**
 * Sell and Buy for a detail page's Swap tab, from the page's tokens: a pair sells its first token for the second, one
 * token is what the swap buys. A token the Swap form does not trade is left to the form's default.
 */
export function swapPrefill(symbols: readonly (string | null | undefined)[]): { from?: string; to?: string } {
  const ids = symbols.map(swapAssetIdForSymbol)
  if (symbols.length >= 2) {
    const [from, to] = ids
    if (from && to && from !== to) return { from, to }
    return to ? { to } : from ? { to: from } : {}
  }
  return ids[0] ? { to: ids[0] } : {}
}

/**
 * The Swap tab of a detail page's action panel (the action stays alone, so a swap is a tab, never a link under
 * the card): the Swap page's form, prefilled with the page's tokens.
 */
export function SidebarSwapAction({
  symbols,
  returnHref,
}: {
  symbols: readonly (string | null | undefined)[]
  returnHref: string
}) {
  const { from, to } = swapPrefill(symbols)
  return (
    <FreshOnEachVisit>
      <SwapPageClient embedded initialFrom={from} initialTo={to} returnHref={returnHref} />
    </FreshOnEachVisit>
  )
}
