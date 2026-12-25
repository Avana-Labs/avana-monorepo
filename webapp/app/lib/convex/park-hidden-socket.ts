import type { ConvexReactClient } from "convex/react"

/** A tab hidden this long closes its Convex socket. */
export const PARK_AFTER_MS = 5 * 60_000
/** A hidden tab that could not close it (a request in flight), or whose sign-in refresh opened it again, looks again. */
const LOOK_AGAIN_MS = 60_000

type SocketManager = { stop?: () => Promise<void>; tryRestart?: () => void }
type Sync = { connectionState(): { hasInflightRequests: boolean }; webSocketManager?: SocketManager }

/** Convex counts every open socket as a concurrent session (10,000 on the plan) and runs a hidden tab's subscriptions again at every change, for nobody. */
export function parkWhileHidden(client: ConvexReactClient): void {
  if (typeof document === "undefined") return
  let timer: ReturnType<typeof setTimeout> | undefined
  let parked = false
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
