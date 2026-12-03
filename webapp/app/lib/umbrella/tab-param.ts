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

export function umbrellaTabPath(tab: UmbrellaTab): string {
  return `/umbrella?${UMBRELLA_TAB_PARAM}=${tab}`
}
