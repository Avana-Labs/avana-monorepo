"use client"

import type { LendMarketDetail } from "@/app/lib/lend-detail"
import { LendMarketDetailClient } from "./market-detail-client"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"

/**
 * A signed-out visitor's Borrow and Lend pages sit under the public price tree, which mounts no Convex provider
 * (product-runtime-providers.tsx), while the detail page reads Convex directly (the chain clock, the position chart).
 * This provides one for them; with a provider above (signed in) it adds nothing.
 */
export function LendMarketDetailClientShell({ detail }: { detail: LendMarketDetail }) {
  return (
    <SiweConvexProvider>
      <LendMarketDetailClient detail={detail} />
    </SiweConvexProvider>
  )
}
