"use client"

import dynamic from "next/dynamic"
import { useEffect, useState, useSyncExternalStore } from "react"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { IS_DEV_SHORTCUT_MODE } from "@/app/lib/test-mode"

/*
 * The unread count behind the bell's dot. The Convex subscription lives in a component loaded after hydration and
 * only for a signed-in wallet, so the header itself stays off the Convex client; it writes the count here.
 */
let unread = 0
const listeners = new Set<() => void>()

export function setUnreadNotifications(count: number): void {
  if (count === unread) return
  unread = count
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useUnreadNotifications(): number {
  return useSyncExternalStore(
    subscribe,
    () => unread,
    () => 0,
  )
}

const ConnectedUnreadSource = dynamic(() => import("./unread-notifications-connected"), { ssr: false })

/** True once the page is idle (or 2 s on, where the browser has no idle callback), so a read never competes with its first load. */
function usePageIdle(): boolean {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    const ready = () => setIdle(true)
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(ready, { timeout: 4000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(ready, 2000)
    return () => window.clearTimeout(id)
  }, [])
  return idle
}

/**
 * Mounts the unread subscription for the signed-in wallet once the page is idle; resets the count when there is none.
 * Its digest read is the drawer's too (use-notification-digest.ts keeps the answer for the tab), so the drawer opens
 * on its numbers. The Sandbox answers in this tab from its engine, so it needs neither a Convex deployment nor a real
 * session (the dev shortcut's wallet has none on a chain).
 */
export function UnreadNotificationsSource() {
  const { authedWallet, isSignedIn } = useSiweAuth()
  const sandbox = useIsSandbox()
  const idle = usePageIdle()
  if (!sandbox && (!hasConvexClient || IS_DEV_SHORTCUT_MODE)) return null
  if (!isSignedIn || !authedWallet || !idle) return null
  return <ConnectedUnreadSource wallet={authedWallet} />
}
