"use client"

import { useCallback, useMemo, useSyncExternalStore } from "react"
import type { OptimisticLocalStore } from "convex/browser"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { sharedMutation } from "@/app/lib/convex/shared-client-query"
import { getSiweConvexClient } from "@/app/lib/convex/siwe-convex-provider"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { SANDBOX_POSITION_ALERTS_KEY } from "@/app/lib/sandbox-session-key"
import {
  positionAlertsOf,
  useAppSettings,
  type AlertSettings,
  type HealthFactorAlert,
  type PositionAlert,
} from "@/app/lib/settings/app-settings"
import { addReadIds, NOTIFICATION_FEED_LIMIT, withLocalReads, type NotificationRow } from "./notification-feed"

/** The backend's cap on ids per `markRead` call. */
const MARK_READ_MAX_IDS = 100

/*
 * Reads made in this tab, per wallet. They show at once, before the backend (or the Sandbox engine) answers, and they
 * hold for the rest of the visit if a call fails. The lasting record is the backend's (or the engine's).
 */
const EMPTY: ReadonlySet<string> = new Set()
const localReads = new Map<string, ReadonlySet<string>>()
const listeners = new Set<() => void>()

function readsFor(wallet: string | null): ReadonlySet<string> {
  return (wallet && localReads.get(wallet.toLowerCase())) || EMPTY
}

function addLocalReads(wallet: string, ids: readonly string[]) {
  localReads.set(wallet.toLowerCase(), addReadIds(readsFor(wallet), ids))
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * The optimistic side of `markRead` on a chain: the wallet's loaded lists show the rows read and the bell's unread
 * count drops by the rows that were unread, until the backend's answer replaces both.
 */
export function markReadOptimistically(store: OptimisticLocalStore, { wallet, ids }: { wallet: string; ids: string[] }) {
  const wanted = new Set(ids)
  const newlyRead = new Set<string>()
  for (const { args, value } of store.getAllQueries(api.wallet.notifications.list)) {
    if (!value || args.wallet !== wallet || !value.some((row) => wanted.has(row.id) && !row.read)) continue
    store.setQuery(
      api.wallet.notifications.list,
      args,
      value.map((row) => {
        if (!wanted.has(row.id) || row.read) return row
        newlyRead.add(row.id)
        return { ...row, read: true }
      }),
    )
  }
  const unread = store.getQuery(api.wallet.notifications.unreadCount, { wallet })
  if (typeof unread === "number" && newlyRead.size > 0) {
    store.setQuery(api.wallet.notifications.unreadCount, { wallet }, Math.max(0, unread - newlyRead.size))
  }
}

/*
 * The Sandbox wallet's per-position alert levels (Things to watch's chips). They are the wallet's, not the device's:
 * kept in this tab's sessionStorage beside the Sandbox session, they end with that wallet (a new tab, a reset). Kept in
 * the device's Settings they outlived it, and every fresh wallet's starter CRV / crvUSD loop read "under your 2.00
 * alert" beside Settings' 1.50 from a level an earlier wallet had set (QA, 23 Dec).
 */
let sandboxPositions: PositionAlert[] | undefined
let sandboxPositionsLoaded = false
const sandboxPositionListeners = new Set<() => void>()

export function getSandboxPositionAlerts(): PositionAlert[] | undefined {
  if (!sandboxPositionsLoaded && typeof window !== "undefined") {
    sandboxPositionsLoaded = true
    try {
      const raw = window.sessionStorage.getItem(SANDBOX_POSITION_ALERTS_KEY)
      sandboxPositions = positionAlertsOf(raw ? JSON.parse(raw) : undefined)
    } catch {
      sandboxPositions = undefined
    }
  }
  return sandboxPositions
}

export function setSandboxPositionAlert(key: string, below: HealthFactorAlert): void {
  const current = getSandboxPositionAlerts() ?? []
  sandboxPositions = positionAlertsOf([...current.filter((p) => p.key !== key), { key, below }])
  try {
    window.sessionStorage.setItem(SANDBOX_POSITION_ALERTS_KEY, JSON.stringify(sandboxPositions ?? []))
  } catch {
    // Storage blocked: the level still applies for the rest of this visit.
  }
  for (const listener of [...sandboxPositionListeners]) listener()
}

function subscribeSandboxPositions(listener: () => void) {
  sandboxPositionListeners.add(listener)
  return () => {
    sandboxPositionListeners.delete(listener)
  }
}

/** Test hook: forget the loaded levels so the next read goes back to sessionStorage. */
export function resetSandboxPositionAlertsForTests(): void {
  sandboxPositions = undefined
  sandboxPositionsLoaded = false
  sandboxPositionListeners.clear()
}

/**
 * Settings → Alerts for the Sandbox engine's feed, which builds the feed on every read and so applies them itself (it
 * takes them as an argument: a change re-reads the feed at once). On a chain the backend reads them from the wallet
 * profile when it writes a notification, and its `list` takes no such argument. In the Sandbox the per-position levels
 * are the Sandbox wallet's own (above), never the device Settings' `positions`.
 */
export function useSandboxAlertArgs(): { alerts?: AlertSettings } {
  const sandbox = useIsSandbox()
  const { alerts } = useAppSettings()
  const positions = useSyncExternalStore(subscribeSandboxPositions, getSandboxPositionAlerts, () => undefined)
  return useMemo(() => {
    if (!sandbox) return {}
    const { positions: _device, ...level } = alerts
    return { alerts: positions ? { ...level, positions } : level }
  }, [alerts, positions, sandbox])
}

export type NotificationFeed = {
  /** The wallet the feed belongs to: the signed-in wallet on a chain, always the Sandbox wallet in Sandbox. */
  wallet: string | null
  /** Newest first; undefined while loading, null when the read failed. */
  rows: NotificationRow[] | null | undefined
  markRead(ids: readonly string[]): void
  markAllRead(): void
  clearAll(): void
}

/** The wallet's notification feed and its read actions, shared by the bell's panel and Portfolio 2's For you. */
export function useNotificationFeed(): NotificationFeed {
  const sandbox = useIsSandbox()
  const { authedWallet, isSignedIn } = useSiweAuth()
  // The Sandbox wallet is always connected, so the Sandbox never asks to connect one.
  const wallet = sandbox ? SANDBOX_WALLET_ADDRESS : isSignedIn && authedWallet ? authedWallet : null
  const alerts = useSandboxAlertArgs()
  const served = useTabRead(
    api.wallet.notifications.list,
    wallet ? { wallet, limit: NOTIFICATION_FEED_LIMIT, ...alerts } : "skip",
  ) as NotificationRow[] | null | undefined
  const local = useSyncExternalStore(
    subscribe,
    () => readsFor(wallet),
    () => EMPTY,
  )
  const rows = useMemo(() => (served ? withLocalReads(served, local) : served), [local, served])

  const markRead = useCallback(
    (ids: readonly string[]) => {
      if (!wallet || ids.length === 0) return
      addLocalReads(wallet, ids)
      // The Sandbox engine answers the same function in this tab (it takes no optimistic update, and needs none).
      void getSiweConvexClient()
        ?.mutation(
          api.wallet.notifications.markRead,
          { wallet, ids: ids.slice(0, MARK_READ_MAX_IDS) },
          { optimisticUpdate: markReadOptimistically },
        )
        .catch(() => undefined)
    },
    [wallet],
  )
  const markAllRead = useCallback(() => {
    if (wallet) void sharedMutation(api.wallet.notifications.markAllRead, { wallet }).catch(() => undefined)
  }, [wallet])
  const clearAll = useCallback(() => {
    if (wallet) void sharedMutation(api.wallet.notifications.clearAll, { wallet }).catch(() => undefined)
  }, [wallet])

  return { wallet, rows, markRead, markAllRead, clearAll }
}
