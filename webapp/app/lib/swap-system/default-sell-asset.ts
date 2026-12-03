/** Asset the homepage and /swap Sell fields start on. */
export const DEFAULT_SELL_ASSET_ID = "eth"

/** The stablecoin a Swap tab sells by default for the token it buys. */
const PREFERRED_SELL_ASSET_ID = "usdc"

type WalletBalance = { assetId: string; amount: number; sourceType: string }

/**
 * The Sell token of a swap that names only what it buys, such as a market page's Swap tab (Josue, 2 Dec 2026): never
 * the token bought. USDC while the wallet holds some (or before its balances are known); otherwise the wallet's
 * largest other balance by value; otherwise USDC, or ETH when the swap buys USDC.
 */
export function defaultSellAssetId(
  buyAssetId: string,
  balances: readonly WalletBalance[],
  options: {
    /** Whether the Swap form trades this asset. */
    swappable: (assetId: string) => boolean
    /** USD value of an amount of the asset; NaN when it has no price. */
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
