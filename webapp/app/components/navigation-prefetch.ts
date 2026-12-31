"use client"

import { useOptionalRouter } from "@/app/lib/navigation/use-optional-router"
import { useSpeculativeLoading } from "@/app/lib/performance/speculative-loading"

/** Intent prefetch for a link whose viewport prefetch is off: a hover, focus or touch fetches the whole page, its data included, 100-300ms before the click lands. One request per intent, never for links merely on screen. */
export function useIntentPrefetch() {
  const router = useOptionalRouter()
  return (href: string) => {
    const start = () => router?.prefetch(href, { kind: "full" })
    return { onPointerEnter: start, onFocus: start, onTouchStart: start }
  }
}

const HEAVY_PRODUCT_ROUTES = new Set(["/borrow", "/earn", "/leverage"])

/** Avoid eager RSC/Convex hydration for product catalogs. */
export function shouldPrefetchNavigation(href: string, isSignedIn: boolean) {
  return isSignedIn && !HEAVY_PRODUCT_ROUTES.has(href)
}

export function useNavigationPrefetch(isSignedIn: boolean) {
  const allowed = useSpeculativeLoading()
  return (href: string): "auto" | false => (allowed && shouldPrefetchNavigation(href, isSignedIn) ? "auto" : false)
}
