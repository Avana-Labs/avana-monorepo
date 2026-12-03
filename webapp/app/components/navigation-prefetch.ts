"use client"

import { useSpeculativeLoading } from "@/app/lib/performance/speculative-loading"

const HEAVY_PRODUCT_ROUTES = new Set(["/borrow", "/lend", "/loop"])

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
