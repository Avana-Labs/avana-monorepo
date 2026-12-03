"use client"

import dynamic from "next/dynamic"
import { useSyncExternalStore } from "react"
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

/**
 * Mounts the unread subscription for the signed-in wallet; resets the count when there is none. The Sandbox answers
 * in this tab from its engine, so it needs neither a Convex deployment nor a real session (the dev shortcut's wallet
 * has none on a chain).
 */
export function UnreadNotificationsSource() {
  const { authedWallet, isSignedIn } = useSiweAuth()
  const sandbox = useIsSandbox()
  if (!sandbox && (!hasConvexClient || IS_DEV_SHORTCUT_MODE)) return null
  if (!isSignedIn || !authedWallet) return null
  return <ConnectedUnreadSource wallet={authedWallet} />
}
