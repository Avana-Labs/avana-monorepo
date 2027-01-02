"use client"

import { useDeferredValue, useEffect, useMemo, useRef, useCallback, type ReactNode } from "react"
import { useMarketLiquidity } from "@sandbox/app/lib/convex/market-liquidity-provider"
import { useQuery } from "@sandbox/app/lib/sandbox-runtime/react"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"
import { api } from "@sandbox/app/lib/sandbox-engine/_generated/api"
import { useRewardsSession } from "@sandbox/app/lib/rewards-system"
import type { SandboxActionResult } from "@sandbox/app/lib/borrow-system/contracts"
import type { LendSandboxActionResult, LendTransactionResult } from "@sandbox/app/lib/lend-system/contracts"
import type { MultiplySandboxActionResult, MultiplyTransactionResult } from "@sandbox/app/lib/multiply-system/contracts"
import { useBorrowSession } from "@sandbox/app/lib/borrow-system/use-borrow-session"
import { useLendSession } from "@sandbox/app/lib/lend-system/use-lend-session"
import { useMultiplySession } from "@sandbox/app/lib/multiply-system/use-multiply-session"
import { useSwapSession, type DurableSwapTransaction } from "@sandbox/app/lib/swap-system/use-swap-session"
import {
  useUmbrellaSession,
  type ConvexUmbrellaSessionState,
  type PersistUmbrellaAction,
} from "@sandbox/app/lib/umbrella-system/use-umbrella-session"
import type { SwapTransactionRecord } from "@sandbox/app/lib/swap-system/transaction-adapter"
import type { SwapQuote, SwapQuoteRequest } from "@sandbox/app/lib/swap-system/quote-provider"
import { useAvanaSession } from "./use-avana-session"
import {
  AvanaIdentityContext,
  AvanaSessionsContext,
  BorrowSessionContext,
  LendSessionContext,
  MultiplySessionContext,
  RewardsSessionContext,
  SwapSessionContext,
  UmbrellaSessionContext,
} from "./avana-sessions-context"

export type BorrowSession = ReturnType<typeof useBorrowSession>
export type MultiplySession = ReturnType<typeof useMultiplySession>
export type LendSession = ReturnType<typeof useLendSession>
export type RewardsSession = ReturnType<typeof useRewardsSession>
export type SwapSession = ReturnType<typeof useSwapSession>
export type UmbrellaSession = ReturnType<typeof useUmbrellaSession>

function usd6ToNumber(value: bigint) {
  return Number(value) / 1_000_000
}

function useRewardsEventBridge({
  walletId,
  borrow,
  multiply,
  lend,
  rewards,
}: {
  walletId: string
  borrow: BorrowSession
  multiply: MultiplySession
  lend: LendSession
  rewards: RewardsSession
}) {
  const seenIdsRef = useRef(new Set<string>())
  // The starter portfolio is written by the onboarding claim when the session opens; those rows
  // are not the visitor's doing and must never earn rewards. Wait for the claim time, then credit
  // only later activity. Wallets other than the sandbox wallet (tests, demos) have no claim.
  const isSandboxWallet = walletId === SANDBOX_WALLET
  const onboarding = useQuery(
    api.sandbox.onboarding.getWalletOnboardingState,
    isSandboxWallet ? { wallet: walletId } : "skip",
  )
  const onboardedAt = (onboarding as { profile?: { onboardedAt?: number } } | null | undefined)?.profile?.onboardedAt
  const starterCutoff = !isSandboxWallet ? 0 : onboardedAt != null ? onboardedAt + 10_000 : null

  useEffect(() => {
    if (starterCutoff === null) return
    for (const item of borrow.transactionHistory) {
      const bridgeId = `borrow:${item.id}`
      // History is prepended newest-first, so the first already-bridged id means every older
      // item was bridged in a prior run — stop instead of scanning the whole array each change.
      if (seenIdsRef.current.has(bridgeId)) break
      if (item.status !== "success") continue
      seenIdsRef.current.add(bridgeId)
      if (item.timestamp <= starterCutoff) continue

      if (item.kind === "borrow") {
        void rewards.recordActivityEvent({
          id: bridgeId,
          wallet: walletId,
          product: "borrow",
          type: "borrow_opened",
          amountUsd: usd6ToNumber(item.executedAmountUsd6),
          marketId: item.marketId,
          timestamp: item.timestamp,
        })
      }

      if (item.kind === "repay") {
        void rewards.recordActivityEvent({
          id: bridgeId,
          wallet: walletId,
          product: "borrow",
          type: "borrow_repaid",
          amountUsd: usd6ToNumber(item.executedAmountUsd6),
          marketId: item.marketId,
          timestamp: item.timestamp,
        })
      }
    }
  }, [borrow.transactionHistory, rewards, starterCutoff, walletId])

  useEffect(() => {
    if (starterCutoff === null) return
    for (const item of multiply.transactionHistory) {
      const bridgeId = `multiply:${item.id}`
      if (seenIdsRef.current.has(bridgeId)) break // newest-first: older items already bridged
      if (item.status !== "success") continue
      seenIdsRef.current.add(bridgeId)
      if (item.timestamp <= starterCutoff) continue

      void rewards.recordActivityEvent({
        id: bridgeId,
        wallet: walletId,
        product: "multiply",
        type: item.kind === "multiply" ? "multiply_opened" : "multiply_deleveraged",
        amountUsd: item.amountUsd,
        marketId: item.marketId,
        timestamp: item.timestamp,
      })
    }
  }, [multiply.transactionHistory, rewards, starterCutoff, walletId])

  useEffect(() => {
    if (starterCutoff === null) return
    for (const item of lend.transactionHistory) {
      const bridgeId = `lend:${item.id}`
      if (seenIdsRef.current.has(bridgeId)) break // newest-first: older items already bridged
      if (item.status !== "success") continue
      seenIdsRef.current.add(bridgeId)
      if (item.timestamp <= starterCutoff) continue

      if (item.kind === "claim") continue

      void rewards.recordActivityEvent({
        id: bridgeId,
        wallet: walletId,
        product: "lend",
        type: item.kind === "deposit" ? "lend_deposited" : "lend_withdrawn",
        marketId: item.marketId,
        amountUsd: item.amount,
        timestamp: item.timestamp,
      })
    }
  }, [lend.transactionHistory, rewards, starterCutoff, walletId])
}

/**
 * Fold every NEW successful borrow-system action into the LOCAL in-session liquidity
 * ledger (the demo fallback used when the shared Convex ledger is unreachable). Existing/
 * persisted history is snapshotted as already-seen on mount so it isn't re-imported on
 * every page load.
 *
 * When the shared Convex ledger IS connected, this bridge stays out of the way: the
 * shared ledger is written server-side inside the idempotent recordTransaction (keyed by
 * intent), so folding here as well would double-count a single action. The client
 * `recordDelta` is a no-op in connected mode, but we also skip early so the demo bridge
 * can never contribute to the shared cross-user numbers.
 */
function useLiquidityLedgerBridge({ borrow, enabled }: { borrow: BorrowSession; enabled: boolean }) {
  const { recordDelta, connected } = useMarketLiquidity()
  const seenIdsRef = useRef<Set<string> | null>(null)

  useEffect(() => {
    if (!enabled || connected) return
    if (seenIdsRef.current === null) {
      seenIdsRef.current = new Set(borrow.transactionHistory.map((item) => item.id))
      return
    }

    for (const item of borrow.transactionHistory) {
      if (item.status !== "success" || seenIdsRef.current.has(item.id)) continue
      seenIdsRef.current.add(item.id)

      const amountUsd = usd6ToNumber(item.executedAmountUsd6)
      if (!Number.isFinite(amountUsd) || amountUsd <= 0) continue

      if (item.kind === "borrow" && item.assetId) {
        recordDelta({ marketSlug: item.assetId, borrowedDeltaUsd: amountUsd })
      } else if (item.kind === "repay" && item.assetId) {
        recordDelta({ marketSlug: item.assetId, borrowedDeltaUsd: -amountUsd })
      } else if (item.kind === "deposit" && item.marketId) {
        recordDelta({ marketSlug: item.marketId, suppliedDeltaUsd: amountUsd })
      } else if (item.kind === "withdraw" && item.marketId) {
        recordDelta({ marketSlug: item.marketId, suppliedDeltaUsd: -amountUsd })
      }
    }
  }, [borrow.transactionHistory, enabled, connected, recordDelta])
}

export type AvanaSessions = {
  walletId: string
  walletAddress: string
  sandboxMode: true
  borrow: BorrowSession
  multiply: MultiplySession
  lend: LendSession
  rewards: RewardsSession
  swap: SwapSession
  umbrella: UmbrellaSession
}

export type AvanaIdentity = Pick<AvanaSessions, "walletId" | "walletAddress" | "sandboxMode">

export function AvanaSessionsProvider({
  walletId,
  children,
  persistBorrowTransaction,
  persistLendTransaction,
  persistMultiplyTransaction,
  persistSwapTransaction,
  serverGetSwapQuote,
  remoteSwapTransactions,
  remoteRewardsState,
  remoteRewardsRevision,
  persistRewardsState,
  persistLocalState = true,
  persistUmbrellaState,
  remoteUmbrellaState,
  persistUmbrellaAction,
  sessionSource = "demo",
  authoritativeWalletPending = false,
}: {
  walletId?: string
  children: ReactNode
  persistBorrowTransaction?: (result: SandboxActionResult) => Promise<{
    id: string
    hash: string
    status: "success" | "failed" | "pending"
    simulated: boolean
    timestamp: number
  }>
  persistLendTransaction?: (result: LendSandboxActionResult) => Promise<LendTransactionResult>
  persistMultiplyTransaction?: (result: MultiplySandboxActionResult) => Promise<MultiplyTransactionResult>
  persistSwapTransaction?: (record: SwapTransactionRecord) => void | Promise<unknown>
  serverGetSwapQuote?: (request: SwapQuoteRequest) => Promise<SwapQuote>
  remoteSwapTransactions?: DurableSwapTransaction[]
  remoteRewardsState?: string | null
  remoteRewardsRevision?: number | null
  persistRewardsState?: (args: {
    stateJson: string
    expectedRevision?: number
  }) => Promise<{ revision?: number } | unknown>
  persistLocalState?: boolean
  persistUmbrellaState?: boolean
  remoteUmbrellaState?: ConvexUmbrellaSessionState | null
  persistUmbrellaAction?: PersistUmbrellaAction
  sessionSource?: "demo" | "convex"
  /** Keep every wallet-backed surface loading until the authoritative Convex reads settle. */
  authoritativeWalletPending?: boolean
}) {
  const { deltas: liquidityDeltas } = useMarketLiquidity()
  const liquidityDeltasRef = useRef(liquidityDeltas)
  liquidityDeltasRef.current = liquidityDeltas
  const getLiquidityDeltas = useCallback(() => liquidityDeltasRef.current, [])

  const avana = useAvanaSession(walletId, sessionSource)
  const borrow = useBorrowSession({
    walletId: avana.walletId,
    sessionSeed: avana.borrowSessionSeed,
    persistState: persistLocalState,
    persistTransaction: persistBorrowTransaction,
    getLiquidityDeltas,
  })
  const multiply = useMultiplySession({
    walletId: avana.walletId,
    sessionSeed: avana.multiplySessionSeed,
    persistState: persistLocalState,
    persistTransaction: persistMultiplyTransaction,
  })
  const lend = useLendSession({
    walletId: avana.walletId,
    sessionSeed: avana.lendSessionSeed,
    persistState: persistLocalState,
    persistTransaction: persistLendTransaction,
  })
  const rewards = useRewardsSession({
    walletId: avana.walletId,
    sessionSeed: avana.rewardsSessionSeed,
    persistState: persistLocalState,
    remoteState: remoteRewardsState,
    remoteRevision: remoteRewardsRevision,
    persistRemoteState: persistRewardsState,
  })
  const swap = useSwapSession({
    walletId: avana.walletId,
    persistState: persistLocalState,
    persistTransaction: persistSwapTransaction,
    serverGetQuote: serverGetSwapQuote,
    remoteTransactions: remoteSwapTransactions,
    seedDemoBalances: sessionSource === "demo",
  })
  const umbrella = useUmbrellaSession({
    walletId: avana.walletId,
    persistState: persistUmbrellaState ?? persistLocalState,
    remoteState: remoteUmbrellaState,
    persistAction: persistUmbrellaAction,
    seedDemoState: sessionSource === "demo",
  })

  const visibleBorrow = useMemo(
    () => (authoritativeWalletPending ? { ...borrow, isHydrated: false } : borrow),
    [authoritativeWalletPending, borrow],
  )
  const visibleMultiply = useMemo(
    () => (authoritativeWalletPending ? { ...multiply, isHydrated: false } : multiply),
    [authoritativeWalletPending, multiply],
  )
  const visibleLend = useMemo(
    () => (authoritativeWalletPending ? { ...lend, isHydrated: false } : lend),
    [authoritativeWalletPending, lend],
  )
  const visibleSwap = useMemo(
    () => (authoritativeWalletPending ? { ...swap, isHydrated: false } : swap),
    [authoritativeWalletPending, swap],
  )
  // Umbrella hydrates on its OWN Convex query (remoteUmbrellaState) and reads no
  // borrow/lend/multiply/swap balances, so it must NOT wait on wallet-wide hydration
  // (authoritativeWalletPending) — that only stalled the umbrella page at the skeleton
  // after its own data had already arrived. Its `isHydrated` re-keys on walletId, so a
  // wallet switch still re-suspends to the skeleton (no stale/other-wallet flash).
  const visibleUmbrella = umbrella
  const visibleRewards = useMemo(
    () => (authoritativeWalletPending ? { ...rewards, hasHydratedStorage: false } : rewards),
    [authoritativeWalletPending, rewards],
  )

  useRewardsEventBridge({
    walletId: avana.walletId,
    borrow,
    multiply,
    lend,
    rewards,
  })

  useLiquidityLedgerBridge({ borrow, enabled: persistLocalState })

  const value = useMemo<AvanaSessions>(
    () => ({
      walletId: avana.walletId,
      walletAddress: avana.walletAddress,
      sandboxMode: avana.sandboxMode,
      borrow: visibleBorrow,
      multiply: visibleMultiply,
      lend: visibleLend,
      rewards: visibleRewards,
      swap: visibleSwap,
      umbrella: visibleUmbrella,
    }),
    [
      avana.walletId,
      avana.walletAddress,
      avana.sandboxMode,
      visibleBorrow,
      visibleMultiply,
      visibleLend,
      visibleRewards,
      visibleSwap,
      visibleUmbrella,
    ],
  )
  const identity = useMemo<AvanaIdentity>(
    () => ({
      walletId: avana.walletId,
      walletAddress: avana.walletAddress,
      sandboxMode: avana.sandboxMode,
    }),
    [avana.walletId, avana.walletAddress, avana.sandboxMode],
  )
  // A new session state reaches the page in a background render: drawing every row that reads it never blocks a tap.
  const shown = useDeferredValue(
    useMemo(
      () => ({ value, identity, visibleBorrow, visibleMultiply, visibleLend, visibleRewards, visibleSwap, visibleUmbrella }),
      [value, identity, visibleBorrow, visibleMultiply, visibleLend, visibleRewards, visibleSwap, visibleUmbrella],
    ),
  )

  return (
    <AvanaSessionsContext.Provider value={shown.value}>
      <AvanaIdentityContext.Provider value={shown.identity}>
        <BorrowSessionContext.Provider value={shown.visibleBorrow}>
          <MultiplySessionContext.Provider value={shown.visibleMultiply}>
            <LendSessionContext.Provider value={shown.visibleLend}>
              <RewardsSessionContext.Provider value={shown.visibleRewards}>
                <SwapSessionContext.Provider value={shown.visibleSwap}>
                  <UmbrellaSessionContext.Provider value={shown.visibleUmbrella}>{children}</UmbrellaSessionContext.Provider>
                </SwapSessionContext.Provider>
              </RewardsSessionContext.Provider>
            </LendSessionContext.Provider>
          </MultiplySessionContext.Provider>
        </BorrowSessionContext.Provider>
      </AvanaIdentityContext.Provider>
    </AvanaSessionsContext.Provider>
  )
}

export {
  useAvanaIdentity,
  useAvanaSessions,
  useBorrowSessionContext,
  useBorrowSessionContextOptional,
  useLendSessionContext,
  useMultiplySessionContext,
  useOptionalAvanaSessions,
  useRewardsSessionContext,
  useSwapSessionContext,
  useUmbrellaSessionContext,
} from "./avana-sessions-context"
