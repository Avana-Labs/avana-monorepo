"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import type { LendAction, LendSystemState } from "@/app/lib/lend-system/model"
import type {
  LendReadAdapter,
  LendActionResult,
  LendTransactionAdapter,
  LendTransactionHistoryItem,
  LendTransactionIntent,
  LendTransactionResult,
} from "./contracts"
import { ProductionLendReadAdapter } from "./production-read-adapter"
import { ProductionLendTransactionAdapter } from "./production-transaction-adapter"
import { executeLendOnChain, previewLendOnChain } from "./chain-execution"
import { lendHubAssets } from "./chain-lend-refs"
import { connectedBorrowWallet, viemBorrowChain } from "@/app/lib/borrow-system/chain-execution-viem"
import type { SendFollow } from "@/app/lib/routers/held-send"
import { sendCallMode, walletCallMode } from "@/app/lib/routers/atomic-batch"
import { liveActionGasUnits } from "@/app/lib/routers/live-gas"
import { isAddress } from "viem"
import { requestLendPositionsRefresh } from "./use-chain-lend-positions"
import { emptyLendSystemState, mergeConvexLendSnapshots, type LendConvexSnapshot } from "./market-hydration"
import { mergeChainLendPositions, type ChainLendRead } from "./chain-lend-positions"
import { buildLendPageData, buildLendWalletSnapshot, buildPortfolioLendData } from "./read-model"

export { emptyLendSystemState }

const NO_UNREAD_MARKETS: readonly string[] = []

/**
 * Lend state of one wallet: the Hub assets services/convex reports, and the wallet's supplies and token balances read
 * from the chain (Lend Spoke `getUserSuppliedAssets`, ERC-20 `balanceOf`, through `hydratePositions`). Actions answer
 * "not available yet".
 */
export function useLendSession({
  walletId,
  readAdapter: injectedReadAdapter,
  transactionAdapter: injectedTransactionAdapter,
}: {
  walletId: string
  readAdapter?: LendReadAdapter
  transactionAdapter?: LendTransactionAdapter
}) {
  const [state, setState] = useState<LendSystemState>(() => emptyLendSystemState(walletId))
  const [transactionHistory] = useState<LendTransactionHistoryItem[]>([])
  const [transactionReceipts] = useState<LendTransactionResult[]>([])
  const [isPending, setIsPending] = useState(false)
  const [loadedPositions, setLoadedPositions] = useState<{ wallet: string; unread: readonly string[] } | null>(null)
  const stateRef = useRef(state)
  stateRef.current = state

  const transactionAdapter = useMemo(() => {
    if (injectedTransactionAdapter) return injectedTransactionAdapter
    const deps = {
      hubAssets: lendHubAssets,
      chain: viemBorrowChain,
      wallet: (chainId: number) => connectedBorrowWallet(chainId, { calls: "action" }),
      callMode: walletCallMode,
      state: () => stateRef.current,
      onConfirmed: requestLendPositionsRefresh,
    }
    return new ProductionLendTransactionAdapter({
      previewTransaction: (intent) => previewLendOnChain(deps, intent),
      executeTransaction: (intent, follow) =>
        executeLendOnChain({ ...deps, wallet: (chainId: number) => connectedBorrowWallet(chainId, { calls: "action", follower: follow?.follower }) }, intent),
    })
  }, [injectedTransactionAdapter])
  // The review's network fee: the gas of the calls `executeTransaction` would send for `intent`, read from the chain
  // without sending anything. None on an injected adapter (the Sandbox simulates its own).
  const estimateNetworkGas = useMemo(
    () =>
      injectedTransactionAdapter
        ? undefined
        : (intent: LendTransactionIntent): Promise<number | null> =>
            isAddress(intent.walletId, { strict: false })
              ? liveActionGasUnits({
                  account: intent.walletId,
                  run: (wallet) =>
                    executeLendOnChain({ hubAssets: lendHubAssets, chain: viemBorrowChain, wallet, callMode: walletCallMode, state: () => stateRef.current }, intent),
                  chain: viemBorrowChain,
                  callMode: (chainId) => sendCallMode(chainId, "action"),
                })
              : Promise.resolve(null),
    [injectedTransactionAdapter],
  )
  const readAdapter = useMemo(
    () =>
      injectedReadAdapter ??
      new ProductionLendReadAdapter({
        readWalletSnapshot: async (id) => buildLendWalletSnapshot(id, stateRef.current, transactionHistory),
        readMarkets: async () => Object.values(stateRef.current.markets),
        readLendPage: async (id) => buildLendPageData(id, stateRef.current),
        readPortfolioLend: async (id) => buildPortfolioLendData(id, stateRef.current, transactionHistory),
      }),
    [injectedReadAdapter, transactionHistory],
  )

  const hydrateMarketData = useCallback((snapshots: readonly LendConvexSnapshot[]) => {
    setState((prev) => mergeConvexLendSnapshots(prev, snapshots))
  }, [])
  const hydratePositions = useCallback(
    (read: ChainLendRead, unread: readonly string[] = []) => {
      setState((prev) => mergeChainLendPositions(prev, walletId, read))
      setLoadedPositions({ wallet: walletId, unread })
    },
    [walletId],
  )

  const createIntent = useCallback(
    (action: LendAction) => transactionAdapter.createIntent(action),
    [transactionAdapter],
  )
  const previewTransaction = useCallback(
    (intent: LendTransactionIntent) => transactionAdapter.previewTransaction(intent),
    [transactionAdapter],
  )
  const executeTransaction = useCallback(
    async (intent: LendTransactionIntent, follow?: SendFollow): Promise<LendActionResult> => {
      setIsPending(true)
      try {
        return await transactionAdapter.executeTransaction(intent, follow)
      } finally {
        setIsPending(false)
      }
    },
    [transactionAdapter],
  )
  const claimRewards = useCallback(async () => {
    const intent = transactionAdapter.createIntent({ type: "claim", walletId })
    return executeTransaction(intent)
  }, [executeTransaction, transactionAdapter, walletId])

  const reset = useCallback(() => {
    setLoadedPositions(null)
    setState((current) => ({ ...emptyLendSystemState(walletId), markets: current.markets }))
  }, [walletId])

  const isHydrated = true

  return useMemo(
    () => ({
      walletId,
      state,
      readAdapter,
      transactionHistory,
      transactionReceipts,
      hydrateMarketData,
      hydratePositions,
      positionsLoaded: Boolean(injectedReadAdapter) || loadedPositions?.wallet === walletId,
      unreadMarkets: loadedPositions?.wallet === walletId ? loadedPositions.unread : NO_UNREAD_MARKETS,
      createIntent,
      previewTransaction,
      executeTransaction,
      estimateNetworkGas,
      claimRewards,
      reset,
      isPending,
      isHydrated,
    }),
    [
      walletId,
      state,
      readAdapter,
      transactionHistory,
      transactionReceipts,
      hydrateMarketData,
      hydratePositions,
      injectedReadAdapter,
      loadedPositions,
      createIntent,
      previewTransaction,
      executeTransaction,
      estimateNetworkGas,
      claimRewards,
      reset,
      isPending,
      isHydrated,
    ],
  )
}
