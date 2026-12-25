"use client"

import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import { useOptionalAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import {
  DETAIL_SIDEBAR_QUERY,
  loadProductSessionRuntime,
  preloadProductSessionRuntime,
} from "@/app/components/action-page/product-session-runtime-loader"

// React.lazy, not next/dynamic: the module is also imported statically elsewhere, and Turbopack's loadable manifest
// for next/dynamic listed chunks it never emitted, so every detail page preloaded missing files (404s).
const ProductSessionRuntime = lazy(() =>
  loadProductSessionRuntime().then((mod) => ({ default: mod.ProductSessionRuntime })),
)

preloadProductSessionRuntime()

function subscribeDesktop(onChange: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined
  const query = window.matchMedia(DETAIL_SIDEBAR_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

function readDesktop() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(DETAIL_SIDEBAR_QUERY).matches
    : false
}

function readServerDesktop() {
  return false
}

function SessionDrawn({ onDrawn }: { onDrawn: () => void }) {
  useLayoutEffect(onDrawn, [onDrawn])
  return null
}

/** Guests browse market details on public prices; the desktop sidebar's embedded actions mount their own session here so the page itself never swaps providers or remounts across 1024px. */
export function DetailSidebarSession({ children }: { children: ReactNode }) {
  const session = useOptionalAvanaSessions()
  const prices = useContext(TokenPricesContext)
  const isDesktop = useSyncExternalStore(subscribeDesktop, readDesktop, readServerDesktop)
  const needsSession = !session && isDesktop
  const [drawn, setDrawn] = useState(false)
  if (!needsSession && drawn) setDrawn(false)
  const markDrawn = useCallback(() => setDrawn(true), [])
  // The first child stays the sidebar without a session in every state before the swap, so it is never re-mounted.
  return (
    <>
      {needsSession && drawn ? null : children}
      {needsSession ? (
        <div style={drawn ? { display: "contents" } : { display: "none" }} data-sidebar-session={drawn ? "drawn" : "loading"}>
          <Suspense fallback={null}>
            <ProductSessionRuntime initialTokenPrices={prices}>
              <SessionDrawn onDrawn={markDrawn} />
              {children}
            </ProductSessionRuntime>
          </Suspense>
        </div>
      ) : null}
    </>
  )
}
