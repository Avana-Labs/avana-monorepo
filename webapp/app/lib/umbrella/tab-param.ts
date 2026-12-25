import type { UmbrellaAction } from "./fees"

export type UmbrellaTab = Exclude<UmbrellaAction, "stakeSupply" | "withdrawSupply">

export const UMBRELLA_TABS: readonly UmbrellaTab[] = ["stake", "cooldown", "unstake", "claim"]

export const UMBRELLA_TAB_PARAM = "tab"

export function parseUmbrellaTab(value: string | string[] | null | undefined): UmbrellaTab | undefined {
  return typeof value === "string" && (UMBRELLA_TABS as readonly string[]).includes(value)
    ? (value as UmbrellaTab)
    : undefined
}

export const UMBRELLA_ASSET_PARAM = "asset"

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

export function parseUmbrellaAsset(value: string | string[] | null | undefined): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined
  return value.trim().replace(/^stk/i, "").toUpperCase()
}

export function umbrellaProposalTarget(proposal: { kind: string; assetId?: string }): { tab: UmbrellaTab; asset?: string } {
  const tab = parseUmbrellaTab(proposal.kind) ?? "stake"
  const asset = proposal.assetId?.split(/[:/_-]/).pop() || undefined
  return { tab, asset }
}

export function umbrellaProposalHref(proposal: { kind: string; assetId?: string; amount?: string }): string {
  const { tab, asset } = umbrellaProposalTarget(proposal)
  return umbrellaTabPath(tab, asset, proposal.amount)
}
