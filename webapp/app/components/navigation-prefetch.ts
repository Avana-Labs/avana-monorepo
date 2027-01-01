"use client"

import { useOptionalRouter } from "@/app/lib/navigation/use-optional-router"
import { useSpeculativeLoading } from "@/app/lib/performance/speculative-loading"

/** Intent prefetch for a link whose viewport prefetch is off: a hover, focus or touch fetches the whole page, its data included, 100-300ms before the click lands. One request per intent, never for links merely on screen. */
export function useIntentPrefetch() {
  const router = useOptionalRouter()
  return (href: string) => {
    const start = () => {
      router?.prefetch(href, { kind: "full" })
      // The page's code too: a row pressed soon after the list opened waited for it to download and run.
      void import("./warm-code").then(({ loadPageCode }) => loadPageCode(href)).catch(() => undefined)
    }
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
