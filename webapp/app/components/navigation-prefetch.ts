"use client"

import { useOptionalRouter } from "@/app/lib/navigation/use-optional-router"
import { useSpeculativeLoading } from "@/app/lib/performance/speculative-loading"

/**
 * Intent prefetch for a link whose viewport prefetch is off: a hover, focus or touch fetches the whole page, its data
 * included, 100-300ms before the click lands. One request per intent, never for links merely on screen.
 */
export function useIntentPrefetch() {
  const router = useOptionalRouter()
  return (href: string) => {
    const start = () => router?.prefetch(href, { kind: "full" })
    return { onPointerEnter: start, onFocus: start, onTouchStart: start }
  }
}

const HEAVY_PRODUCT_ROUTES = new Set(["/borrow", "/earn", "/loop"])

/**
 * Avoid eager RSC/Convex hydration for product catalogs. In the App Router `prefetch={false}`
 * also disables hover prefetch, so these routes load on click.
 */
export function shouldPrefetchNavigation(href: string, isSignedIn: boolean) {
  return isSignedIn && !HEAVY_PRODUCT_ROUTES.has(href)
}

/**
 * The `prefetch` of a navigation link: Next's default ("auto") where prefetching is allowed, else none. Not `true`:
 * every page renders per request, so a full prefetch would render the whole page (and its Convex reads) for a link
 * that is only on screen; "auto" prefetches the shell and loads the rest on click.
 */
export function useNavigationPrefetch(isSignedIn: boolean) {
  const allowed = useSpeculativeLoading()
  return (href: string): "auto" | false => (allowed && shouldPrefetchNavigation(href, isSignedIn) ? "auto" : false)
}
