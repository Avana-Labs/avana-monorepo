import { weakestAccountHealthFactor } from "@/app/lib/borrow-system/dashboard-selectors"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"

/**
 * Where a borrow market sits: its Spoke, the venue shown for it and the Hub it borrows from. `dex` is the DEX the
 * market's LPs come from, which picks the header's logo when the venue shown is the Spoke's own name.
 */
export type MarketPlacement = {
  spokeId: string
  venue: string
  hub: string
  dex?: string
}

/** One borrow account (each market is its own account): its collateral, its debts and its own health factor. */
export type BorrowAccountBlock = {
  accountId: string
  supply: SupplyRowContext | null
  debts: DebtRowContext[]
  healthFactor: number | null
  collateralUsd: number
  borrowedUsd: number
  availableUsd: number
  /**
   * Without debt, the lowest borrow APR the account's market quotes (percent): what its card shows, greyed, as the
   * rate a borrow would pay. Undefined while the market's assets are not read.
   */
  quoteBorrowAprPct?: number
}

/** The accounts on one Spoke, with the Spoke's totals and the health factor of its weakest account. */
export type BorrowSpokeGroup = MarketPlacement & {
  accounts: BorrowAccountBlock[]
  lowestHealthFactor: number | null
  collateralUsd: number
  borrowedUsd: number
  availableUsd: number
}

const UNKNOWN_SPOKE = "unknown"

/**
 * Groups the Portfolio's collateral and debt rows by Spoke, one block per account. Rows are keyed by `pool.id`, the
 * account's market. A debt whose account has no collateral row still gets a block, so no debt goes unshown.
 */
export function groupBorrowAccountsBySpoke(
  supplies: readonly SupplyRowContext[],
  debts: readonly DebtRowContext[],
  placementOf: (marketId: string) => MarketPlacement | undefined,
): BorrowSpokeGroup[] {
  const accounts = new Map<string, BorrowAccountBlock>()
  const blockFor = (accountId: string) => {
    let block = accounts.get(accountId)
    if (!block) {
      block = {
        accountId,
        supply: null,
        debts: [],
        healthFactor: null,
        collateralUsd: 0,
        borrowedUsd: 0,
        availableUsd: 0,
      }
      accounts.set(accountId, block)
    }
    return block
  }

  for (const supply of supplies) {
    const block = blockFor(supply.pool.id)
    block.supply = supply
    block.healthFactor = supply.healthFactor
    block.collateralUsd = supply.pool.collateralUsd
    block.availableUsd = supply.remainingBorrowPowerUsd
  }
  for (const debt of debts) {
    if (!(debt.borrowedUsd > 0)) continue
    const block = blockFor(debt.pool.id)
    block.debts.push(debt)
    if (!block.supply) {
      block.healthFactor = debt.healthFactor
      block.collateralUsd = debt.pool.collateralUsd
    }
  }
  for (const block of accounts.values()) {
    block.borrowedUsd = block.debts.reduce((sum, debt) => sum + debt.borrowedUsd, 0)
    block.debts.sort((left, right) => right.borrowedUsd - left.borrowedUsd)
  }

  const groups = new Map<string, BorrowSpokeGroup>()
  for (const block of accounts.values()) {
    const poolVenue = block.supply?.pool.venue ?? block.debts[0]?.pool.venue ?? ""
    const placement = placementOf(block.accountId) ?? { spokeId: UNKNOWN_SPOKE, venue: poolVenue, hub: "", dex: poolVenue }
    let group = groups.get(placement.spokeId)
    if (!group) {
      group = {
        ...placement,
        accounts: [],
        lowestHealthFactor: null,
        collateralUsd: 0,
        borrowedUsd: 0,
        availableUsd: 0,
      }
      groups.set(placement.spokeId, group)
    }
    group.accounts.push(block)
  }

  for (const group of groups.values()) {
    group.accounts.sort((left, right) => right.collateralUsd - left.collateralUsd)
    group.collateralUsd = group.accounts.reduce((sum, block) => sum + block.collateralUsd, 0)
    group.borrowedUsd = group.accounts.reduce((sum, block) => sum + block.borrowedUsd, 0)
    group.availableUsd = group.accounts.reduce((sum, block) => sum + block.availableUsd, 0)
    group.lowestHealthFactor = weakestAccountHealthFactor(group.accounts)
  }

  // The riskiest Spoke first; Spokes without debt after, largest first.
  return [...groups.values()].sort((left, right) => {
    const l = left.lowestHealthFactor
    const r = right.lowestHealthFactor
    if (l != null && r != null && l !== r) return l - r
    if (l != null && r == null) return -1
    if (l == null && r != null) return 1
    return right.collateralUsd - left.collateralUsd
  })
}

/** The lowest health factor across every account, and the account it belongs to. */
export function weakestAccount(groups: readonly BorrowSpokeGroup[]) {
  let weakest: { group: BorrowSpokeGroup; block: BorrowAccountBlock } | null = null
  for (const group of groups) {
    for (const block of group.accounts) {
      if (!(block.borrowedUsd > 0) || block.healthFactor == null || Number.isNaN(block.healthFactor)) continue
      if (!weakest || block.healthFactor < (weakest.block.healthFactor as number)) weakest = { group, block }
    }
  }
  return weakest
}
