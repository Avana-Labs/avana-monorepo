import { getTokenIconMeta } from "@/app/lib/token-icons"

export function assetIdSymbol(id: string): string {
  return id.slice(id.lastIndexOf(":") + 1).trim().toUpperCase()
}

export function titleIconUrl(symbolOrId: string, snapshotUrl?: string | null): string | null {
  const symbol = symbolOrId.includes(":") ? assetIdSymbol(symbolOrId) : symbolOrId.trim()
  const local = symbol ? getTokenIconMeta(symbol).iconUrl : undefined
  if (local) return local
  return snapshotUrl && /^https:\/\//i.test(snapshotUrl) ? snapshotUrl : null
}
