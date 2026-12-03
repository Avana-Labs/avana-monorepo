import { getTokenIconMeta } from "@/app/lib/token-icons"

/** The token symbol of an asset id, which a CDP Spoke scopes to itself ("uni-v3-stable:dai" → "DAI"). */
export function assetIdSymbol(id: string): string {
  return id.slice(id.lastIndexOf(":") + 1).trim().toUpperCase()
}

/**
 * The icon a detail page's title shows for a token: the app's own icon file for its symbol, read from the symbol part
 * of a Spoke-scoped id. A snapshot's URL is used only when the app has no icon and it is a remote https URL: a local
 * path in a snapshot can name a file the app no longer ships (the Sandbox snapshots name `/asset-icons/dai.svg`, and
 * the app ships dai.png), which the page drew as a broken image. Null when nothing resolves, so the title draws the
 * token's letter instead.
 */
export function titleIconUrl(symbolOrId: string, snapshotUrl?: string | null): string | null {
  const symbol = symbolOrId.includes(":") ? assetIdSymbol(symbolOrId) : symbolOrId.trim()
  const local = symbol ? getTokenIconMeta(symbol).iconUrl : undefined
  if (local) return local
  return snapshotUrl && /^https:\/\//i.test(snapshotUrl) ? snapshotUrl : null
}
