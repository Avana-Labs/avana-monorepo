"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useDeferredValue, useMemo, type ReactNode } from "react"
import { MarketLiquidityProvider } from "@sandbox/app/lib/convex/market-liquidity-provider"
import { ConvexSessionProvider } from "@sandbox/app/lib/avana-session/convex-session-provider"
import {
  useOptionalAvanaSessions as useSandboxSessions,
} from "@sandbox/app/lib/avana-session/avana-sessions-provider"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"
import { useMutation, useQuery } from "@sandbox/app/lib/sandbox-runtime/react"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { api } from "@sandbox/app/lib/sandbox-engine/_generated/api"
import {
  AvanaIdentityContext,
  AvanaSessionsContext,
  BorrowSessionContext,
  LendSessionContext,
  LoopSessionContext,
  SwapSessionContext,
} from "@/app/lib/avana-session/avana-sessions-context"
import type {
  AvanaIdentity,
  AvanaSessions,
  BorrowSession,
  LendSession,
  SwapSession,
} from "@/app/lib/avana-session/avana-sessions-provider"
import { useLoopSession } from "@/app/lib/loop-system/use-loop-session"
import { setActionLinkScope } from "@/app/lib/action-system/action-links"
import { useSandboxLoopAdapter, type SandboxPriceRow } from "./loop-adapter"
import { SandboxLoopMarketsHydrator } from "./loop-markets-hydrator"
import { sandboxSwapCalls, sandboxSwapFlags } from "./swap-bridge"

const noop = () => undefined
const SandboxNetValuePublisher = preloadedComponent<{ walletId: string }>(
  () => import("@/app/portfolio-2/use-net-value").then((module) => module.SandboxNetValuePublisher),
  () => null,
)
const NO_UNREAD: readonly string[] = []

/** The Sandbox sessions carry the app sessions' fields; the chain-only ones (position refreshes) are no-ops here, and positions count as loaded once the Sandbox wallet is hydrated. */
export function SandboxSessionProviders({ children }: { children: ReactNode }) {
  return (
    <MarketLiquidityProvider live>
      <ConvexSessionProvider walletId={SANDBOX_WALLET}>
        <SandboxContextBridge>{children}</SandboxContextBridge>
      </ConvexSessionProvider>
    </MarketLiquidityProvider>
  )
}

function SandboxContextBridge({ children }: { children: ReactNode }) {
  const sandbox = useSandboxSessions()
  // Loop values positions and actions at the engine's oracle price, the price its ledger checks them against.
  const prices = useQuery(api.prices.getPrices, {}) as SandboxPriceRow[] | undefined
  const loopAdapter = useSandboxLoopAdapter((sandbox?.multiply as any) ?? null, prices)
  const loop = useLoopSession({ walletId: SANDBOX_WALLET, adapter: loopAdapter })

  // Each session is handed on by itself: a swap or an Umbrella change must not redraw what reads Borrow or Lend.
  const lendSession = sandbox?.lend as any
  const borrowSession = sandbox?.borrow as any
  const swapSession = sandbox?.swap as any

  const lend = useMemo(() => {
    const session = lendSession
    if (!session) return null
    return {
      ...session,
      hydratePositions: noop,
      positionsLoaded: Boolean(session.isHydrated),
      unreadMarkets: NO_UNREAD,
    } as LendSession
  }, [lendSession])

  const recordLpMint = useMutation(api.sandbox.transactions.recordLpMint)
  const borrow = useMemo(() => {
    const session = borrowSession
    if (!session) return null
    return {
      ...session,
      hydrateWalletLpBalances: noop,
      hydrateAccountPositions: noop,
      positionsLoaded: Boolean(session.isHydrated),
      getLp: (marketId: string) =>
        recordLpMint({ wallet: SANDBOX_WALLET, intentId: `lp-${crypto.randomUUID()}`, marketSlug: marketId }),
    } as BorrowSession
  }, [borrowSession, recordLpMint])

  const swap = useMemo(() => {
    const session = swapSession
    if (!session) return null
    return {
      ...session,
      ...sandboxSwapFlags(session),
      ...sandboxSwapCalls(session),
    } as SwapSession
  }, [swapSession])

  const value = useMemo<AvanaSessions | null>(
    () =>
      lend && borrow && swap
        ? { walletId: SANDBOX_WALLET, walletAddress: SANDBOX_WALLET, borrow, lend, swap, loop }
        : null,
    [lend, borrow, swap, loop],
  )
  const identity = useMemo<AvanaIdentity>(() => ({ walletId: SANDBOX_WALLET, walletAddress: SANDBOX_WALLET }), [])
  // Before the pages under it write their action links: each link is the Sandbox wallet's.
  setActionLinkScope(`sandbox:${SANDBOX_WALLET}`)
  // A new session state reaches the page in a background render: drawing every row that reads it never blocks a tap.
  const shown = useDeferredValue(useMemo(() => ({ value, borrow, lend, swap, loop }), [value, borrow, lend, swap, loop]))

  if (!shown.value || !shown.lend || !shown.borrow || !shown.swap) return null
  return (
    <AvanaSessionsContext.Provider value={shown.value}>
      <AvanaIdentityContext.Provider value={identity}>
        <BorrowSessionContext.Provider value={shown.borrow}>
          <LendSessionContext.Provider value={shown.lend}>
            <SwapSessionContext.Provider value={shown.swap}>
              <LoopSessionContext.Provider value={shown.loop}>
                <SandboxLoopMarketsHydrator />
                <SandboxNetValuePublisher walletId={SANDBOX_WALLET} />
                {children}
              </LoopSessionContext.Provider>
            </SwapSessionContext.Provider>
          </LendSessionContext.Provider>
        </BorrowSessionContext.Provider>
      </AvanaIdentityContext.Provider>
    </AvanaSessionsContext.Provider>
  )
}
