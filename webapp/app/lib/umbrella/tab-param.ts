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

/** The query parameter that prefills the action's amount: `/umbrella?tab=stake&asset=GHO&amount=100`. */
export const UMBRELLA_AMOUNT_PARAM = "amount"

export function umbrellaTabPath(tab: UmbrellaTab, asset?: string, amount?: string): string {
  let path = `/umbrella?${UMBRELLA_TAB_PARAM}=${tab}`
  if (asset) path += `&${UMBRELLA_ASSET_PARAM}=${encodeURIComponent(asset)}`
  if (amount) path += `&${UMBRELLA_AMOUNT_PARAM}=${encodeURIComponent(amount)}`
  return path
}

/** A linked amount when it is a plain positive decimal, else undefined. */
export function parseUmbrellaAmount(value: string | string[] | null | undefined): string | undefined {
  return typeof value === "string" && /^\d*\.?\d+$/.test(value) && Number(value) > 0 ? value : undefined
}

/** The asset a link asks for, upper-cased, with a stake token's `stk` prefix dropped; undefined when absent. */
export function parseUmbrellaAsset(value: string | string[] | null | undefined): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined
  return value.trim().replace(/^stk/i, "").toUpperCase()
}

/** An Ask AI Umbrella proposal's tab (its kind when that is a tab: stake, cooldown, unstake, claim) and reserve symbol. */
export function umbrellaProposalTarget(proposal: { kind: string; assetId?: string }): { tab: UmbrellaTab; asset?: string } {
  const tab = parseUmbrellaTab(proposal.kind) ?? "stake"
  // An asset id may carry a prefix ("sandbox:gho", "umbrella-GHO"): the reserve is picked by its last part.
  const asset = proposal.assetId?.split(/[:/_-]/).pop() || undefined
  return { tab, asset }
}

/** An Ask AI Umbrella proposal's link: the page, opened on the proposal's tab, reserve and amount. */
export function umbrellaProposalHref(proposal: { kind: string; assetId?: string; amount?: string }): string {
  const { tab, asset } = umbrellaProposalTarget(proposal)
  return umbrellaTabPath(tab, asset, proposal.amount)
}
