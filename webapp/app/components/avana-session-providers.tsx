"use client"

import { useState, type ReactNode } from "react"
import dynamic from "next/dynamic"
import { usePathname } from "next/navigation"
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react"
import { AvanaSessionsProvider } from "@/app/lib/avana-session/avana-sessions-provider"
import { ConvexMarketSnapshotHydrators } from "@/app/lib/avana-session/convex-market-snapshot-hydrators"
import { ChainBorrowPositionsHydrator } from "@/app/lib/avana-session/chain-borrow-positions-hydrator"
import { ChainLendPositionsHydrator } from "@/app/lib/avana-session/chain-lend-positions-hydrator"
import { LoopMarketsHydrator } from "@/app/lib/avana-session/loop-markets-hydrator"
import { resolveProductRuntimeScope } from "@/app/lib/avana-session/product-runtime-scope"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { getSiweConvexClient, SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { useConvexSiweAuth, useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { useOpenGateAuthBootstrap } from "@/app/lib/siwe/use-open-gate-auth-bootstrap"
import { GUEST_WALLET_ID } from "@/app/lib/data/wallet/profiles"
import { isPlaywrightTestMode, shouldUseOpenGateSession, TEST_MODE_WALLET_ADDRESS } from "@/app/lib/test-mode"
import { PreferencesProfileSync } from "@/app/components/preferences-profile-sync"
import { FrontendFeeRulesSync } from "@/app/lib/fees/front-end-fee-sync"
import { ReferralAttributionSync } from "@/app/lib/rewards/referral-attribution-sync"
import { SwapContractsSync } from "@/app/lib/swap-system/swap-contracts-sync"
import { RoutersSync } from "@/app/lib/routers/routers-sync"
import { TokenPricesProvider } from "@/app/lib/prices/token-prices-context"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { isNetworkModeDeployed } from "@/app/lib/network-mode/modes"
// Split out of the chain modes' bundle: it brings the Sandbox's sessions and engines (about 75 KiB gzip that a
// chain-mode page never ran, QA F-046). Server-rendered in the same pass as the page, so a Sandbox page hydrates the
// same tree in place once the chunk arrives; a switch to Sandbox loads it ahead (`use-switch-network-mode.ts`).
const SandboxSessionProviders = dynamic(() =>
  import("@/app/lib/sandbox-mode/sandbox-session-providers").then((mod) => mod.SandboxSessionProviders),
)

// Dev open-gate / Playwright: a Convex client is always mounted so queries resolve to "loading"
// instead of throwing when no deployment URL is configured (CI, Lighthouse).
const OFFLINE_CONVEX_URL = "http://127.0.0.1:0"
let offlineOpenGateClient: ConvexReactClient | null = null

/** The page mode's client (read per mount: a network switch mounts this tree again for its mode). */
function openGateConvexClient(): ConvexReactClient {
  const client = getSiweConvexClient()
  if (client) return client
  offlineOpenGateClient ??= new ConvexReactClient(OFFLINE_CONVEX_URL)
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
  const scope = resolveProductRuntimeScope(pathname)
  return (
    <AvanaSessionsProvider walletId={walletId}>
      {live ? <ConvexMarketSnapshotHydrators scope={scope} /> : null}
      {live ? <ChainBorrowPositionsHydrator walletId={walletId} /> : null}
      {live ? <ChainLendPositionsHydrator walletId={walletId} /> : null}
      {live && scope.loopMarkets ? <LoopMarketsHydrator walletId={walletId} /> : null}
      {children}
    </AvanaSessionsProvider>
  )
}

/**
 * Product-route session tree: Borrow, Lend and Swap state for the connected wallet (the guest id
 * when none), with markets from services/convex. No page waits for a sign-in.
 */
export function AvanaSessionProviders({ walletId, children }: { walletId?: string; children: ReactNode }) {
  const { authedWallet, isSignedIn } = useSiweAuth()
  const mode = useNetworkMode()
  if (mode === "sandbox") {
    // Sandbox: the tab's simulated wallet and engine (no Convex deployment, wallet or chain reads).
    return (
      <SiweConvexProvider>
        <SandboxSessionProviders>{children}</SandboxSessionProviders>
      </SiweConvexProvider>
    )
  }
  // A chain mode this build has no deployment for: sessions stay empty (read-only).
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

/** Keeps signed-in product synchronizers out of the guest layout bundle. */
export function ProductSessionRuntime({
  children,
  initialTokenPrices,
}: {
  children: ReactNode
  initialTokenPrices?: Record<string, number>
}) {
  return (
    <AvanaSessionProviders>
      <PreferencesProfileSync />
      <FrontendFeeRulesSync />
      <ReferralAttributionSync />
      <SwapContractsSync />
      <RoutersSync />
      <TokenPricesProvider initialPrices={initialTokenPrices}>{children}</TokenPricesProvider>
    </AvanaSessionProviders>
  )
}
