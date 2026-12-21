"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { calculateCreditMetrics, type BorrowAction, type BorrowSystemState } from "@/app/lib/borrow-system/model"
import {
  emptyBorrowSystemState,
  mergeConvexMarketSnapshots,
  type ConvexMarketSnapshot,
} from "@/app/lib/borrow-system/market-hydration"
import type { ChainBorrowPositions } from "@/app/lib/borrow-system/chain-positions"
import type {
  BaseReadAdapter,
  ActionResult,
  SyntheticTransactionReceipt,
  TransactionAdapter,
  TransactionHistoryItem,
  TransactionIntent,
} from "@/app/lib/borrow-system/contracts"
import { ProductionTransactionAdapter } from "@/app/lib/borrow-system/production-transaction-adapter"
import { executeBorrowOnChain, pledgePositionKey } from "@/app/lib/borrow-system/chain-execution"
import { previewBorrowOnChain } from "@/app/lib/borrow-system/chain-preview"
import { connectedBorrowWallet, viemBorrowChain } from "@/app/lib/borrow-system/chain-execution-viem"
import { chainBorrowRefs, pledgeableLps, rememberConfirmedPledge, requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { ProductionBorrowReadAdapter } from "@/app/lib/borrow-system/production-read-adapter"
import {
  selectBorrowableAssets,
  selectAllAvailableCollateralPools,
  selectBorrowCollateralPools,
  selectBorrowMarketSummaries,
  selectInitialBorrowDebts,
  selectWalletBorrowSnapshot,
} from "@/app/lib/borrow-system/selectors"

/**
 * Borrow state of one wallet: the markets services/convex reports and the wallet's account, whose
 * collateral and debt positions come from the chain (the Spoke and the LP vault, see
 * `use-chain-borrow-positions`). Actions go through the production transaction adapter.
 */
/**
 * Turns the wallet's tokens into a pool's LP in place (C44's "Get LP"): the Sandbox's engine has it; a chain session has
 * none (null), where the Pledge card links to the pool's DEX or the faucet instead.
 */
export type GetLp = (marketId: string) => Promise<unknown>

export function useBorrowSession({
  walletId,
  readAdapter: injectedReadAdapter,
  transactionAdapter: injectedTransactionAdapter,
}: {
  walletId: string
  readAdapter?: BaseReadAdapter
  transactionAdapter?: TransactionAdapter
}) {
  const [state, setState] = useState<BorrowSystemState>(() => emptyBorrowSystemState(walletId))
  const [transactionHistory] = useState<TransactionHistoryItem[]>([])
  const [transactionReceipts] = useState<SyntheticTransactionReceipt[]>([])
  const [isPending, setIsPending] = useState(false)
  const [loadedPositionsWallet, setLoadedPositionsWallet] = useState<string | null>(null)
  // The wallet's LP balances arrive on their own read: the Pledge list waits for them, never "No LP yet" first (B1t).
  const [loadedLpWallet, setLoadedLpWallet] = useState<string | null>(null)

  // A wallet switch starts from an empty account; the markets are kept.
  useEffect(() => {
    setState((current) =>
      current.accounts[walletId]
        ? current
        : { ...emptyBorrowSystemState(walletId), markets: current.markets, assets: current.assets },
    )
  }, [walletId])

  const reset = useCallback(() => {
    setLoadedPositionsWallet(null)
    setState((current) => ({ ...emptyBorrowSystemState(walletId), markets: current.markets, assets: current.assets }))
  }, [walletId])

  /** Replace the markets with the rows services/convex reports. Wallet accounts are untouched. */
  const hydrateMarketData = useCallback((snapshots: readonly ConvexMarketSnapshot[]) => {
    setState((prev) => mergeConvexMarketSnapshots(prev, snapshots))
  }, [])

  const hydrateWalletLpBalances = useCallback((id: string, walletLpBalancesUsd6: Record<string, bigint>) => {
    setLoadedLpWallet(id)
    setState((prev) => {
      const account = prev.accounts[id]
      if (!account) return prev
      const previous = account.walletLpBalancesUsd6
      const keys = Object.keys(walletLpBalancesUsd6)
      if (keys.length === Object.keys(previous).length && keys.every((key) => walletLpBalancesUsd6[key] === previous[key])) return prev
      return { ...prev, accounts: { ...prev.accounts, [id]: { ...account, walletLpBalancesUsd6 } } }
    })
  }, [])

  /** Replace the wallet's collateral and debt positions with what the chain reports. Markets are untouched. */
  const hydrateAccountPositions = useCallback(
    (positionsWalletId: string, positions: ChainBorrowPositions) => {
      setLoadedPositionsWallet(positionsWalletId)
      setState((prev) => {
        const account = prev.accounts[positionsWalletId] ?? emptyBorrowSystemState(positionsWalletId).accounts[positionsWalletId]!
        return {
          ...prev,
          accounts: {
            ...prev.accounts,
            [positionsWalletId]: {
              ...account,
              collateralPositions: positions.collateralPositions,
              debtPositions: positions.debtPositions,
              ...(positions.rewardPositions ? { rewardPositions: positions.rewardPositions } : {}),
              unavailableMarketIds: positions.unavailableMarketIds ?? [],
              lastUpdatedAt: Date.now(),
            },
          },
        }
      })
    },
    [],
  )

  // The latest state, for the chain executor's result without re-creating the adapter on every change.
  const stateRef = useRef(state)
  stateRef.current = state

  const transactionAdapter = useMemo(
    () =>
      injectedTransactionAdapter ??
      new ProductionTransactionAdapter({
        previewTransaction: (intent) =>
          previewBorrowOnChain(
            { refs: chainBorrowRefs, lps: pledgeableLps, chain: viemBorrowChain, state: () => stateRef.current },
            intent,
          ),
        pledgePositionKey: (action) =>
          pledgePositionKey(chainBorrowRefs(action.walletId), pledgeableLps(action.walletId), action.marketId, action.amountUsd6),
        executeTransaction: (intent) =>
          executeBorrowOnChain(
            {
              refs: chainBorrowRefs,
              lps: pledgeableLps,
              chain: viemBorrowChain,
              wallet: connectedBorrowWallet,
              state: () => stateRef.current,
              onConfirmed: (pledgedMarket, wallet) => {
                if (pledgedMarket && wallet) rememberConfirmedPledge(wallet, pledgedMarket)
                requestBorrowPositionsRefresh()
              },
            },
            intent,
          ),
      }),
    [injectedTransactionAdapter],
  )

  const createIntent = useCallback(
    (action: BorrowAction) => transactionAdapter.createIntent(action),
    [transactionAdapter],
  )
  const previewTransaction = useCallback(
    (intent: TransactionIntent) => transactionAdapter.previewTransaction(intent),
    [transactionAdapter],
  )
  const executeTransaction = useCallback(
    async (intent: TransactionIntent): Promise<ActionResult> => {
      setIsPending(true)
      try {
        return await transactionAdapter.executeTransaction(intent)
      } finally {
        setIsPending(false)
      }
    },
    [transactionAdapter],
  )
  const readAdapter = useMemo(() => injectedReadAdapter ?? new ProductionBorrowReadAdapter(), [injectedReadAdapter])

  const metrics = useMemo(() => calculateCreditMetrics(state, walletId), [state, walletId])
  const marketSummaries = useMemo(() => selectBorrowMarketSummaries(state, walletId), [state, walletId])
  const borrowableAssets = useMemo(() => selectBorrowableAssets(state, walletId), [state, walletId])
  const collateralPools = useMemo(() => selectBorrowCollateralPools(state, walletId), [state, walletId])
  const availableCollateralPools = useMemo(() => selectAllAvailableCollateralPools(state, walletId), [state, walletId])
  const initialDebts = useMemo(() => selectInitialBorrowDebts(state, walletId), [state, walletId])
  const walletSnapshot = useMemo(() => selectWalletBorrowSnapshot(state, walletId), [state, walletId])

  // Each market's list once per state: For you and the Loop catalog ask for all 80 again at every render around them.
  const getBorrowableAssetsForMarket = useMemo(() => {
    const known = new Map<string | undefined, ReturnType<typeof selectBorrowableAssets>>()
    return (marketId?: string) => {
      let assets = known.get(marketId)
      if (!assets) known.set(marketId, (assets = selectBorrowableAssets(state, walletId, marketId)))
      return assets
    }
  }, [state, walletId])

  const lastReceipt = transactionReceipts[0] ?? null
  // Nothing wallet-specific loads yet, so the session is ready as soon as it mounts.
  const isHydrated = true

  return useMemo(
    () => ({
      state,
      metrics,
      marketSummaries,
      borrowableAssets,
      collateralPools,
      availableCollateralPools,
      initialDebts,
      walletSnapshot,
      transactionHistory,
      transactionReceipts,
      lastReceipt,
      isPending,
      isHydrated,
      getBorrowableAssetsForMarket,
      readAdapter,
      createIntent,
      previewTransaction,
      executeTransaction,
      reset,
      hydrateMarketData,
      hydrateWalletLpBalances,
      hydrateAccountPositions,
      positionsLoaded: Boolean(injectedReadAdapter) || loadedPositionsWallet === walletId,
      lpBalancesLoaded: Boolean(injectedReadAdapter) || loadedLpWallet === walletId,
      getLp: null as GetLp | null,
    }),
    [
      state,
      metrics,
      marketSummaries,
      borrowableAssets,
      collateralPools,
      availableCollateralPools,
      initialDebts,
      walletSnapshot,
      transactionHistory,
      transactionReceipts,
      lastReceipt,
      isPending,
      isHydrated,
      getBorrowableAssetsForMarket,
      readAdapter,
      createIntent,
      previewTransaction,
      executeTransaction,
      reset,
      hydrateMarketData,
      hydrateWalletLpBalances,
      hydrateAccountPositions,
      injectedReadAdapter,
      loadedPositionsWallet,
      loadedLpWallet,
    ],
  )
}
