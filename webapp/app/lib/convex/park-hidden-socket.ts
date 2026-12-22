import type { ConvexReactClient } from "convex/react"

/** A tab hidden this long closes its Convex socket. */
export const PARK_AFTER_MS = 5 * 60_000
/** A hidden tab that could not close it (a request in flight), or whose sign-in refresh opened it again, looks again. */
const LOOK_AGAIN_MS = 60_000

type SocketManager = { stop?: () => Promise<void>; tryRestart?: () => void }
type Sync = { connectionState(): { hasInflightRequests: boolean }; webSocketManager?: SocketManager }

/**
 * COST: a tab hidden for five minutes closes its Convex socket, and opens it again the moment it shows. Convex counts
 * every open socket as a concurrent session (10,000 on the plan) and runs a hidden tab's subscriptions again at every
 * change, for nobody. The page keeps the values it has; on return the client subscribes again and they update.
 *
 * The client has no public stop and restart, so this calls its socket manager's own `stop()` and `tryRestart()`, the
 * pair its sign-in refresh uses. park-hidden-socket.test.tsx runs them against the installed client; where a later
 * version has neither, a tab just keeps its socket. A client that never connected is not touched, and a tab with a
 * request in flight (a mutation, an Ask AI question being sent) is left open and looked at again a minute later.
 */
export function parkWhileHidden(client: ConvexReactClient): void {
  if (typeof document === "undefined") return
  let timer: ReturnType<typeof setTimeout> | undefined
  let parked = false
  // `client.sync` would open the socket: only a client that already has one is parked.
  const sync = () => (client as unknown as { cachedSync?: Sync }).cachedSync
  const park = () => {
    if (document.visibilityState === "visible") return
    const current = sync()
    const socket = current?.webSocketManager
    if (current && socket?.stop && socket.tryRestart && !current.connectionState().hasInflightRequests) {
      parked = true
      void socket.stop()
    }
    timer = setTimeout(park, LOOK_AGAIN_MS)
  }
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer)
    if (document.visibilityState !== "visible") timer = setTimeout(park, PARK_AFTER_MS)
    else if (parked) {
      parked = false
      sync()?.webSocketManager?.tryRestart?.()
    }
  })
}
