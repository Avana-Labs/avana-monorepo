import { currentDebtValueUsd6, formatFixed, parseFixed, type BorrowAction, type BorrowSystemState, type UserDebtPosition } from "@/app/lib/borrow-system/model"
import { calculateClaimPreview, type ClaimPreview, type HomeBorrowToken, type HomeClaimPosition } from "@/app/lib/home-view-model"
import { selectBorrowCollateralPools, selectBorrowableAssets } from "./selectors"

function fixedToNumber(value: bigint, decimals: number) {
  return Number.parseFloat(formatFixed(value, decimals))
}

function tokenFromAssetId(state: BorrowSystemState, assetId: string): HomeBorrowToken | null {
  const asset = state.assets[assetId]
  if (!asset) return null
  return {
    id: asset.id,
    name: asset.display.name,
    symbol: asset.symbol,
    subtitle: asset.contextLabel,
    borrowApr: fixedToNumber(asset.borrowConfig.baseBorrowAprWad, 18) * 100,
    visual: {
      symbol: asset.display.visual.symbol,
      shortLabel: asset.display.visual.shortLabel,
      bgClassName: asset.display.visual.bgClassName,
      textClassName: asset.display.visual.textClassName,
    },
  }
}

function debtPositionsForMarket(state: BorrowSystemState, walletId: string, marketId: string): UserDebtPosition[] {
  return state.accounts[walletId]?.debtPositions.filter((position) => position.marketId === marketId) ?? []
}

function totalMarketDebtUsd(state: BorrowSystemState, walletId: string, marketId: string) {
  return debtPositionsForMarket(state, walletId, marketId).reduce(
    (sum, position) => sum + fixedToNumber(currentDebtValueUsd6(position), 6),
    0,
  )
}

export function selectHomeBorrowTokensForMarket(
  state: BorrowSystemState,
  walletId: string,
  marketId: string,
): HomeBorrowToken[] {
  return selectBorrowableAssets(state, walletId, marketId).map((asset) => ({
    id: asset.id,
    name: asset.name,
    symbol: asset.symbol,
    subtitle: asset.subtitle,
    borrowApr: asset.borrowApr,
    visual: {
      symbol: asset.visual.symbol,
      shortLabel: asset.visual.shortLabel,
      bgClassName: asset.visual.bgClass,
      textClassName: asset.visual.textClass,
    },
  }))
}

export function selectHomeRepayTokensForMarket(
  state: BorrowSystemState,
  walletId: string,
  marketId: string,
): HomeBorrowToken[] {
  const account = state.accounts[walletId]
  if (!account) return []

  return account.debtPositions
    .filter((position) => position.marketId === marketId)
    .map((position) => tokenFromAssetId(state, position.assetId))
    .filter((token): token is HomeBorrowToken => Boolean(token))
}

export function selectHomeDebtMap(state: BorrowSystemState, walletId: string) {
  const debtMap: Record<string, number> = {}
  for (const pool of selectBorrowCollateralPools(state, walletId)) {
    debtMap[pool.id] = totalMarketDebtUsd(state, walletId, pool.id)
  }
  return debtMap
}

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

export function buildClaimBorrowAction(walletId: string, preview: ClaimPreview): BorrowAction | null {
  if (!preview.hasSelection || preview.effectiveClaimUsd <= 0) {
    return null
  }

  return {
    type: "claim",
    walletId,
    rewardPositionIds: preview.selectedPositionIds,
    amountUsd6: parseFixed(preview.effectiveClaimUsd.toFixed(6), 6),
  }
}

export function buildHomeClaimPreview(
  state: BorrowSystemState,
  walletId: string,
  positions: Array<Pick<HomeClaimPosition, "id"> & Partial<Pick<HomeClaimPosition, "breakdown">>>,
  selections: Record<string, boolean>,
  partialAmountUsd: number | null,
): ClaimPreview {
  const engineTotals = selectRewardClaimableTotals(state, walletId)
  const claimableTotals: Record<string, number> = {}
  for (const position of positions) {
    claimableTotals[position.id] = engineTotals[position.id] ?? 0
  }
  return calculateClaimPreview(
    positions.map((position) => ({
      id: position.id,
      poolId: "",
      name: "",
      subtitle: "",
      totalUsd: claimableTotals[position.id] ?? 0,
      breakdown: position.breakdown ?? [],
    })),
    claimableTotals,
    selections,
    partialAmountUsd,
  )
}

