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

export type LoopSessionAdapter = {
  previewTransaction(intent: LoopIntent): Promise<LoopTransactionPreview>
  executeTransaction(intent: LoopIntent, reviewed: LoopReviewedCall): Promise<LoopTransactionResult>
  readPositions(walletId: string, markets: readonly LoopMarket[]): Promise<LoopPosition[]>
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
const DEVICE_COPY = "loop"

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
    // What the page shows is read with the page's shared reader, so an account Borrow just read costs nothing here.
    const pageReads = { refs: chainBorrowRefs, chain: sharedReader, lps: pledgeableLps }
    return {
      previewTransaction: async (intent) => {
        const { chain, deps } = await load()
        return chain.previewLoopOnChain(deps, intent)
      },
      executeTransaction: async (intent, reviewed) => {
        const { chain, deps } = await load()
        return chain.executeLoopReviewed(deps, intent, reviewed)
      },
      readPositions: async (wallet, list) => (await import("./chain")).readLoopPositions(pageReads, wallet, list),
      readLive: async (wallet, market, position) =>
        (await import("./chain")).readLoopLive(pageReads, wallet, market, position),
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

  const readAgain = useCallback(() => setRefreshTick((tick) => tick + 1), [])
  const retry = useRef<ReturnType<typeof createRetry>>()
  useEffect(() => {
    // The Sandbox and a guest read no chain: they only follow the session's own refresh.
    if (injected || !isAddress(walletId)) return onBorrowPositionsRefresh(readAgain)
    retry.current = createRetry(readAgain)
    const offs = [
      onBorrowPositionsRefresh(() => {
        startFreshReads()
        readAgain()
      }),
      onActionMined(readAgain),
      onReadsDue(readAgain),
      // The wallet's accounts load after the session mounts, and a first pledge in a market adds one.
      onChainBorrowAccountsChange(readAgain),
    ]
    return () => {
      retry.current?.stop()
      for (const off of offs) off()
    }
  }, [injected, readAgain, walletId])
  // The wallet's own LP NFTs arrive after the pledged ones: Loop lists them as positions it can loop at once, so it
  // reads again when they land (17 Dec: the card said "No LP", then "Pledge LP" four seconds later).
  useEffect(() => onPledgeableLpsChange(readAgain), [readAgain])

  // The Sandbox rebuilds its adapter on every price and position change: the list empties for a new wallet or another
  // kind of session only, never for a new adapter (S7-110: the loops blinked to "Open a loop" and back).
  const simulated = Boolean(injected)
  useEffect(() => {
    // The positions this device last read stand in until the chain answers. An empty copy says nothing: a loop may
    // have been opened since, so "No open loops" waits for the chain.
    const copy = simulated || !isAddress(walletId) ? null : readDeviceCopy<LoopPosition[]>(DEVICE_COPY, walletId)
    setPositions(copy ?? [])
    setPositionsLoaded(Boolean(copy?.length))
  }, [simulated, walletId])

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
    const read = async () => {
      // The chain references load after the session mounts, which runs this again (onChainBorrowAccountsChange).
      if (!chainBorrowRefs(walletId) && !injected) return
      const rows = await adapter.readPositions(walletId, markets).catch(() => null)
      if (cancelled) return
      if (!rows) return retry.current?.failed()
      retry.current?.worked()
      setPositions(rows)
      if (!injected) saveDeviceCopy(DEVICE_COPY, walletId, rows)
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
      // Markets render as soon as they arrive; wallet positions fill in after.
      isHydrated: marketsLoaded || markets.length > 0,
      hydrateMarkets,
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
      createIntent,
      previewTransaction,
      readLive,
      openingBudgetUsd,
      executeTransaction,
    ],
  )
}
