"use client"

import type { ReactNode } from "react"
import { SiweConvexProvider } from "@/app/lib/convex/siwe-convex-provider"
import { TokenPricesProvider } from "@/app/lib/prices/token-prices-context"

/** Live public prices for market lists that do not need a wallet session. */
export function PublicMarketPrices({
  children,
  initialTokenPrices,
}: {
  children: ReactNode
  initialTokenPrices?: Record<string, number>
}) {
  return (
    <SiweConvexProvider>
      <TokenPricesProvider initialPrices={initialTokenPrices}>{children}</TokenPricesProvider>
    </SiweConvexProvider>
  )
}
