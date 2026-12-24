import type { UmbrellaMarketFigures } from "@/app/components/hot-markets/use-umbrella-markets"
import type { TopHolder } from "./top-holders"

/** A Spoke's part of one Hub asset, as `hubAssets:allocationBySlug` returns it (the fields read here). */
type HubSlice = { chainId: number; hub: string; assetId: string; kind?: string; added?: string }

/** The USD staked as cover on one Hub asset, over its active stake markets. */
export function umbrellaCoverUsd(
  markets: readonly UmbrellaMarketFigures[],
  key: Pick<HubSlice, "chainId" | "hub" | "assetId"> | undefined,
): number {
  if (!key) return 0
  return markets
    .filter(
      (market) =>
        market.active &&
        market.chainId === key.chainId &&
        market.hub?.toLowerCase() === key.hub.toLowerCase() &&
        String(market.assetId) === key.assetId,
    )
    .reduce((sum, market) => sum + (market.tvlUsd > 0 ? market.tvlUsd : 0), 0)
}

/**
 * Umbrella as a depositor of a Hub asset it covers. Its stake and its deficit offset are supplied to the Hub directly,
 * not through the Lend Spoke, so the page's Total Deposits counts them and the Spoke's own ledger lists no holder for
 * them: GHO's Top Depositors added up to 98.6% (24 Dec). Null where Umbrella covers nothing or the split is not read.
 */
export function umbrellaHolder(input: {
  slices: readonly HubSlice[] | undefined
  markets: readonly UmbrellaMarketFigures[]
  decimals: number
  priceUsd: number | null | undefined
}): TopHolder | null {
  const { slices, markets, decimals, priceUsd } = input
  if (!slices || !priceUsd || !(priceUsd > 0) || umbrellaCoverUsd(markets, slices[0]) <= 0) return null
  const amount = slices.reduce((sum, slice) => sum + (slice.kind === "other" ? Number(slice.added ?? 0) : 0), 0) / 10 ** decimals
  return amount > 0 ? { address: "umbrella", umbrella: true, amount, valueUsd: amount * priceUsd, lastActivityAt: null } : null
}
