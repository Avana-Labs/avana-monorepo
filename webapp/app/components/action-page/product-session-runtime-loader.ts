/**
 * Loads the session a guest's desktop sidebar mounts (ProductSessionRuntime, DetailSidebarSession) once for the tab.
 * Kept apart from the sidebar session so the detail pages' loading shell can start the load without pulling the
 * session's code in: by the time the page replaces the shell, the code is usually there.
 */

/** The width from which the detail pages show their sidebar (`lg`). */
export const DETAIL_SIDEBAR_QUERY = "(min-width: 1024px)"

type SessionProvidersModule = typeof import("@/app/components/avana-session-providers")

let runtime: Promise<SessionProvidersModule> | null = null

export function loadProductSessionRuntime(): Promise<SessionProvidersModule> {
  if (!runtime) {
    const load = import("@/app/components/avana-session-providers")
    runtime = load
    // A failed load is tried again by the next caller.
    load.catch(() => {
      if (runtime === load) runtime = null
    })
  }
  return runtime
}

/** Starts the load where a sidebar shows (desktop widths); phones never mount the sidebar's session. */
export function preloadProductSessionRuntime() {
  // Unit tests render the shell and the page without the session's code.
  if (process.env.NODE_ENV === "test") return
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
  if (!window.matchMedia(DETAIL_SIDEBAR_QUERY).matches) return
  loadProductSessionRuntime().catch(() => undefined)
}
