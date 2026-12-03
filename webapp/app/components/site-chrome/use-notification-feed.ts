"use client"

import { useCallback, useMemo, useSyncExternalStore } from "react"
import { makeFunctionReference } from "convex/server"
import { api } from "@/convex/_generated/api"
import { sharedMutation, useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { addReadIds, NOTIFICATION_FEED_LIMIT, withLocalReads, type NotificationRow } from "./notification-feed"

/**
 * Marks single notifications read. The Sandbox engine serves it (sandbox-engine/wallet/notifications.ts). The backend
 * has only `markAllRead` and `clearAll` so far, so on a chain a dismissed card or an opened notification stays read
 * in this browser instead (below), until the backend gains this mutation.
 */
const markReadRef = makeFunctionReference<"mutation", { wallet: string; ids: string[] }, { updated: number }>(
  "wallet/notifications:markRead",
)

/*
 * Reads kept in this browser, per wallet. They apply at once, before the Sandbox engine's answer arrives, and they
 * are the only record of a single read on a chain, where they are saved to localStorage. Sandbox ids restart with
 * each new Sandbox session, so its reads stay in memory and the engine keeps the lasting copy.
 */
const STORAGE_PREFIX = "avana.notifications.read.v1:"
const EMPTY: ReadonlySet<string> = new Set()
const localReads = new Map<string, ReadonlySet<string>>()
const listeners = new Set<() => void>()

function storeKey(wallet: string, persist: boolean) {
  return `${persist ? "saved" : "memory"}:${wallet.toLowerCase()}`
}

function loadSaved(wallet: string): ReadonlySet<string> {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${wallet.toLowerCase()}`)
    const ids = raw ? (JSON.parse(raw) as unknown) : null
    return Array.isArray(ids) ? new Set(ids.filter((id): id is string => typeof id === "string")) : EMPTY
  } catch {
    // Storage blocked or unreadable: nothing was read in this browser.
    return EMPTY
  }
}

function readsFor(wallet: string | null, persist: boolean): ReadonlySet<string> {
  if (!wallet) return EMPTY
  const key = storeKey(wallet, persist)
  let ids = localReads.get(key)
  if (!ids) {
    ids = persist ? loadSaved(wallet) : EMPTY
    localReads.set(key, ids)
  }
  return ids
}

function addLocalReads(wallet: string, persist: boolean, ids: readonly string[]) {
  const next = addReadIds(readsFor(wallet, persist), ids)
  localReads.set(storeKey(wallet, persist), next)
  if (persist) {
    try {
      window.localStorage.setItem(`${STORAGE_PREFIX}${wallet.toLowerCase()}`, JSON.stringify([...next]))
    } catch {
      // Kept for this visit only.
    }
  }
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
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
  const persist = !sandbox
  const served = useSharedQuery(
    api.wallet.notifications.list,
    wallet ? { wallet, limit: NOTIFICATION_FEED_LIMIT } : "skip",
  ) as NotificationRow[] | null | undefined
  const local = useSyncExternalStore(
    subscribe,
    () => readsFor(wallet, persist),
    () => EMPTY,
  )
  const rows = useMemo(() => (served ? withLocalReads(served, local) : served), [local, served])

  const markRead = useCallback(
    (ids: readonly string[]) => {
      if (!wallet || ids.length === 0) return
      addLocalReads(wallet, persist, ids)
      // A failed write leaves the local read in place; the notification only shows as unread again after a reload.
      if (sandbox) void sharedMutation(markReadRef, { wallet, ids: [...ids] }).catch(() => undefined)
    },
    [persist, sandbox, wallet],
  )
  const markAllRead = useCallback(() => {
    if (wallet) void sharedMutation(api.wallet.notifications.markAllRead, { wallet }).catch(() => undefined)
  }, [wallet])
  const clearAll = useCallback(() => {
    if (wallet) void sharedMutation(api.wallet.notifications.clearAll, { wallet }).catch(() => undefined)
  }, [wallet])

  return { wallet, rows, markRead, markAllRead, clearAll }
}
