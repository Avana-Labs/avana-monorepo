export function normalizeBorrowAssetRouteId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function borrowAssetDetailPath(assetId: string): string {
  return `/borrow/assets/${encodeURIComponent(assetId)}`
}

export function normalizeBorrowMarketRouteId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function borrowMarketDetailPath(marketId: string): string {
  return `/borrow/collateral/${encodeURIComponent(marketId)}`
}
