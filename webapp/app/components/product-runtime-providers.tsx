"use client"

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
import { readActionAddress } from "@/app/lib/action-system/action-words"
import { useOnActionPage } from "@/app/lib/action-system/use-on-action-page"

// React.lazy, not next/dynamic: a server-rendered dynamic() writes a `<link rel="preload">` for every file its manifest lists for the import, and the list held files the page never ran.
const ProductSessionRuntime = lazy(() =>
  loadProductSessionRuntime().then((mod) => ({ default: mod.ProductSessionRuntime })),
)
const PublicMarketPrices = lazy(() =>
  import("@/app/components/public-market-prices").then((mod) => ({ default: mod.PublicMarketPrices })),
)

const PRODUCT_RUNTIME_ROUTES = [
  "/actions",
  "/borrow",
  "/earn",
  "/leverage",
  "/portfolio",
  "/rewards",
  "/ask",
  "/activity",
]

let canonicalSeeded = false

/** Until the realtime feed loads, non-reactive readers would otherwise read the bundled fixture prices (in Sandbox mode a position showed at a months-old price on first paint). */
function seedCanonicalPrices(prices: Record<string, number> | undefined) {
  if (canonicalSeeded || typeof window === "undefined" || !prices || Object.keys(prices).length === 0) return
  canonicalSeeded = true
  setCanonicalPrices(prices)
}

function isUnder(pathname: string, routes: readonly string[]) {
  return routes.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

function needsProductRuntime(pathname: string) {
  // The guest home workspace starts with an oracle preview.
  return isUnder(pathname, PRODUCT_RUNTIME_ROUTES)
}

const GUEST_VIEW_ROUTES = ["/borrow", "/earn", "/ask"]

/** Whether the page this tab opened on (its path and query) mounts the session whoever the visitor is: every Sandbox page (its visitor is always signed in), and in a chain mode the product routes with no guest view. */
export function mountsSessionAtOnce(href: string, sandbox: boolean) {
  const pathname = href.split(/[?#]/)[0]!
  // An action at its market page's address (`?action=deposit`) is no guest view, as /actions/deposit was not.
  return sandbox || (needsProductRuntime(pathname) && (!isUnder(pathname, GUEST_VIEW_ROUTES) || readActionAddress(href) !== null))
}

// The session's code starts loading as this module runs, ahead of hydration reaching the session: the preloads next/dynamic wrote did this from the HTML.
if (typeof window !== "undefined") {
  const sandbox = currentNetworkMode() === "sandbox"
  if (mountsSessionAtOnce(`${window.location.pathname}${window.location.search}`, sandbox)) startProductSessionRuntime(sandbox)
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
  const actionPage = useOnActionPage()
  const isMarketRoute = isUnder(pathname, ["/borrow", "/earn"]) && !actionPage
  if (!isSignedIn && !shouldUseOpenGateSession() && isMarketRoute) {
    return (
      <PublicMarketPrices
        initialTokenPrices={initialTokenPrices}
        deferRealtime={pathname !== "/borrow" && pathname !== "/earn"}
      >
        {children}
      </PublicMarketPrices>
    )
  }

  // Guest `/ask` owns a dedicated Convex auth boundary (SIWE or limited guest JWT).
  if ((pathname === "/ask" || pathname.startsWith("/ask/")) && !isSignedIn) {
    return (
      <TokenPricesProvider initialPrices={initialTokenPrices} realtime={false}>
        {children}
      </TokenPricesProvider>
    )
  }

  if (!isSignedIn && !needsProductRuntime(pathname) && !(pathname === "/" && shouldUseOpenGateSession())) {
    // No Convex session is mounted on this branch (guest home or a route like `/support-center`), so realtime={false} avoids lazy-loading convex/react for a subscription that would only throw for lack of a provider and fall back to this same seed.
    return (
      <TokenPricesProvider initialPrices={initialTokenPrices} realtime={false}>
        {children}
      </TokenPricesProvider>
    )
  }

  return <ProductSessionRuntime initialTokenPrices={initialTokenPrices}>{children}</ProductSessionRuntime>
}
