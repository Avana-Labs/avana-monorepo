"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, type ReactNode } from "react"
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
import { useSandboxLoopAdapter, type SandboxPriceRow } from "./loop-adapter"
import { SandboxLoopMarketsHydrator } from "./loop-markets-hydrator"
import { sandboxSwapCalls } from "./swap-bridge"

const noop = () => undefined
/**
 * Draws nothing: it hands the account sheet its net value, which says "loading" until then. It reads through the whole
 * dashboard, so it comes once the page has loaded, not with every Sandbox page's first script.
 */
const SandboxNetValuePublisher = preloadedComponent<{ walletId: string }>(
  () => import("@/app/portfolio-2/use-net-value").then((module) => module.SandboxNetValuePublisher),
  () => null,
)
const NO_UNREAD: readonly string[] = []

/**
 * The Sandbox's product sessions for the app's screens.
 *
 * Borrow, Lend and Swap run on the Sandbox's own sessions (the same state, simulations and
 * receipts as the Sandbox engine), mounted for the tab's simulated wallet and backed by the
 * in-tab engine. Their values are handed to the app's session contexts, so every screen renders
 * them through its one implementation. The Sandbox sessions carry the app sessions' fields;
 * the chain-only ones (position refreshes) are no-ops here, and positions count as loaded once the
 * Sandbox wallet is hydrated.
 *
 * Loop is the app's Loop session with a Sandbox adapter: markets from the Sandbox's multiply
 * catalog, simulated Loop, Deleverage and Close through the Sandbox's multiply engine.
 */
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

  // C44: the Pledge card's "Get LP" turns the Sandbox wallet's tokens into the pool's LP (the engine's recordLpMint).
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

  // The app's swap forms ask on this network's chain and read fees in the input token: `sandboxSwapCalls` hands the
  // Sandbox's quotes over in those terms.
  const swap = useMemo(() => {
    const session = swapSession
    if (!session) return null
    return {
      ...session,
      // The Sandbox fills every swap itself, on every network.
      swapsAvailable: true,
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

  if (!value || !lend || !borrow || !swap) return null
  return (
    <AvanaSessionsContext.Provider value={value}>
      <AvanaIdentityContext.Provider value={identity}>
        <BorrowSessionContext.Provider value={borrow}>
          <LendSessionContext.Provider value={lend}>
            <SwapSessionContext.Provider value={swap}>
              <LoopSessionContext.Provider value={loop}>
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
