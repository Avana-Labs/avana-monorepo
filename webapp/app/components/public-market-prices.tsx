"use client"

import type { ReactNode } from "react"
import { TokenPricesProvider } from "@/app/lib/prices/token-prices-context"

/** Live public prices for market lists that do not need a wallet session. */
export function PublicMarketPrices({
  children,
  initialTokenPrices,
  deferRealtime,
}: {
  children: ReactNode
  initialTokenPrices?: Record<string, number>
  deferRealtime?: boolean
}) {
  return (
    <TokenPricesProvider initialPrices={initialTokenPrices} publicMarket deferRealtime={deferRealtime}>
      {children}
    </TokenPricesProvider>
  )
}
