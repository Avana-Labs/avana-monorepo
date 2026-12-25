import type { BorrowSystemState } from "@sandbox/app/lib/credit-engine"

function normalizeBorrowAssetKey(value: string) {
  return value.trim().toLowerCase()
}

/** Map short route params (`usdc`) to scoped engine asset ids (`uni-v3-bluechip:usdc`). */
export function resolveBorrowAssetId(state: BorrowSystemState, rawAssetId: string, marketId?: string) {
  const trimmed = rawAssetId.trim()
  if (!trimmed) return trimmed

  const normalized = normalizeBorrowAssetKey(trimmed)

  const matchesNormalized = (assetId: string) => {
    const asset = state.assets[assetId]
    if (!asset) return false
    return (
      normalizeBorrowAssetKey(asset.id) === normalized ||
      normalizeBorrowAssetKey(asset.baseAssetId) === normalized ||
      normalizeBorrowAssetKey(asset.symbol) === normalized ||
      asset.id.toLowerCase().endsWith(`:${normalized}`)
    )
  }

  if (marketId) {
    const market = state.markets[marketId]
    if (market) {
      const asset = state.assets[trimmed]
      if (asset && asset.spokeId === market.spokeId && market.relations.supportedBorrowAssetIds.includes(trimmed)) {
        return trimmed
      }

      const scoped = `${market.spokeId}:${normalized}`
      if (state.assets[scoped] && market.relations.supportedBorrowAssetIds.includes(scoped)) {
        return scoped
      }

      const supported = market.relations.supportedBorrowAssetIds.find((assetId) => matchesNormalized(assetId))
      if (supported) return supported
    }

    return ""
  }

  if (state.assets[trimmed]) return trimmed

  const direct = Object.values(state.assets).find((asset) => normalizeBorrowAssetKey(asset.id) === normalized)
  if (direct) return direct.id

  const fallback = Object.values(state.assets).find((asset) => {
    return (
      normalizeBorrowAssetKey(asset.baseAssetId) === normalized ||
      normalizeBorrowAssetKey(asset.symbol) === normalized ||
      asset.id.toLowerCase().endsWith(`:${normalized}`)
    )
  })

  return fallback?.id ?? (state.assets[trimmed] ? trimmed : "")
}
