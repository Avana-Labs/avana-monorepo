"use client"

import { useState, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react"
import { AvanaSessionsProvider } from "@/app/lib/avana-session/chain-sessions-provider"
import { ConvexMarketSnapshotHydrators } from "@/app/lib/avana-session/convex-market-snapshot-hydrators"
import { ChainBorrowPositionsHydrator } from "@/app/lib/avana-session/chain-borrow-positions-hydrator"
import { ChainLendPositionsHydrator } from "@/app/lib/avana-session/chain-lend-positions-hydrator"
import { LoopMarketsHydrator } from "@/app/lib/avana-session/loop-markets-hydrator"
import { resolveProductRuntimeScope, withAccountPanelScope } from "@/app/lib/avana-session/product-runtime-scope"
import { useAccountPanelOpen } from "@/app/components/site-chrome/account-panel-slots"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { getSiweConvexClient, SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { useConvexSiweAuth, useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { useOpenGateAuthBootstrap } from "@/app/lib/siwe/use-open-gate-auth-bootstrap"
import { RoutersSync } from "@/app/lib/routers/routers-sync"
import { SwapContractsSync } from "@/app/lib/swap-system/swap-contracts-sync"
import { GUEST_WALLET_ID } from "@/app/lib/data/wallet/profiles"
import { isPlaywrightTestMode, shouldUseOpenGateSession, TEST_MODE_WALLET_ADDRESS } from "@/app/lib/test-mode"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { isNetworkModeDeployed } from "@/app/lib/network-mode/modes"
import { CONVEX_CLIENT_OPTIONS } from "@/app/lib/convex/client-options"
import { QuietQueryBoundary } from "@/app/lib/convex/quiet-query-boundary"

const OFFLINE_CONVEX_URL = "http://127.0.0.1:0"
let offlineOpenGateClient: ConvexReactClient | null = null

function openGateConvexClient(): ConvexReactClient {
  const client = getSiweConvexClient()
  if (client) return client
  offlineOpenGateClient ??= new ConvexReactClient(OFFLINE_CONVEX_URL, CONVEX_CLIENT_OPTIONS)
  return offlineOpenGateClient
}

function OpenGateConvexProvider({ children }: { children: ReactNode }) {
  useOpenGateAuthBootstrap()
  const [client] = useState(openGateConvexClient)
  return (
    <ConvexProviderWithAuth client={client} useAuth={useConvexSiweAuth}>
      {children}
    </ConvexProviderWithAuth>
  )
}

function SessionTree({ walletId, live, children }: { walletId: string; live: boolean; children: ReactNode }) {
  const pathname = usePathname()
  const scope = withAccountPanelScope(resolveProductRuntimeScope(pathname), useAccountPanelOpen())
  return (
    <AvanaSessionsProvider walletId={walletId}>
      {/* Each read on its own: one that fails waits and reads again instead of taking the page down. */}
      {live ? (
        <QuietQueryBoundary>
          <ConvexMarketSnapshotHydrators scope={scope} />
        </QuietQueryBoundary>
      ) : null}
      {live ? (
        <QuietQueryBoundary>
          <ChainBorrowPositionsHydrator walletId={walletId} />
        </QuietQueryBoundary>
      ) : null}
      {live ? (
        <QuietQueryBoundary>
          <ChainLendPositionsHydrator walletId={walletId} />
        </QuietQueryBoundary>
      ) : null}
      {live && scope.loopMarkets ? <LoopMarketsHydrator /> : null}
      {/* Here, not beside the Sandbox's sessions: they bring the CoW and Uniswap code, and the Sandbox fills its own swaps. */}
      <QuietQueryBoundary>
        <SwapContractsSync />
      </QuietQueryBoundary>
      <QuietQueryBoundary>
        <RoutersSync />
      </QuietQueryBoundary>
      {children}
    </AvanaSessionsProvider>
  )
}

/**
 * A chain mode's session tree: Borrow, Lend, Swap and Loop state for the signed-in wallet (the guest id when none),
 * with markets from services/convex and positions from the chain. Its own module, loaded only in a chain mode: it
 * brings viem, the protocol ABIs and the chain readers, which a Sandbox page never runs (they
 * were most of a Sandbox first visit's extra script).
 */
export function ChainSessionProviders({ walletId, children }: { walletId?: string; children: ReactNode }) {
  const { authedWallet, isSignedIn } = useSiweAuth()
  const mode = useNetworkMode()
  const live = hasConvexClient && (!mode || isNetworkModeDeployed(mode))
  if (isPlaywrightTestMode() || shouldUseOpenGateSession()) {
    return (
      <OpenGateConvexProvider>
        <SessionTree walletId={TEST_MODE_WALLET_ADDRESS} live={live}>
          {children}
        </SessionTree>
      </OpenGateConvexProvider>
    )
  }
  const sessionWallet = walletId ?? (isSignedIn && authedWallet ? authedWallet : GUEST_WALLET_ID)
  return (
    <SiweConvexProvider>
      <SessionTree walletId={sessionWallet} live={live}>
        {children}
      </SessionTree>
    </SiweConvexProvider>
  )
}
