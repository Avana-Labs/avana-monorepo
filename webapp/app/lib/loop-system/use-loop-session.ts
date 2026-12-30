"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { isAddress } from "viem"
import { readDeviceCopy, saveDeviceCopy } from "@/app/lib/chain/device-copy"
import { createRetry, onActionMined, onReadsDue, sharedReader, startFreshReads } from "@/app/lib/chain/shared-reads"
import {
  chainBorrowRefs,
  pledgeableLps,
  pledgeableLpsLoaded,
  onBorrowPositionsRefresh,
  onChainBorrowAccountsChange,
  onPledgeableLpsChange,
  rememberConfirmedPledge,
  requestBorrowPositionsRefresh,
} from "@/app/lib/borrow-system/chain-refs"
import type { LoopExecutionDeps, LoopLiveReads } from "./chain"
import type {
  LoopActionType,
  LoopIntent,
  LoopReviewedCall,
  LoopTransactionHistoryItem,
  LoopTransactionPreview,
  LoopTransactionResult,
} from "./contracts"
import type { LoopMarket, LoopPosition } from "./types"
import type { SendFollow } from "@/app/lib/routers/held-send"

export type LoopSessionAdapter = {
  previewTransaction(intent: LoopIntent): Promise<LoopTransactionPreview>
  /** `follow` ties its sends to the page that follows them. */
  executeTransaction(intent: LoopIntent, reviewed: LoopReviewedCall, follow?: SendFollow): Promise<LoopTransactionResult>
  readPositions(walletId: string, markets: readonly LoopMarket[]): Promise<LoopPosition[]>
  /** The chain reads `loop.position` takes for a position's cash flow, and the position's LPVault. */
  readLive(walletId: string, market: LoopMarket, position: LoopPosition): Promise<LoopLiveReads | null>
  /** The gas of the calls `executeTransaction` would send for `reviewed`, read from the chain without sending anything. */
  estimateGas?(intent: LoopIntent, reviewed: LoopReviewedCall): Promise<number | null>
  /** Sandbox only: the USD value the wallet can pledge to open a loop in a market where it has no position. Chain loops run on an NFT already pledged in Borrow and have no such budget. */
  openingBudgetUsd?(walletId: string, market: LoopMarket): number | null
}

let intentCounter = 0
/** How long "no position" waits for the wallet's own LP NFTs before it is shown anyway. */
const WALLET_LPS_WAIT_MS = 8_000
const DEVICE_COPY = "loop"

export function useLoopSession({ walletId, adapter: injected }: { walletId: string; adapter?: LoopSessionAdapter }) {
  const [markets, setMarkets] = useState<LoopMarket[]>([])
  const [marketsLoaded, setMarketsLoaded] = useState(false)
  const [positions, setPositions] = useState<LoopPosition[]>([])
  const [positionsLoaded, setPositionsLoaded] = useState(false)
  const [transactionHistory, setTransactionHistory] = useState<LoopTransactionHistoryItem[]>([])
  const [isPending, setIsPending] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const marketsRef = useRef(markets)
  marketsRef.current = markets

  const adapter = useMemo<LoopSessionAdapter>(() => {
    if (injected) return injected
    const load = async () => {
      const [chain, viem, { walletCallMode }] = await Promise.all([import("./chain"), import("./chain-viem"), import("@/app/lib/routers/atomic-batch")])
      const deps: LoopExecutionDeps = {
        refs: chainBorrowRefs,
        chain: viem.viemLoopChain,
        wallet: viem.connectedLoopWallet,
        callMode: walletCallMode,
        market: (slug) => marketsRef.current.find((market) => market.id === slug) ?? null,
        onConfirmed: (pledgedMarket, wallet) => {
          if (pledgedMarket && wallet) rememberConfirmedPledge(wallet, pledgedMarket)
          requestBorrowPositionsRefresh()
        },
        lps: pledgeableLps,
      }
      return { chain, deps }
    }
    const pageReads = { refs: chainBorrowRefs, chain: sharedReader, lps: pledgeableLps }
    return {
      previewTransaction: async (intent) => {
        const { chain, deps } = await load()
        return chain.previewLoopOnChain(deps, intent)
      },
      executeTransaction: async (intent, reviewed, follow) => {
        const { chain, deps } = await load()
        const wallet: LoopExecutionDeps["wallet"] = (chainId, options) => deps.wallet(chainId, { ...options, follower: follow?.follower })
        return chain.executeLoopReviewed({ ...deps, wallet }, intent, reviewed)
      },
      estimateGas: async (intent, reviewed) => {
        if (!isAddress(intent.walletId, { strict: false })) return null
        const [{ chain, deps }, { liveActionGasUnits }, { sendCallMode }] = await Promise.all([
          load(),
          import("@/app/lib/routers/live-gas"),
          import("@/app/lib/routers/atomic-batch"),
        ])
        return liveActionGasUnits({
          account: intent.walletId,
          run: (wallet) => chain.executeLoopReviewed({ ...deps, wallet }, intent, reviewed),
          chain: deps.chain,
          // Only a Loop open that pledges its NFT sends a batch; every other Loop action is one transaction.
          callMode: (chainId) => (reviewed.pledge ? sendCallMode(chainId, "action") : Promise.resolve(null)),
        })
      },
      readPositions: async (wallet, list) => (await import("./chain")).readLoopPositions(pageReads, wallet, list),
      readLive: async (wallet, market, position) =>
        (await import("./chain")).readLoopLive(pageReads, wallet, market, position),
    }
  }, [injected])

  const hydrateMarkets = useCallback((rows: readonly LoopMarket[], complete = true) => {
    setMarkets((current) => {
      const byId = new Map(current.map((market) => [market.id, market]))
      for (const row of rows) byId.set(row.id, row)
      const next = [...byId.values()]
      // Borrow updates re-hydrate the same markets often; keep the array when nothing changed so positions are not re-read from the chain for nothing.
      return JSON.stringify(next) === JSON.stringify(current) ? current : next
    })
    if (complete) setMarketsLoaded(true)
  }, [])

  const readAgain = useCallback(() => setRefreshTick((tick) => tick + 1), [])
  const retry = useRef<ReturnType<typeof createRetry>>()
  useEffect(() => {
    if (injected || !isAddress(walletId)) return onBorrowPositionsRefresh(readAgain)
    retry.current = createRetry(readAgain)
    const offs = [
      onBorrowPositionsRefresh(() => {
        startFreshReads()
        readAgain()
      }),
      onActionMined(readAgain),
      onReadsDue(readAgain),
      onChainBorrowAccountsChange(readAgain),
    ]
    return () => {
      retry.current?.stop()
      for (const off of offs) off()
    }
  }, [injected, readAgain, walletId])
  useEffect(() => onPledgeableLpsChange(readAgain), [readAgain])

  // The Sandbox rebuilds its adapter on every price and position change: the list empties for a new wallet or another kind of session only, never for a new adapter (the loops blinked to "Open a position" and back).
  const simulated = Boolean(injected)
  useEffect(() => {
    const copy = simulated || !isAddress(walletId) ? null : readDeviceCopy<LoopPosition[]>(DEVICE_COPY, walletId)
    setPositions(copy ?? [])
    setPositionsLoaded(Boolean(copy?.length))
  }, [simulated, walletId])

  useEffect(() => {
    // A guest (no wallet address) has no positions: done at once, so the actions show the Get Started state instead of waiting for chain references that never come.
    if (!isAddress(walletId) && !injected) {
      setPositions([])
      setPositionsLoaded(true)
      return
    }
    if (markets.length === 0) return
    let cancelled = false
    const read = async () => {
      // The chain references load after the session mounts, which runs this again (onChainBorrowAccountsChange).
      if (!chainBorrowRefs(walletId) && !injected) return
      const rows = await adapter.readPositions(walletId, markets).catch(() => null)
      if (cancelled) return
      if (!rows) return retry.current?.failed()
      retry.current?.worked()
      setPositions(rows)
      if (!injected) saveDeviceCopy(DEVICE_COPY, walletId, rows)
      // "No LP" is only known once the wallet's own NFTs are read too; until then the card keeps loading. The wait is bounded, so a page that never reads them still settles.
      if (injected || rows.length > 0 || pledgeableLpsLoaded(walletId)) setPositionsLoaded(true)
      else settle = setTimeout(() => !cancelled && setPositionsLoaded(true), WALLET_LPS_WAIT_MS)
    }
    let settle: ReturnType<typeof setTimeout> | undefined
    void read()
    return () => {
      cancelled = true
      clearTimeout(settle)
    }
  }, [adapter, injected, markets, refreshTick, walletId])

  const createIntent = useCallback(
    (input: {
      actionType: LoopActionType
      marketSlug: string
      positionId: string
      targetLeverage?: number
    }): LoopIntent => ({
      id: `loop-${Date.now().toString(36)}-${(intentCounter++).toString(36)}`,
      walletId,
      requestedAt: Date.now(),
      ...input,
    }),
    [walletId],
  )

  const previewTransaction = useCallback((intent: LoopIntent) => adapter.previewTransaction(intent), [adapter])
  const readLive = useCallback(
    (market: LoopMarket, position: LoopPosition) => adapter.readLive(walletId, market, position),
    [adapter, walletId],
  )
  const estimateNetworkGas = useMemo(
    () => (adapter.estimateGas ? (intent: LoopIntent, reviewed: LoopReviewedCall) => adapter.estimateGas!(intent, reviewed) : undefined),
    [adapter],
  )
  const openingBudgetUsd = useCallback(
    (market: LoopMarket) => adapter.openingBudgetUsd?.(walletId, market) ?? null,
    [adapter, walletId],
  )

  const executeTransaction = useCallback(
    async (
      intent: LoopIntent,
      reviewed: LoopReviewedCall,
      preview?: LoopTransactionPreview,
      follow?: SendFollow,
    ): Promise<LoopTransactionResult> => {
      setIsPending(true)
      try {
        const result = await adapter.executeTransaction(intent, reviewed, follow)
        if (result.status === "success") {
          setTransactionHistory((history) => [
            {
              id: intent.id,
              walletId: intent.walletId,
              marketId: intent.marketSlug,
              positionId: intent.positionId,
              kind: intent.actionType,
              status: "success",
              amountUsd: preview
                ? intent.actionType === "loop"
                  ? preview.amounts.borrowedUsd
                  : preview.amounts.repaidUsd
                : 0,
              leverageBefore: preview?.before.leverage ?? 1,
              leverageAfter: preview?.after.leverage ?? 1,
              timestamp: result.timestamp,
              hash: result.hash,
            },
            ...history,
          ])
          readAgain()
        }
        return result
      } finally {
        setIsPending(false)
      }
    },
    [adapter, readAgain],
  )

  return useMemo(
    () => ({
      walletId,
      markets,
      marketsLoaded,
      positions,
      positionsLoaded,
      transactionHistory,
      isPending,
      isHydrated: marketsLoaded || markets.length > 0,
      hydrateMarkets,
      createIntent,
      previewTransaction,
      readLive,
      openingBudgetUsd,
      executeTransaction,
      estimateNetworkGas,
    }),
    [
      walletId,
      markets,
      marketsLoaded,
      positions,
      positionsLoaded,
      transactionHistory,
      isPending,
      hydrateMarkets,
      createIntent,
      previewTransaction,
      readLive,
      openingBudgetUsd,
      executeTransaction,
      estimateNetworkGas,
    ],
  )
}
