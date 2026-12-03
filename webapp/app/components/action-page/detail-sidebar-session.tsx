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

// A direct visit starts the load as the page's code runs; a list → detail navigation already did in the loading shell.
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

/** The server does not know the screen: it renders the sidebar without a session, as phones do. */
function readServerDesktop() {
  return false
}

/** Mounts with the session's children: the session has drawn the sidebar. Before paint, so no frame shows neither. */
function SessionDrawn({ onDrawn }: { onDrawn: () => void }) {
  useLayoutEffect(onDrawn, [onDrawn])
  return null
}

/**
 * Guests browse market details on public prices; the desktop sidebar's embedded actions mount
 * their own session here so the page itself never swaps providers or remounts across 1024px.
 *
 * The sidebar is on screen, at its size, from the page's first paint (T3: on a first visit it vanished and dropped in
 * late). Until the session has drawn it, the sidebar shows as it does without one (its tabs and its action card's
 * loading state, the same boxes); the session's copy is built out of sight and takes its place within one frame. The
 * session's code, its mode's session tree and the Sandbox engine all load first, and each drew nothing meanwhile.
 * The screen width is read at once on a client navigation; only a hydration starts from the server's answer.
 */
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
