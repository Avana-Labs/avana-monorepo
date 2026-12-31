"use client"

import { useMemo } from "react"
import { sumWalletPnl } from "@/app/dashboard/dashboard-wallet-tab"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { usePriceTrends } from "@/app/lib/prices/use-price-trends"
import { readablePoolName } from "@/app/lib/pool-names"
import { umbrellaStakeWalletRow } from "@/app/lib/sandbox-mode/umbrella-stake-rows"
import type { UserAssetBalance } from "@/app/lib/swap-system/contracts"
import {
  useConvexClaimBasis,
  useConvexProductWalletBalances,
  useConvexWalletOnboardingSummary,
} from "@/app/lib/swap-system/use-convex-wallet-balances"
import {
  buildDashboardWalletBalanceRows,
  selectDashboardWalletValueRows,
  type DashboardWalletBalanceRow,
} from "@/app/lib/swap-system/wallet-balances"
import { useUmbrellaStakes } from "@/app/lib/umbrella/use-umbrella-stakes"
import { useBandMarkets } from "../use-band-markets"
import {
  dayStartUnitBasis,
  livePriceByAssetId,
  lpDayStartUnitBasis,
  recordedUnitBasis,
  walletPoolFacts,
} from "./wallet-tab-model"

export function isStakeRow(row: DashboardWalletBalanceRow) {
  return row.sourceLabel === "Umbrella"
}

/**
 * The wallet's tokens and LPs as the Wallet tab lists them, each with its cost basis, and the wallet's P/L: the sum of
 * the lines its rows show. The Wallet tab and the Portfolio's Overview read the same figures from here.
 */
export function useWalletHoldings(walletId: string, balances?: UserAssetBalance[]) {
  const borrowSession = useBorrowSessionContextOptional()
  const live = balances === undefined ? walletId : null
  const liveBalances = useConvexProductWalletBalances(live)
  const effectiveBalances = balances ?? liveBalances ?? undefined
  const claimBasis = useConvexClaimBasis(live)
  const sandbox = isSandboxPage()
  const priceFor = useCanonicalPriceFor()
  const recordedBasis = useMemo(
    () => (sandbox ? recordedUnitBasis(effectiveBalances, livePriceByAssetId(priceFor)) : undefined),
    [effectiveBalances, sandbox, priceFor],
  )
  const rows = selectDashboardWalletValueRows(
    buildDashboardWalletBalanceRows({ walletId, balances: effectiveBalances, priceFor }),
  )
  // The P/L reads the day's real price move (DefiLlama's series) on both networks: a Sandbox wallet is funded at the
  // price of the moment it opens, and a chain wallet has no recorded basis, so either alone read "$0.00" or nothing.
  // A token with no series keeps its recorded basis. Until the series is in, no line is drawn rather than a "$0.00" one.
  const trends = usePriceTrends(true)
  const dayBasis = dayStartUnitBasis(rows, trends)
  const basisFor = (assetId: string) =>
    trends === undefined
      ? undefined
      : (dayBasis[assetId.toLowerCase()] ?? recordedBasis?.[assetId.toLowerCase()] ?? claimBasis?.[assetId.toLowerCase()])
  const stakes = useUmbrellaStakes()
  const stakeIds = new Set(
    stakes.rows.map((stake) => umbrellaStakeWalletRow({ ...stake, id: sandbox ? stake.id : `umbrella-stake:${stake.id}` }).assetId),
  )
  const tokens = rows.filter((row) => !row.isLpToken && !isStakeRow(row) && !stakeIds.has(row.assetId.toLowerCase()))
  const pools = rows.filter((row) => row.isLpToken)
  const bands = useBandMarkets(pools.length > 0)
  const onboarding = useConvexWalletOnboardingSummary(live)
  const poolEntries = pools.map((row) => {
    const facts = walletPoolFacts(row, { markets: borrowSession?.state.markets, bands })
    return {
      row,
      facts,
      unitBasis: trends === undefined ? undefined : lpDayStartUnitBasis(row, facts.marketName ?? readablePoolName(row.name), trends, facts.inRange),
    }
  })
  // The wallet's P/L is the sum of the lines its rows show: every token's and every unpledged LP's.
  const poolBasis = new Map(poolEntries.map((entry) => [entry.row.assetId.toLowerCase(), entry.unitBasis]))
  const pnlBasisFor = (assetId: string) => {
    const id = assetId.toLowerCase()
    return poolBasis.has(id) ? poolBasis.get(id) : basisFor(assetId)
  }
  const walletPnl = sumWalletPnl([...tokens, ...pools], pnlBasisFor)
  // A Sandbox wallet always has a basis; a chain one may have none until a series or a claim says otherwise.
  const expectsPnl =
    sandbox || trends === undefined || Object.keys(trends).length > 0 || (claimBasis != null && Object.keys(claimBasis).length > 0)
  return {
    effectiveBalances,
    tokens,
    pools,
    poolEntries,
    basisFor,
    walletPnl,
    trendsPending: trends === undefined,
    expectsPnl,
    onboarding,
  }
}
