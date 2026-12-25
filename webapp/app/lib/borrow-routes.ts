import { marketHref } from "@/app/lib/market-address/book"

export function normalizeBorrowAssetRouteId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function borrowAssetDetailPath(assetId: string): string {
  return marketHref("asset", assetId)
}

export function normalizeBorrowMarketRouteId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function borrowMarketDetailPath(marketId: string): string {
  return marketHref("pool", marketId)
}
