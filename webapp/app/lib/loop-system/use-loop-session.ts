"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { isAddress } from "viem"
import {
  chainBorrowRefs,
  pledgeableLps,
  pledgeableLpsLoaded,
  onBorrowPositionsRefresh,
  onPledgeableLpsChange,
  requestBorrowPositionsRefresh,
} from "@/app/lib/borrow-system/chain-refs"
import type { LoopExecutionDeps, LoopLiveReads } from "./chain"
import type { LoopPositionRef } from "./data"
import type {
  LoopActionType,
  LoopIntent,
  LoopReviewedCall,
  LoopTransactionHistoryItem,
  LoopTransactionPreview,
  LoopTransactionResult,
} from "./contracts"
import type { LoopMarket, LoopPosition } from "./types"

export type LoopSessionAdapter = {
  previewTransaction(intent: LoopIntent): Promise<LoopTransactionPreview>
  executeTransaction(intent: LoopIntent, reviewed: LoopReviewedCall): Promise<LoopTransactionResult>
  readPositions(
    walletId: string,
    markets: readonly LoopMarket[],
    refs: readonly LoopPositionRef[] | null,
  ): Promise<LoopPosition[]>
  /** The chain reads `loop.position` takes for a position's cash flow, and the position's LPVault. */
  readLive(walletId: string, market: LoopMarket, position: LoopPosition): Promise<LoopLiveReads | null>
  /**
   * Sandbox only: the USD value the wallet can pledge to open a loop in a market where it has no position. Chain
   * loops run on an NFT already pledged in Borrow and have no such budget.
   */
  openingBudgetUsd?(walletId: string, market: LoopMarket): number | null
}

let intentCounter = 0
/** How long "no position" waits for the wallet's own LP NFTs before it is shown anyway. */
const WALLET_LPS_WAIT_MS = 8_000

/**
 * Loop state of one wallet: the Loop markets services/convex lists, the wallet's pledged NFTs in them (read from the
 * chain), and the quote and send of Loop, Deleverage and Close. A quote returns the exact call the review shows;
 * `executeTransaction` sends that call and nothing else.
 */
export function useLoopSession({ walletId, adapter: injected }: { walletId: string; adapter?: LoopSessionAdapter }) {
  const [markets, setMarkets] = useState<LoopMarket[]>([])
  const [marketsLoaded, setMarketsLoaded] = useState(false)
  const [positions, setPositions] = useState<LoopPosition[]>([])
  const [positionsLoaded, setPositionsLoaded] = useState(false)
  const [positionRefs, setPositionRefs] = useState<readonly LoopPositionRef[] | null>(null)
  const [transactionHistory, setTransactionHistory] = useState<LoopTransactionHistoryItem[]>([])
  const [isPending, setIsPending] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const marketsRef = useRef(markets)
  marketsRef.current = markets

  const adapter = useMemo<LoopSessionAdapter>(() => {
    if (injected) return injected
    // The chain executor loads on first use, so the session costs every product page nothing until Loop runs.
    const load = async () => {
      const [chain, viem] = await Promise.all([import("./chain"), import("./chain-viem")])
      const deps: LoopExecutionDeps = {
        refs: chainBorrowRefs,
        chain: viem.viemLoopChain,
        wallet: viem.connectedLoopWallet,
        market: (slug) => marketsRef.current.find((market) => market.id === slug) ?? null,
        onConfirmed: requestBorrowPositionsRefresh,
        // LP NFTs still in the wallet: Loop pledges one and loops it in one batch (B1q).
        lps: pledgeableLps,
      }
      return { chain, deps }
    }
    return {
      previewTransaction: async (intent) => {
        const { chain, deps } = await load()
        return chain.previewLoopOnChain(deps, intent)
      },
      executeTransaction: async (intent, reviewed) => {
        const { chain, deps } = await load()
        return chain.executeLoopReviewed(deps, intent, reviewed)
      },
      readPositions: async (wallet, list, refs) => {
        const { chain, deps } = await load()
        return chain.readLoopPositions(deps, wallet, list, refs)
      },
      readLive: async (wallet, market, position) => {
        const { chain, deps } = await load()
        return chain.readLoopLive(deps, wallet, market, position)
      },
    }
  }, [injected])

  /** Merge the markets services/convex reports (or one a detail page already loaded). */
  const hydrateMarkets = useCallback((rows: readonly LoopMarket[], complete = true) => {
    setMarkets((current) => {
      const byId = new Map(current.map((market) => [market.id, market]))
      for (const row of rows) byId.set(row.id, row)
      const next = [...byId.values()]
      // Borrow updates re-hydrate the same markets often; keep the array when nothing changed so positions are not
      // re-read from the chain for nothing.
      return JSON.stringify(next) === JSON.stringify(current) ? current : next
    })
    if (complete) setMarketsLoaded(true)
  }, [])

  /** The wallet's NFTs in Loop markets as services/convex lists them (`loop.positionsForWallet`). */
  const hydratePositionRefs = useCallback((refs: readonly LoopPositionRef[]) => {
    setPositionRefs((current) =>
      current &&
      current.length === refs.length &&
      current.every((ref, index) => ref.positionKey === refs[index]?.positionKey && ref.held === refs[index]?.held)
        ? current
        : refs,
    )
  }, [])

  useEffect(() => onBorrowPositionsRefresh(() => setRefreshTick((tick) => tick + 1)), [])
  // The wallet's own LP NFTs arrive after the pledged ones: Loop lists them as positions it can loop at once, so it
  // reads again when they land (17 Dec: the card said "No LP", then "Pledge LP" four seconds later).
  useEffect(() => onPledgeableLpsChange(() => setRefreshTick((tick) => tick + 1)), [])

  useEffect(() => {
    setPositions([])
    setPositionsLoaded(false)
    setPositionRefs(null)
  }, [walletId])

  useEffect(() => {
    // A guest (no wallet address) has no positions: done at once, so the actions show the Get Started state
    // instead of waiting for chain references that never come.
    if (!isAddress(walletId) && !injected) {
      setPositions([])
      setPositionsLoaded(true)
      return
    }
    if (markets.length === 0) return
    let cancelled = false
    // The chain references load after the session mounts; retry until they name this wallet.
    const read = async () => {
      if (!chainBorrowRefs(walletId) && !injected) {
        setTimeout(() => !cancelled && setRefreshTick((tick) => tick + 1), 2_000)
        return
      }
      const rows = await adapter.readPositions(walletId, markets, positionRefs).catch(() => null)
      if (cancelled || !rows) return
      setPositions(rows)
      // "No LP" is only known once the wallet's own NFTs are read too; until then the card keeps loading. The wait is
      // bounded, so a page that never reads them still settles.
      if (injected || rows.length > 0 || pledgeableLpsLoaded(walletId)) setPositionsLoaded(true)
      else settle = setTimeout(() => !cancelled && setPositionsLoaded(true), WALLET_LPS_WAIT_MS)
    }
    let settle: ReturnType<typeof setTimeout> | undefined
    void read()
    return () => {
      cancelled = true
      clearTimeout(settle)
    }
  }, [adapter, injected, markets, positionRefs, refreshTick, walletId])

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
  const openingBudgetUsd = useCallback(
    (market: LoopMarket) => adapter.openingBudgetUsd?.(walletId, market) ?? null,
    [adapter, walletId],
  )

  const executeTransaction = useCallback(
    async (
      intent: LoopIntent,
      reviewed: LoopReviewedCall,
      preview?: LoopTransactionPreview,
    ): Promise<LoopTransactionResult> => {
      setIsPending(true)
      try {
        const result = await adapter.executeTransaction(intent, reviewed)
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
          setRefreshTick((tick) => tick + 1)
        }
        return result
      } finally {
        setIsPending(false)
      }
    },
    [adapter],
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
      // Markets render as soon as they arrive; wallet positions fill in after.
      isHydrated: marketsLoaded || markets.length > 0,
      hydrateMarkets,
      hydratePositionRefs,
      createIntent,
      previewTransaction,
      readLive,
      openingBudgetUsd,
      executeTransaction,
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
      hydratePositionRefs,
      createIntent,
      previewTransaction,
      readLive,
      openingBudgetUsd,
      executeTransaction,
    ],
  )
}
