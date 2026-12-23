/**
 * The Sandbox's recorded deficit of each Hub asset (USD): debt liquidations could not cover, which Umbrella's stake
 * stands behind. One source (N6): Umbrella's markets (`sandbox-engine/sandbox/umbrella.ts`) and every Risk Module's
 * "Reported deficit" row (`risk-module.ts`) read it, so a reserve never shows a deficit on one page and "None" on another.
 * Keyed by Hub (Earn) slug; Umbrella's WETH market covers the ETH Hub.
 */
export const SANDBOX_HUB_DEFICIT_USD: Readonly<Record<string, number>> = {
  gho: 146,
  usdc: 51_371,
  usdt: 32_420,
  eth: 52_973,
}

/** A Hub asset's recorded deficit (USD) by its symbol or slug; WETH reads ETH's. 0 when none is recorded. */
export function sandboxHubDeficitUsd(symbolOrSlug: unknown): number {
  const key = String(symbolOrSlug ?? "").trim().toLowerCase()
  return SANDBOX_HUB_DEFICIT_USD[key === "weth" ? "eth" : key] ?? 0
}

/** The deficit as Umbrella writes it ("$51.4K", "$146"); null when there is none. */
export function sandboxDeficitLabel(usd: number): string | null {
  if (!(usd > 0)) return null
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(1)}M`
  if (usd >= 1_000) return `$${(usd / 1_000).toFixed(1)}K`
  return usd < 1 ? "<$1" : `$${Math.round(usd)}`
}
