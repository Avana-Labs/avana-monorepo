"use client"

import dynamic from "next/dynamic"
import { usePathname } from "next/navigation"
import type { ReactNode } from "react"
import { TokenPricesProvider } from "@/app/lib/prices/token-prices-context"
import { setCanonicalPrices } from "@/app/lib/prices/canonical"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { shouldUseOpenGateSession } from "@/app/lib/test-mode"

const ProductSessionRuntime = dynamic(() =>
  import("@/app/components/avana-session-providers").then((mod) => mod.ProductSessionRuntime),
)
const PublicMarketPrices = dynamic(() =>
  import("@/app/components/public-market-prices").then((mod) => mod.PublicMarketPrices),
)

// `/transactions`: the receipt page reads the Sandbox engine and the swap session in Sandbox.
const PRODUCT_RUNTIME_ROUTES = [
  "/actions",
  "/borrow",
  "/lend",
  "/loop",
  "/swap",
  "/portfolio",
  // The old Portfolio address, rewritten to /portfolio (next.config.mjs): the page keeps this pathname.
  "/dashboard",
  "/rewards",
  "/ask",
  "/transactions",
]

/** Whether this tab's canonical store already took the server's prices. */
let canonicalSeeded = false

/**
 * Puts the server's prices in the shared canonical store on the first client render, before anything values a
 * position. Until the realtime feed loads, non-reactive readers would otherwise read the bundled fixture prices
 * (in Sandbox mode a position showed at a months-old price on first paint).
 */
function seedCanonicalPrices(prices: Record<string, number> | undefined) {
  if (canonicalSeeded || typeof window === "undefined" || !prices || Object.keys(prices).length === 0) return
  canonicalSeeded = true
  setCanonicalPrices(prices)
}

function needsProductRuntime(pathname: string) {
  // The guest home workspace starts with an oracle preview. Signed-in visitors
  // and product routes still need the session runtime below.
  return PRODUCT_RUNTIME_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

export function ProductRuntimeProviders({
  children,
  initialTokenPrices,
}: {
  children: ReactNode
  initialTokenPrices?: Record<string, number>
}) {
  seedCanonicalPrices(initialTokenPrices)
  const pathname = usePathname()
  const { isSignedIn } = useSiweAuth()
  const isMarketRoute = ["/borrow", "/lend"].some((route) => pathname === route || pathname.startsWith(`${route}/`))
  if (!isSignedIn && !shouldUseOpenGateSession() && isMarketRoute) {
    return (
      <PublicMarketPrices
        initialTokenPrices={initialTokenPrices}
        deferRealtime={pathname !== "/borrow" && pathname !== "/lend"}
      >
        {children}
      </PublicMarketPrices>
    )
  }

  // Guest `/ask` owns a dedicated Convex auth boundary (SIWE or limited guest JWT).
  // Signed-in users keep the normal product runtime mounted under Ask so closing it
  // does not remount AvanaSessionProviders and flash a blank screen.
  if ((pathname === "/ask" || pathname.startsWith("/ask/")) && !isSignedIn) {
    return (
      <TokenPricesProvider initialPrices={initialTokenPrices} realtime={false}>
        {children}
      </TokenPricesProvider>
    )
  }

  if (!isSignedIn && !needsProductRuntime(pathname) && !(pathname === "/" && shouldUseOpenGateSession())) {
    // Still provide the server-seeded prices so any price consumer rendered outside the product
    // runtime resolves live values instead of the fixture. No Convex session is mounted on this
    // branch (guest home or a route like `/support-center`), so realtime={false} avoids lazy-loading
    // convex/react for a subscription that would only throw for lack of a provider and fall back
    // to this same seed. Mirrors the guest `/ask` branch above.
    return (
      <TokenPricesProvider initialPrices={initialTokenPrices} realtime={false}>
        {children}
      </TokenPricesProvider>
    )
  }

  return <ProductSessionRuntime initialTokenPrices={initialTokenPrices}>{children}</ProductSessionRuntime>
}
