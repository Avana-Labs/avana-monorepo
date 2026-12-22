"use client"

import dynamic from "next/dynamic"
import { usePathname } from "next/navigation"
import { lazy, type ReactNode } from "react"
import {
  loadProductSessionRuntime,
  startProductSessionRuntime,
} from "@/app/components/action-page/product-session-runtime-loader"
import { currentNetworkMode } from "@/app/lib/network-mode/client"
import { TokenPricesProvider } from "@/app/lib/prices/token-prices-context"
import { setCanonicalPrices } from "@/app/lib/prices/canonical"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { shouldUseOpenGateSession } from "@/app/lib/test-mode"

// React.lazy, not next/dynamic: a server-rendered dynamic() writes a `<link rel="preload">` for every file its manifest
// lists for the import, and the list held files the page never ran. On a Sandbox market page 15 script preloads came
// from the session, 3 of them (114 KB, about 36 KB sent) downloaded and never run (22 Dec 2026). A lazy import renders
// on the server and hydrates in place the same way, and loads only the files the page lacks.
const ProductSessionRuntime = lazy(() =>
  loadProductSessionRuntime().then((mod) => ({ default: mod.ProductSessionRuntime })),
)
const PublicMarketPrices = dynamic(() =>
  import("@/app/components/public-market-prices").then((mod) => mod.PublicMarketPrices),
)

// `/transactions`: the receipt page reads the Sandbox engine and the swap session in Sandbox.
const PRODUCT_RUNTIME_ROUTES = [
  "/actions",
  "/borrow",
  "/lend",
  // A Hub asset's page (Earn's detail page).
  "/hub",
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

function isUnder(pathname: string, routes: readonly string[]) {
  return routes.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

function needsProductRuntime(pathname: string) {
  // The guest home workspace starts with an oracle preview. Signed-in visitors
  // and product routes still need the session runtime below.
  return isUnder(pathname, PRODUCT_RUNTIME_ROUTES)
}

/** Routes where a chain-mode guest gets a lighter tree than the session (the two guest branches below). */
const GUEST_VIEW_ROUTES = ["/borrow", "/lend", "/hub", "/ask"]

/**
 * Whether the page this tab opened on mounts the session whoever the visitor is: every Sandbox page (its visitor is
 * always signed in), and in a chain mode the product routes with no guest view.
 */
export function mountsSessionAtOnce(pathname: string, sandbox: boolean) {
  return sandbox || (needsProductRuntime(pathname) && !isUnder(pathname, GUEST_VIEW_ROUTES))
}

// The session's code starts loading as this module runs, ahead of hydration reaching the session: the preloads
// next/dynamic wrote did this from the HTML.
if (typeof window !== "undefined") {
  const sandbox = currentNetworkMode() === "sandbox"
  if (mountsSessionAtOnce(window.location.pathname, sandbox)) startProductSessionRuntime(sandbox)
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
  const isMarketRoute = isUnder(pathname, ["/borrow", "/lend", "/hub"])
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
