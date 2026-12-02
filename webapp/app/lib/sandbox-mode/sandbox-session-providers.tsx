"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, type ReactNode } from "react"
import { MarketLiquidityProvider } from "@sandbox/app/lib/convex/market-liquidity-provider"
import { ConvexSessionProvider } from "@sandbox/app/lib/avana-session/convex-session-provider"
import {
  useOptionalAvanaSessions as useSandboxSessions,
} from "@sandbox/app/lib/avana-session/avana-sessions-provider"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"
import { useQuery } from "@sandbox/app/lib/sandbox-runtime/react"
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

const noop = () => undefined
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

  const lend = useMemo(() => {
    if (!sandbox) return null
    const session = sandbox.lend as any
    return {
      ...session,
      hydratePositions: noop,
      positionsLoaded: Boolean(session.isHydrated),
      unreadMarkets: NO_UNREAD,
    } as LendSession
  }, [sandbox])

  const borrow = useMemo(() => {
    if (!sandbox) return null
    const session = sandbox.borrow as any
    return {
      ...session,
      hydrateWalletLpBalances: noop,
      hydrateAccountPositions: noop,
      positionsLoaded: Boolean(session.isHydrated),
    } as BorrowSession
  }, [sandbox])

  // The Sandbox quotes its fee in the output token; the app's Swap screen reads it in the input
  // token. Quotes are handed over in the app's terms and handed back unchanged to execute.
  const swap = useMemo(() => {
    if (!sandbox) return null
    const session = sandbox.swap as any
    const toApp = (quote: any) =>
      quote && typeof quote.feeBps === "number" && typeof quote.inputAmount === "number"
        ? { ...quote, feeAmount: (quote.inputAmount * quote.feeBps) / 10_000, sandboxFeeAmount: quote.feeAmount }
        : quote
    const toSandbox = (quote: any) =>
      quote && quote.sandboxFeeAmount !== undefined
        ? (({ sandboxFeeAmount, ...rest }) => ({ ...rest, feeAmount: sandboxFeeAmount }))(quote)
        : quote
    return {
      ...session,
      // The Sandbox fills every swap itself, on every network.
      swapsAvailable: true,
      getQuote: async (request: any) => toApp(await session.getQuote(request)),
      getIndicativeQuote: async (request: any) => toApp(await session.getIndicativeQuote(request)),
      executeSwap: (quote: any, options?: any) => session.executeSwap(toSandbox(quote), options),
    } as SwapSession
  }, [sandbox])

  const value = useMemo<AvanaSessions | null>(
    () =>
      sandbox && lend && borrow && swap
        ? { walletId: SANDBOX_WALLET, walletAddress: SANDBOX_WALLET, borrow, lend, swap, loop }
        : null,
    [sandbox, lend, borrow, swap, loop],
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
                {children}
              </LoopSessionContext.Provider>
            </SwapSessionContext.Provider>
          </LendSessionContext.Provider>
        </BorrowSessionContext.Provider>
      </AvanaIdentityContext.Provider>
    </AvanaSessionsContext.Provider>
  )
}
