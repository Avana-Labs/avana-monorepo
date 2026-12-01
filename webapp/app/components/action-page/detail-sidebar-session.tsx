"use client"

import dynamic from "next/dynamic"
import { useContext, type ReactNode } from "react"
import { useOptionalAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { useMediaQuery } from "@/app/lib/use-media-query"

const ProductSessionRuntime = dynamic(() =>
  import("@/app/components/avana-session-providers").then((mod) => mod.ProductSessionRuntime),
)

/**
 * Guests browse market details on public prices; the desktop sidebar's embedded actions mount
 * their own session here so the page itself never swaps providers or remounts across 1024px.
 */
export function DetailSidebarSession({ children }: { children: ReactNode }) {
  const session = useOptionalAvanaSessions()
  const prices = useContext(TokenPricesContext)
  const isDesktop = useMediaQuery("(min-width: 1024px)", false, true)
  if (session || !isDesktop) return <>{children}</>
  return <ProductSessionRuntime initialTokenPrices={prices}>{children}</ProductSessionRuntime>
}
