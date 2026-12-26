"use client"

import dynamic from "next/dynamic"
import { useEffect, useState, useSyncExternalStore } from "react"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { IS_DEV_SHORTCUT_MODE } from "@/app/lib/test-mode"
import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"

/* The unread count behind the bell's dot. The Convex subscription lives in a component loaded after hydration and only for a signed-in wallet, so the header itself stays off the Convex client; it writes the items here. An item counts until the panel has been opened while it showed; the opened ones are kept on this device per wallet, so a refresh does not light the dot again. */
let unread = 0
let owner: string | null = null
let current: readonly string[] = []
let seen = new Set<string>()
const listeners = new Set<() => void>()

const SEEN_KEY = "avana:notifications:seen:v1:"
/** Enough for every item the digest can show at once (it lists at most 8 per section). */
const SEEN_KEEP = 200

function readSeen(wallet: string): Set<string> {
  return safeReadParsed(
    SEEN_KEY + wallet.toLowerCase(),
    (raw) => {
      const ids = JSON.parse(raw) as unknown
      return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [])
    },
    () => new Set<string>(),
  )
}

function publish() {
  const next = current.filter((id) => !seen.has(id)).length
  if (next === unread) return
  unread = next
  for (const listener of listeners) listener()
}

/** The items that need the wallet now (null wallet: none). `listed`: `ids` is the wallet's whole read list, not a loading frame. */
export function setUnreadNotifications(wallet: string | null, ids: readonly string[], listed = false): void {
  if (wallet?.toLowerCase() !== owner) {
    owner = wallet?.toLowerCase() ?? null
    seen = owner ? readSeen(owner) : new Set()
  }
  current = owner ? ids : []
  // An item that left the list is forgotten, so the same alert lights the dot again when it comes back.
  if (owner && listed && [...seen].some((id) => !ids.includes(id))) {
    seen = new Set([...seen].filter((id) => ids.includes(id)))
    safeSetItem(SEEN_KEY + owner, JSON.stringify([...seen]))
  }
  publish()
}

/** The panel showed every current item: the dot goes now and stays gone after a refresh, until a new item comes. */
export function markNotificationsSeen(): void {
  if (!owner || current.every((id) => seen.has(id))) return
  for (const id of current) seen.add(id)
  // The current items first, then the older ones, capped so the list never grows.
  const kept = [...new Set([...current, ...[...seen].filter((id) => !current.includes(id))])].slice(0, SEEN_KEEP)
  seen = new Set(kept)
  safeSetItem(SEEN_KEY + owner, JSON.stringify(kept))
  publish()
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

/** Mounts the unread subscription for the signed-in wallet once the page is idle; resets the count when there is none. */
export function UnreadNotificationsSource() {
  const { authedWallet, isSignedIn } = useSiweAuth()
  const sandbox = useIsSandbox()
  const idle = usePageIdle()
  if (!sandbox && (!hasConvexClient || IS_DEV_SHORTCUT_MODE)) return null
  if (!isSignedIn || !authedWallet || !idle) return null
  return <ConnectedUnreadSource wallet={authedWallet} />
}
