import {
  formatFixed,
  type BorrowSystemState,
} from "@sandbox/app/lib/credit-engine"

function fixedToNumber(value: bigint, decimals: number) {
  return Number.parseFloat(formatFixed(value, decimals))
}

/**
 * Adapter-backed claim preview sourced from engine reward positions.
 */
export function selectRewardClaimableTotals(state: BorrowSystemState, walletId: string): Record<string, number> {
  const account = state.accounts[walletId]
  if (!account) return {}
  const rewardPositions = account.rewardPositions ?? []
  const claimableTotals: Record<string, number> = {}
  for (const position of rewardPositions) {
    claimableTotals[position.id] = fixedToNumber(position.claimableUsd6, 6)
  }
  return claimableTotals
}
