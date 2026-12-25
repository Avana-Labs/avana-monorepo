export const DEFAULT_SELL_ASSET_ID = "eth"

const PREFERRED_SELL_ASSET_ID = "usdc"

type WalletBalance = { assetId: string; amount: number; sourceType: string }

/** The Sell token of a swap that names only what it buys, such as a market page's Swap tab: never the token bought. */
export function defaultSellAssetId(
  buyAssetId: string,
  balances: readonly WalletBalance[],
  options: {
    swappable: (assetId: string) => boolean
    valueUsd: (assetId: string, amount: number) => number
  },
): string {
  const fallback = buyAssetId === PREFERRED_SELL_ASSET_ID ? DEFAULT_SELL_ASSET_ID : PREFERRED_SELL_ASSET_ID
  const held = balances.filter(
    (balance) =>
      balance.sourceType === "wallet" &&
      balance.amount > 0 &&
      balance.assetId !== buyAssetId &&
      options.swappable(balance.assetId),
  )
  if (held.length === 0) return fallback
  if (held.some((balance) => balance.assetId === PREFERRED_SELL_ASSET_ID)) return PREFERRED_SELL_ASSET_ID
  let best: { assetId: string; value: number } | null = null
  for (const balance of held) {
    const raw = options.valueUsd(balance.assetId, balance.amount)
    const value = Number.isFinite(raw) ? raw : 0
    if (!best || value > best.value) best = { assetId: balance.assetId, value }
  }
  return best?.assetId ?? fallback
}
