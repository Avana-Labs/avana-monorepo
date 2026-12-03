"use client"

import dynamic from "next/dynamic"
import { useSyncExternalStore } from "react"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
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

/** Mounts the unread subscription for the signed-in wallet; resets the count when there is none. */
export function UnreadNotificationsSource() {
  const { authedWallet, isSignedIn } = useSiweAuth()
  if (!hasConvexClient || IS_DEV_SHORTCUT_MODE || !isSignedIn || !authedWallet) return null
  return <ConnectedUnreadSource wallet={authedWallet} />
}
