import type { UmbrellaAction } from "./fees"

/** A tab of the /umbrella action sidebar. */
export type UmbrellaTab = Exclude<UmbrellaAction, "stakeSupply" | "withdrawSupply">

export const UMBRELLA_TABS: readonly UmbrellaTab[] = ["stake", "cooldown", "unstake", "claim"]

/** The query parameter that opens /umbrella on a tab: `/umbrella?tab=cooldown`. */
export const UMBRELLA_TAB_PARAM = "tab"

/** The tab a link asks for, or undefined for a missing or unknown value (the page then opens on Stake). */
export function parseUmbrellaTab(value: string | string[] | null | undefined): UmbrellaTab | undefined {
  return typeof value === "string" && (UMBRELLA_TABS as readonly string[]).includes(value)
    ? (value as UmbrellaTab)
    : undefined
}

/** The query parameter that picks the reserve by its staked asset's symbol: `/umbrella?tab=unstake&asset=USDC`. */
export const UMBRELLA_ASSET_PARAM = "asset"

export function umbrellaTabPath(tab: UmbrellaTab, asset?: string): string {
  const base = `/umbrella?${UMBRELLA_TAB_PARAM}=${tab}`
  return asset ? `${base}&${UMBRELLA_ASSET_PARAM}=${encodeURIComponent(asset)}` : base
}

/** The asset a link asks for, upper-cased, with a stake token's `stk` prefix dropped; undefined when absent. */
export function parseUmbrellaAsset(value: string | string[] | null | undefined): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined
  return value.trim().replace(/^stk/i, "").toUpperCase()
}
