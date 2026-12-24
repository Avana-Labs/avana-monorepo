"use client"

import { lazy, type ReactNode } from "react"
import {
  loadChainSessionProviders,
  loadSandboxSessionProviders,
} from "@/app/components/action-page/product-session-runtime-loader"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { PreferencesProfileSync } from "@/app/components/preferences-profile-sync"
import { FrontendFeeRulesSync } from "@/app/lib/fees/front-end-fee-sync"
import { ReferralAttributionSync } from "@/app/lib/rewards/referral-attribution-sync"
import { TokenPricesProvider } from "@/app/lib/prices/token-prices-context"
import { useNetworkMode } from "@/app/lib/network-mode/client"
// Each mode's tree is its own chunk, server-rendered in the same pass as the page, so a page hydrates the same tree in
// place once its chunk arrives; a switch loads the other mode's ahead (`use-switch-network-mode.ts`).
// Sandbox: the Sandbox's sessions and engines (about 75 KiB gzip that a chain-mode page never ran, QA F-046).
// React.lazy, not next/dynamic: a server-rendered dynamic() writes a preload for every file its manifest lists, and on
// a Sandbox page that list held files the page never ran (`product-runtime-providers.tsx`). It renders on the server
// and hydrates in place the same way; the layout starts its load as the page's code runs.
const SandboxSessionProviders = lazy(() =>
  loadSandboxSessionProviders().then((mod) => ({ default: mod.SandboxSessionProviders })),
)
// A chain mode: the chain sessions, viem, the protocol ABIs and the chain readers, which a Sandbox page never runs.
// Statically imported here, they loaded on every Sandbox page, the landing included (QA window, 2 Dec 2026). React.lazy
// too, for the same reason as the Sandbox's: no server-written preloads of files the page never runs ("preloaded using
// link preload but not used", QA 23 Dec); the layout starts its load with the session's (`startProductSessionRuntime`).
const ChainSessionProviders = lazy(() =>
  loadChainSessionProviders().then((mod) => ({ default: mod.ChainSessionProviders })),
)

/**
 * Product-route session tree: Borrow, Lend and Swap state for the connected wallet (the guest id
 * when none), with markets from services/convex. No page waits for a sign-in.
 */
export function AvanaSessionProviders({ walletId, children }: { walletId?: string; children: ReactNode }) {
  const mode = useNetworkMode()
  if (mode === "sandbox") {
    // Sandbox: the tab's simulated wallet and engine (no Convex deployment, wallet or chain reads).
    return (
      <SiweConvexProvider>
        <SandboxSessionProviders>{children}</SandboxSessionProviders>
      </SiweConvexProvider>
    )
  }
  return <ChainSessionProviders walletId={walletId}>{children}</ChainSessionProviders>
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
      <TokenPricesProvider initialPrices={initialTokenPrices}>{children}</TokenPricesProvider>
    </AvanaSessionProviders>
  )
}
